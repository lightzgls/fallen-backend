import type { z } from "zod";
import type { Actor } from "../contracts/callable.js";
import type {
  SurvivalV4Reader,
  SurvivalV4Store,
  SurvivalV4Writer,
  answerSurvivalV4Input,
  chooseSurvivalV4ActionInput,
  chooseSurvivalV4RestInput,
  chooseSurvivalV4UpgradeInput,
  getSurvivalV4Input,
  getSurvivalV4SummaryInput,
  startSurvivalV4Input,
  survivalV4Write,
} from "../contracts/survival-v4.js";
import {
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
} from "../domain/survival-v4-combat.js";
import {
  answerSurvivalV4Run,
  beginSurvivalV4Encounter,
  chooseSurvivalV4Rest,
  chooseSurvivalV4Upgrade,
  isSurvivalV4Review,
  newSurvivalV4Run,
  rerollSurvivalV4Draft,
  survivalV4Encounters,
  survivalV4View,
  type SurvivalV4Run,
} from "../domain/survival-v4-journey.js";
import {
  nextSurvivalV4Question,
  questionOrder,
  survivalV4SenseKey,
} from "../domain/survival-v4-questions.js";
import { advanceActivity } from "../domain/learning-activity.js";
import { stableId } from "../domain/values.js";
import { dayKey } from "../shared/clock.js";
import { fail } from "../shared/errors.js";
import { id } from "../shared/values.js";
import { checkVersion } from "../shared/validation.js";

type Write = z.output<typeof survivalV4Write>;

async function current(ctx: SurvivalV4Reader, input: Write) {
  const run = await ctx.run(input.runId);
  if (!run) fail("SESSION_NOT_FOUND");
  const latest = await ctx.latest(run.mode);
  if (latest && latest !== run.id) fail("CONFLICT");
  checkVersion(run.version, input.expectedVersion);
  return run;
}

function save(ctx: SurvivalV4Writer, run: SurvivalV4Run) {
  const next = { ...run, version: run.version + 1 };
  ctx.saveRun(next);
  return survivalV4View(next);
}

