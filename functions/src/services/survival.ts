import type { z } from "zod";
import type { Actor } from "../contracts/callable.js";
import type {
  SurvivalReader,
  SurvivalStore,
  startSurvivalInput,
  survivalAnswerInput,
  survivalContinueInput,
  survivalEligibleInput,
  survivalSessionInput,
  survivalSourceInput,
  survivalWriteInput,
} from "../contracts/survival.js";
import {
  eligibleSurvivalWords,
  survivalWords,
} from "../domain/survival-questions.js";
import { minimumSurvivalWords } from "../domain/survival-combat.js";
import {
  answerSurvivalQuestion,
  followSurvival,
  journeyStages,
  newSurvival,
  survivalView,
  useSurvivalLeaf,
  type SurvivalSession,
} from "../domain/survival.js";
import { requireRecord } from "../domain/study-consistency.js";
import { sourceSchema, stableId } from "../domain/values.js";
import { fail } from "../shared/errors.js";
import { advanceActivity } from "../domain/learning-activity.js";
import { dayKey } from "../shared/clock.js";

async function readBank(
  reader: SurvivalReader,
  input: z.output<typeof survivalSourceInput> & { challengeMode?: string },
) {
  const source = await reader.source(input.source);
  const [synonyms, listenable] = await Promise.all([
    input.challengeMode ? reader.synonyms?.(source.words) : undefined,
    input.challengeMode === "MIXED_WITH_AUDIO"
      ? reader.listenable?.(source.words.map((word) => word.wordId))
      : undefined,
  ]);
  const bank = survivalWords(source.words, synonyms, listenable);
  if (Buffer.byteLength(JSON.stringify(bank), "utf8") > 540 * 1024)
    fail("PAYLOAD_LIMIT");
  return {
    source: sourceSchema.parse(source.source),
    bank,
    eligible: eligibleSurvivalWords(bank),
  };
}

async function current(
  reader: SurvivalReader,
  input: z.output<typeof survivalWriteInput>,
) {
  const session = requireRecord(
    await reader.session(input.sessionId),
    "SESSION_NOT_FOUND",
  );
  if (session.version !== input.expectedVersion || session.status !== "ACTIVE")
    fail("CONFLICT");
  return session;
}

async function refreshJourney(
  reader: SurvivalReader,
  session: SurvivalSession,
) {
  if (!session.campaign) return session;
  const unlocked = await reader.unlockedStage?.(session.source);
  return {
    ...session,
    campaign: {
      ...session.campaign,
      unlocked: unlocked ?? session.campaign.unlocked,
    },
  };
}

async function view(reader: SurvivalReader, session: SurvivalSession) {
  const [updated, leaves] = await Promise.all([
    refreshJourney(reader, session),
    session.skill ? reader.leaves() : 0,
  ]);
  return survivalView(updated, leaves);
}

