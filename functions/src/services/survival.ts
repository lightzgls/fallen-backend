import type { z } from "zod";
import type { Actor } from "../contracts/callable.js";
import type {
  SurvivalReader,
  SurvivalStore,
  startSurvivalInput,
  survivalAnswerInput,
  survivalContinueInput,
  survivalSessionInput,
  survivalSourceInput,
  survivalWriteInput,
} from "../contracts/survival.js";
import {
  eligibleSurvivalWords,
  survivalWords,
} from "../domain/survival-questions.js";
import {
  answerSurvivalQuestion,
  correctToWin,
  followSurvival,
  newSurvival,
  survivalView,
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

export function createSurvivalService(store: SurvivalStore) {
  return {
    eligible: (actor: Actor, input: z.output<typeof survivalSourceInput>) =>
      store.read(actor, async (reader) => {
        const { eligible } = await readBank(reader, input);
        return { count: eligible.length, required: correctToWin };
      }),
    start: (actor: Actor, input: z.output<typeof startSurvivalInput>) =>
      store.command(actor, "startSurvival", input, async (writer) => {
        const { source, bank, eligible } = await readBank(writer, input);
        const session = newSurvival(
          stableId(actor.uid, "survival", input.commandId),
          source,
          bank,
          eligible,
          input.challengeMode
            ? { challengeMode: input.challengeMode }
            : undefined,
        );
        writer.save(session);
        return survivalView(session);
      }),
    get: (actor: Actor, input: z.output<typeof survivalSessionInput>) =>
      store.read(actor, async (reader) =>
        survivalView(
          requireRecord(
            await reader.session(input.sessionId),
            "SESSION_NOT_FOUND",
          ),
        ),
      ),
    continue: (actor: Actor, input: z.output<typeof survivalContinueInput>) =>
      store.command(actor, "continueSurvival", input, async (writer) => {
        const previous = requireRecord(
          await writer.session(input.sessionId),
          "SESSION_NOT_FOUND",
        );
        if (previous.version !== input.expectedVersion) fail("CONFLICT");
        const session = followSurvival(
          stableId(actor.uid, "survival", input.commandId),
          previous,
          input.review,
        );
        writer.save(session);
        return survivalView(session);
      }),
    answer: (actor: Actor, input: z.output<typeof survivalAnswerInput>) =>
      store.command(actor, "answerSurvival", input, async (writer, now) => {
        const update = answerSurvivalQuestion(
          await current(writer, input),
          input.questionId,
          input.typedAnswer ?? input.choice!,
        );
        const activityDay = dayKey(now);
        const [day, summary] = await Promise.all([
          writer.day(activityDay),
          writer.summary(),
        ]);
        const activity = advanceActivity(now, day, summary, "SURVIVAL", 1);
        if (activity.day) writer.saveDay(activity.day);
        writer.saveSummary(activity.summary);
        const session = { ...update.session, activityDay };
        writer.save(session);
        return {
          game: survivalView(session),
          feedback: update.feedback,
        };
      }),
    stop: (actor: Actor, input: z.output<typeof survivalWriteInput>) =>
      store.command(actor, "stopSurvival", input, async (writer) => {
        const session = await current(writer, input);
        const stopped = {
          ...session,
          status: "STOPPED" as const,
          question: null,
          version: session.version + 1,
        };
        writer.save(stopped);
        return survivalView(stopped);
      }),
  };
}