export function createSurvivalV4Service(store: SurvivalV4Store) {
  return {
    vocabulary: (actor: Actor, input: { runId: string }) =>
      store.read(actor, async (ctx) => {
        const run = await ctx.run(input.runId);
        if (!run) fail("SESSION_NOT_FOUND");
        if (run.mode !== "ENDLESS") fail("FEATURE_UNAVAILABLE");
        const last = run.lastVocabulary;
        return {
          questionId: last?.questionId ?? null,
          items: last ? await ctx.vocabulary(last.words) : [],
        };
      }),
    start: (actor: Actor, input: z.output<typeof startSurvivalV4Input>) =>
      store.command(actor, "startSurvivalV4", input, async (ctx) => {
        const latest = await ctx.latest(input.mode);
        const prior = latest ? await ctx.run(latest) : null;
        if ("runId" in input) {
          if (prior?.id !== input.runId) fail("CONFLICT");
          checkVersion(prior.version, input.expectedVersion);
        } else if (
          prior?.status === "BATTLE" ||
          prior?.status === "CHECKPOINT"
        ) {
          fail("CONFLICT");
        }
        const pending = await ctx.pendingReviews();
        const stored = new Map(
          pending.misses.map((miss) => [survivalV4SenseKey(miss), miss]),
        );
        for (const miss of prior?.misses ?? []) {
          const key = survivalV4SenseKey(miss);
          if (!stored.has(key)) stored.set(key, miss);
        }
        let misses = [...stored.values()];
        if (misses.length) {
          const { words } = await ctx.history(false, [], misses);
          const available = new Set(
            words.map(({ wordId, entry }) =>
              survivalV4SenseKey({ wordId, senseId: entry!.focusMeaningId }),
            ),
          );
          misses = misses.filter((miss) =>
            available.has(survivalV4SenseKey(miss)),
          );
        }
        const run = newSurvivalV4Run(
          stableId(actor.uid, "survival-v4", input.commandId),
          id(),
          misses,
          input.mode,
        );
        ctx.saveRun(run);
        ctx.saveLatest(run.id, run.mode);
        pending.saveBackfill?.();
        return survivalV4View(run);
      }),
    get: (actor: Actor, input: z.output<typeof getSurvivalV4Input>) =>
      store.read(actor, async (ctx) => {
        const id = input.runId ?? (await ctx.latest(input.mode));
        const [run, endlessRecord] = await Promise.all([
          id ? ctx.run(id) : null,
          input.mode === "ENDLESS" ? ctx.endlessRecord() : undefined,
        ]);
        if (input.runId && !run) fail("SESSION_NOT_FOUND");
        return {
          run: run ? survivalV4View(run) : null,
          ...(endlessRecord !== undefined && { endlessRecord }),
        };
      }),
    summary: (
      actor: Actor,
      input: z.output<typeof getSurvivalV4SummaryInput>,
    ) =>
      store.read(actor, async (ctx) => {
        const run = await ctx.run(input.runId);
        if (!run) fail("SESSION_NOT_FOUND");
        if (run.status !== "WON" && run.status !== "LOST") fail("CONFLICT");
        const pending =
          run.misses && new Set(run.misses.map(survivalV4SenseKey));
        const bossDefeated =
          run.status === "WON" && run.wins === survivalV4Encounters.length;
        const [words, legacyFirstBossRun] = await Promise.all([
          ctx.practicedWords(run.id),
          bossDefeated && !run.rewards ? ctx.firstBossRunId() : undefined,
        ]);
        return {
          bossDefeated,
          rewards: {
            firstBossDefeated:
              run.rewards?.firstBossDefeated ??
              (bossDefeated && legacyFirstBossRun === run.id),
          },
          words: words.map((word) => ({
            ...word,
            needsReview:
              word.needsReview ??
              pending?.has(survivalV4SenseKey(word)) ??
              word.incorrect > 0,
          })),
        };
      }),
    begin: (actor: Actor, input: Write) =>
      store.command(actor, "beginSurvivalV4Encounter", input, async (ctx) =>
        save(ctx, beginSurvivalV4Encounter(await current(ctx, input))),
      ),
    upgrade: (
      actor: Actor,
      input: z.output<typeof chooseSurvivalV4UpgradeInput>,
    ) =>
      store.command(actor, "chooseSurvivalV4Upgrade", input, async (ctx) =>
        save(
          ctx,
          chooseSurvivalV4Upgrade(await current(ctx, input), input.upgradeId),
        ),
      ),
    reroll: (actor: Actor, input: Write) =>
      store.command(actor, "rerollSurvivalV4Draft", input, async (ctx) =>
        save(ctx, rerollSurvivalV4Draft(await current(ctx, input))),
      ),
    rest: (actor: Actor, input: z.output<typeof chooseSurvivalV4RestInput>) =>
      store.command(actor, "chooseSurvivalV4Rest", input, async (ctx) =>
        save(
          ctx,
          chooseSurvivalV4Rest(await current(ctx, input), input.choice),
        ),
      ),
    action: (
      actor: Actor,
      input: z.output<typeof chooseSurvivalV4ActionInput>,
    ) =>
      store.command(actor, "chooseSurvivalV4Action", input, async (ctx) => {
        const run = await current(ctx, input);
        if (run.status !== "BATTLE" || !run.turn) fail("CONFLICT");
        const chosen = chooseSurvivalV4Action(run.turn, input.action);
        const history = await ctx.lookupHistory(run);
        const submitted = input.lookedUpWordIds ?? [];
        const lookup = new Set([
          ...history.saved,
          ...history.legacy,
          ...submitted,
        ]);
        const vocabulary = await ctx.history(
          input.canListen === true,
          [...lookup],
          run.misses ?? [],
          run,
        );
        const question = nextSurvivalV4Question(
          vocabulary,
          run.seed,
          run.answers,
          run.wins,
          run.recent,
          run.misses,
          run.mode === "ENDLESS",
          questionOrder(run.seed, run.answers, run.wins, run.questionBag),
        );
        const turn = issueSurvivalV4Question(chosen, question.id);
        const activeWords = new Set(
          vocabulary.words.map(({ wordId }) => wordId),
        );
        ctx.saveLookupHistory(
          run,
          history,
          submitted.filter((wordId) => activeWords.has(wordId)),
        );
        ctx.consumeDiscovery(question);
        return save(ctx, {
          ...run,
          lookupWordIds: undefined,
          lookupPageCount: undefined,
          openingUltimate: undefined,
          turn,
          question,
          feedback: null,
        });
      }),
    fallbackListening: (actor: Actor, input: Write & { questionId: string }) =>
      store.command(
        actor,
        "fallbackSurvivalV4Listening",
        input,
        async (ctx) => {
          const run = await current(ctx, input);
          const { question } = run;
          if (
            run.status !== "BATTLE" ||
            run.turn?.phase !== "AWAIT_ANSWER" ||
            question?.kind !== "LISTEN" ||
            question.id !== input.questionId
          )
            fail("CONFLICT");
          return save(ctx, {
            ...run,
            question: {
              ...question,
              kind: "WORD",
              prompt: question.meaning,
              audioText: undefined,
            },
          });
        },
      ),
    answer: (actor: Actor, input: z.output<typeof answerSurvivalV4Input>) =>
      store.command(actor, "answerSurvivalV4", input, async (ctx, now) => {
        const run = await current(ctx, input);
        const { question } = run;
        if (!question) fail("CONFLICT");
        const next = answerSurvivalV4Run(run, input.questionId, input.choice);
        const day = dayKey(now);
        const terminal = next.status === "WON" || next.status === "LOST";
        const [today, summary, lookup, firstBossRunId, endlessRecord] =
          await Promise.all([
            ctx.day(day),
            ctx.summary(),
            terminal && (run.lookupPageCount || run.lookupWordIds?.length)
              ? ctx.lookupHistory(run)
              : undefined,
            next.status === "WON" ? ctx.firstBossRunId() : undefined,
            next.status === "LOST" && run.mode === "ENDLESS"
              ? ctx.endlessRecord()
              : undefined,
          ]);
        if (next.status === "WON") {
          next.rewards = {
            firstBossDefeated: !firstBossRunId,
          };
          ctx.saveFirstBossRun(firstBossRunId ?? run.id);
        }
        if (endlessRecord !== undefined) {
          const newRecord = next.wins > endlessRecord;
          next.endlessResult = {
            record: Math.max(next.wins, endlessRecord),
            newRecord,
          };
          if (newRecord) ctx.saveEndlessRecord(next.wins);
        }
        const activity = advanceActivity(now, today, summary, "SURVIVAL", 1);
        if (activity.day) ctx.saveDay(activity.day);
        ctx.saveSummary(activity.summary);
        if (lookup) ctx.saveLookupHistory(run, lookup);
        const explanation = question.explanation;
        const correct = next.feedback!.correct;
        const reviewed = correct && isSurvivalV4Review(run, question);
        ctx.saveAnswer(run.id, question.id, {
          wordId: question.wordId,
          senseId: question.senseId,
          wordVersion: question.wordVersion,
          kind: question.kind,
          correct,
          ...(!correct && { reviewState: "PENDING" }),
          ...(reviewed && { reviewState: "RESOLVED" }),
          answeredAt: now,
          responseMs: input.responseMs,
          ...(explanation && {
            wordCopy: {
              spelling: explanation.spelling,
              meaning: question.meaning,
              ...(explanation.example && { example: explanation.example }),
            },
          }),
        });
        return save(ctx, next);
      }),
  };
}