export function createSurvivalService(store: SurvivalStore) {
  return {
    eligible: (actor: Actor, input: z.output<typeof survivalEligibleInput>) =>
      store.read(actor, async (reader) => {
        const [{ source, eligible }, leaves] = await Promise.all([
          readBank(reader, input),
          input.includeLoot ? reader.leaves() : undefined,
        ]);
        return {
          count: eligible.length,
          required: minimumSurvivalWords,
          ...(leaves !== undefined ? { leaves } : {}),
          ...(input.includeJourney
            ? {
                journey: {
                  unlocked: (await reader.unlockedStage?.(source)) ?? 1,
                  stages: journeyStages(eligible.length),
                },
              }
            : {}),
        };
      }),
    start: (actor: Actor, input: z.output<typeof startSurvivalInput>) =>
      store.command(actor, "startSurvival", input, async (writer, now) => {
        const [{ source, bank, eligible }, due, remembered] = await Promise.all(
          [
            readBank(writer, input),
            input.tactical ? writer.duePlans?.(dayKey(now)) : undefined,
            input.tactical ? writer.rememberedMemories?.() : undefined,
          ],
        );
        const dueIds = new Set(due?.map(({ wordId }) => wordId));
        const rememberedIds = new Set(remembered?.map(({ wordId }) => wordId));
        const priority = (id: string) =>
          dueIds.has(id) ? 0 : rememberedIds.has(id) ? 1 : 2;
        bank.sort((left, right) => priority(left.id) - priority(right.id));
        eligible.sort((left, right) => priority(left) - priority(right));
        const unlocked =
          input.stage !== undefined
            ? ((await writer.unlockedStage?.(source)) ?? 1)
            : undefined;
        if (
          input.stage !== undefined &&
          (input.stage > (unlocked ?? 1) ||
            input.stage > journeyStages(eligible.length))
        )
          fail("CONFLICT");
        const session = newSurvival(
          stableId(actor.uid, "survival", input.commandId),
          source,
          bank,
          eligible,
          {
            ...(input.challengeMode
              ? { challengeMode: input.challengeMode }
              : {}),
            ...(input.skill ? { skill: input.skill } : {}),
            ...(input.tactical
              ? {
                  combat: {
                    energy: 0,
                    cooldown: 0,
                    ...(input.combatRules
                      ? { rulesVersion: input.combatRules }
                      : {}),
                  },
                }
              : {}),
            ...(input.relaxed ? { relaxed: true } : {}),
            ...(unlocked !== undefined
              ? { stage: input.stage, campaign: { unlocked, missedHearts: 0 } }
              : {}),
          },
        );
        const leaves = session.skill ? await writer.leaves() : 0;
        writer.save(session);
        writer.saveLatestSession?.(session.id);
        return survivalView(session, leaves);
      }),
    get: (actor: Actor, input: z.output<typeof survivalSessionInput>) =>
      store.read(actor, async (reader) => {
        const session = requireRecord(
          await reader.session(input.sessionId),
          "SESSION_NOT_FOUND",
        );
        return view(reader, session);
      }),
    latest: (actor: Actor) =>
      store.read(actor, async (reader) => {
        const id = await reader.latestSession?.();
        const session = id ? await reader.session(id) : undefined;
        return { game: session ? await view(reader, session) : null };
      }),
    continue: (actor: Actor, input: z.output<typeof survivalContinueInput>) =>
      store.command(actor, "continueSurvival", input, async (writer) => {
        const previous = requireRecord(
          await writer.session(input.sessionId),
          "SESSION_NOT_FOUND",
        );
        if (previous.version !== input.expectedVersion) fail("CONFLICT");
        const session = followSurvival(
          stableId(actor.uid, "survival", input.commandId),
          await refreshJourney(writer, previous),
          input.review,
          input.skill,
          input.replay,
        );
        const leaves = session.skill ? await writer.leaves() : 0;
        writer.save(session);
        writer.saveLatestSession?.(session.id);
        return survivalView(session, leaves);
      }),
    answer: (actor: Actor, input: z.output<typeof survivalAnswerInput>) =>
      store.command(actor, "answerSurvival", input, async (writer, now) => {
        const update = answerSurvivalQuestion(
          await current(writer, input),
          input.questionId,
          input.typedAnswer ?? input.choice!,
          input.action,
          input.responseMs,
        );
        const activityDay = dayKey(now);
        const won =
          update.session.status === "WON" && update.session.campaign != null;
        const [day, summary, leaves, played] = await Promise.all([
          writer.day(activityDay),
          writer.summary(),
          update.session.skill ? writer.leaves() : 0,
          won ? refreshJourney(writer, update.session) : update.session,
        ]);
        const activity = advanceActivity(now, day, summary, "SURVIVAL", 1);
        if (activity.day) writer.saveDay(activity.day);
        writer.saveSummary(activity.summary);
        const session = { ...played, activityDay };
        if (won && session.campaign) {
          const unlocked = (session.stage ?? 1) + 1;
          if (unlocked > session.campaign.unlocked) {
            writer.saveUnlockedStage?.(session.source, unlocked);
            session.campaign = { ...session.campaign, unlocked };
          }
        }
        const earned = session.earnedLeaves ?? 0;
        if (earned > 0) writer.saveLeaves(leaves + earned);
        for (const { wordId, senseId, correct } of update.encounters)
          writer.saveEncounter({ wordId, senseId }, correct);
        writer.save(session);
        return {
          game: survivalView(session, leaves + earned),
          feedback: update.feedback,
        };
      }),
    useLeaf: (actor: Actor, input: z.output<typeof survivalWriteInput>) =>
      store.command(actor, "useSurvivalLeaf", input, async (writer) => {
        const session = useSurvivalLeaf(await current(writer, input));
        const leaves = await writer.leaves();
        if (leaves < 1) fail("LEAF_UNAVAILABLE");
        writer.saveLeaves(leaves - 1);
        writer.save(session);
        return survivalView(session, leaves - 1);
      }),
    stop: (actor: Actor, input: z.output<typeof survivalWriteInput>) =>
      store.command(actor, "stopSurvival", input, async (writer) => {
        const session = await current(writer, input);
        const leaves = session.skill ? await writer.leaves() : 0;
        const stopped = {
          ...session,
          status: "STOPPED" as const,
          question: null,
          version: session.version + 1,
        };
        writer.save(stopped);
        return survivalView(stopped, leaves);
      }),
  };
}
