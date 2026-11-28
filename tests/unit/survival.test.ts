import { describe, expect, it } from "vitest";
import {
  answerSurvivalQuestion,
  followSurvival,
  newSurvival,
  survivalView,
} from "../../functions/src/domain/survival.js";
import {
  eligibleSurvivalWords,
  survivalWords,
} from "../../functions/src/domain/survival-questions.js";
import type { SourceWord } from "../../functions/src/domain/dictionary/source.js";
import { advanceActivity } from "../../functions/src/domain/learning-activity.js";
import type { SurvivalWriter } from "../../functions/src/contracts/survival.js";
import { createSurvivalService } from "../../functions/src/services/survival.js";

const sourceRows: SourceWord[] = Array.from({ length: 12 }, (_, i) => ({
  wordId: `word-${i}`,
  wordVersion: 1,
  word: { spelling: `word ${i}`, meanings: [{ text: `nghĩa ${i}` }] },
}));

function game() {
  const bank = survivalWords(sourceRows);
  return newSurvival(
    "survival-1",
    { sourceType: "PERSONAL_VOCABULARY" },
    bank,
    eligibleSurvivalWords(bank),
  );
}

describe("Vocabulary Survival", () => {
  it("mixes six question types, grades spelling permutations, and awards a Boss streak", () => {
    const terms = ["journey", "station", "passport", "brave", "ticket", "suitcase", "travel case"];
    const words = sourceRows.map((row, index) => ({
      ...row,
      word: {
        ...row.word,
        spelling: terms[index] ?? row.word.spelling,
        meanings: [{ text: `nghĩa ${index}`, ...(index === 2 ? { example: "Keep your passport nearby." } : {}) }],
      },
    }));
    const bank = survivalWords(words, new Map([["word-5", ["word-6"]]]), new Set(["word-4"]));
    let session = newSurvival(
      "mixed", { sourceType: "PERSONAL_VOCABULARY" }, bank, eligibleSurvivalWords(bank),
      { challengeMode: "MIXED_WITH_AUDIO" },
    );
    const challenges = [];
    let bonus = 0;
    while (session.question) {
      const question = session.question;
      const view = survivalView(session).question!;
      challenges.push(view.challenge ?? view.direction);
      const target = bank.find((word) => word.id === question.wordId)!;
      let input: number | string = question.options.indexOf(question.solution ?? question.wordId);
      switch (view.challenge) {
        case "BLANK":
          expect(view.prompt).toBe("Keep your ___ nearby.");
          expect(view.clue).toBe("nghĩa 2");
          break;
        case "LISTEN":
          expect(view.prompt).toBe("");
          expect(view.audioText).toBe("ticket");
          break;
        case "SPELLING":
          expect(view.options).toEqual([]);
          expect(view.letters?.join("")).not.toBe(target.spelling);
          expect(() => answerSurvivalQuestion(session, question.id, 0)).toThrow("VALIDATION_FAILED");
          expect(() => answerSurvivalQuestion(session, question.id, "zzzzz")).toThrow("VALIDATION_FAILED");
          expect(answerSurvivalQuestion(session, question.id, "vebar").feedback.correct).toBe(false);
          input = target.spelling;
          break;
        case "SYNONYM":
          expect(view.prompt).toBe("suitcase");
          expect(view.options).toContain("travel case");
          expect(view.options).not.toContain("suitcase");
          expect(view).not.toHaveProperty("solution");
          break;
      }
      const answer = answerSurvivalQuestion(session, question.id, input);
      expect(answer.feedback.correct).toBe(true);
      bonus += answer.feedback.bossBonus ?? 0;
      session = answer.session;
    }
    expect(challenges.slice(0, 6)).toEqual(["MEANING", "WORD", "BLANK", "SPELLING", "LISTEN", "SYNONYM"]);
    expect(session.status).toBe("WON");
    expect(bonus).toBe(75);
  });

  it("counts activity on UTC+7 days without increasing remembered words", () => {
    const before = new Date("2026-11-27T16:59:59.000Z");
    const midnight = new Date("2026-11-27T17:00:00.000Z");
    const legacy = advanceActivity(
      before,
      undefined,
      undefined,
      "MATCH_MEANINGS",
      2,
      0,
      2,
    );
    const sameDay = advanceActivity(
      before,
      legacy.day,
      legacy.summary,
      "SURVIVAL",
      1,
    );
    expect(sameDay.day).toMatchObject({
      dayKey: "2026-11-27",
      totalCount: 3,
      matchCount: 2,
      survivalCount: 1,
    });
    const nextDay = advanceActivity(
      midnight,
      undefined,
      sameDay.summary,
      "SURVIVAL",
      1,
    );
    expect(nextDay.day).toMatchObject({
      dayKey: "2026-11-28",
      totalCount: 1,
      matchCount: 0,
      survivalCount: 1,
    });
    expect(nextDay.summary).toMatchObject({
      matchBest: 2,
      listenBest: 0,
      learnedCount: 0,
      streakAtLastStudyDay: 2,
    });
  });
  it("can win on the fifteenth answer with one heart", () => {
    let state = game();
    let heals = 0;
    const directions: string[] = [];
    for (let index = 0; index < 15; index++) {
      expect(state.status).toBe("ACTIVE");
      const question = state.question!;
      directions.push(question.direction);
      const correct = question.options.indexOf(question.wordId);
      const choice = [0, 5, 10].includes(index) ? (correct + 1) % 4 : correct;
      const result = answerSurvivalQuestion(state, question.id, choice);
      heals += Number(result.feedback.healed);
      state = result.session;
    }
    expect(heals).toBe(1);
    expect(directions.slice(0, 4)).toEqual(Array(4).fill("MEANING"));
    expect(directions[4]).toBe("WORD");
    expect(directions.slice(5, 10)).toEqual(Array(5).fill("WORD"));
    expect(directions.slice(10)).toContain("MEANING");
    expect(directions.slice(10)).toContain("WORD");
    expect(survivalView(state)).toMatchObject({
      status: "WON",
      health: 1,
      correct: 12,
      incorrect: 3,
      enemyHealth: 0,
      question: null,
    });
  });

  it("keeps the last graded UTC+7 date when stopping after midnight", async () => {
    const actor = { uid: "learner", contentAdmin: false, authTime: 0 };
    let session = game();
    let now = new Date("2026-11-27T16:59:59Z");
    let savedDay: string | undefined;
    const writer: SurvivalWriter = {
      source: async () => ({ source: session.source, words: sourceRows }),
      session: async () => session,
      day: async () => undefined,
      summary: async () => undefined,
      saveDay: (day) => {
        savedDay = day.dayKey;
      },
      saveSummary: () => {},
      save: (value) => {
        session = value;
      },
    };
    const service = createSurvivalService({
      read: async (_actor, run) => run(writer),
      command: async (_actor, _name, _input, run) => run(writer, now),
    });
    expect(await service.get(actor, { sessionId: session.id })).toHaveProperty(
      "activityDay",
      null,
    );
    const answer = await service.answer(actor, {
      sessionId: session.id,
      expectedVersion: session.version,
      commandId: "answer",
      questionId: session.question!.id,
      choice: 0,
    });
    expect(answer.game.activityDay).toBe("2026-11-27");
    expect(savedDay).toBe(answer.game.activityDay);
    now = new Date("2026-11-27T17:00:00Z");
    const result = await service.stop(actor, {
      sessionId: session.id,
      expectedVersion: session.version,
      commandId: "stop",
    });
    expect(result.activityDay).toBe("2026-11-27");
    expect(await service.get(actor, { sessionId: session.id })).toEqual(result);
    const nextStage = await service.continue(actor, {
      sessionId: session.id,
      expectedVersion: session.version,
      commandId: "continue",
      review: false,
    });
    expect(nextStage.activityDay).toBeNull();
  });

  it("carries new words between stages and provides a short review after a loss", () => {
    const bank = survivalWords([
      ...sourceRows,
      ...sourceRows.map(({ wordId, word, wordVersion }) => ({
        wordId: `${wordId}-new`,
        wordVersion,
        word: {
          spelling: `${word.spelling} new`,
          meanings: [{ text: `${word.meanings[0].text} mới` }],
        },
      })),
    ]);
    let state = newSurvival(
      "stage-1",
      { sourceType: "PERSONAL_VOCABULARY" },
      bank,
      eligibleSurvivalWords(bank),
    );
    for (let i = 0; i < 3; i++) {
      const q = state.question!;
      state = answerSurvivalQuestion(
        state,
        q.id,
        (q.options.indexOf(q.wordId) + 1) % 4,
      ).session;
    }
    const continued = followSurvival("stage-2", state, false);
    expect(continued.question?.wordId).toBe("word-3");
    expect(survivalView(continued)).toMatchObject({
      stage: 2,
      seenCount: 3,
      sourceSize: 24,
    });
    let review = followSurvival("review-1", state, true);
    expect(review.question?.direction).toBe("WORD");
    expect(survivalView(review).reviewSize).toBe(3);
    while (review.question) {
      const q = review.question;
      review = answerSurvivalQuestion(
        review,
        q.id,
        (q.options.indexOf(q.wordId) + 1) % 4,
      ).session;
    }
    expect(survivalView(review)).toMatchObject({
      status: "REVIEWED",
      health: 3,
      incorrect: 3,
    });
  });

  it("retains misses across stages and only reruns the still-missed word after review", () => {
    let first = game();
    const missed = first.question!;
    first = answerSurvivalQuestion(
      first,
      missed.id,
      (missed.options.indexOf(missed.wordId) + 1) % 4,
    ).session;
    const next = followSurvival(
      "second-stage",
      { ...first, status: "STOPPED", question: null },
      false,
    );
    expect(next.question?.wordId).toBe("word-1");
    const second = next.question!;
    const lost = answerSurvivalQuestion(
      next,
      second.id,
      (second.options.indexOf(second.wordId) + 1) % 4,
    ).session;
    const stopped = { ...lost, status: "STOPPED" as const, question: null };
    const review = followSurvival("review", stopped, true);
    expect(survivalView(review)).toMatchObject({
      stage: 2,
      reviewSize: 2,
      seenCount: 2,
    });
    expect(review.question).toMatchObject({
      wordId: missed.wordId,
      direction: "WORD",
    });
    const question = review.question!;
    const correct = answerSurvivalQuestion(
      review,
      question.id,
      question.options.indexOf(question.wordId),
    ).session;
    const remaining = correct.question!;
    const done = answerSurvivalQuestion(
      correct,
      remaining.id,
      (remaining.options.indexOf(remaining.wordId) + 1) % 4,
    ).session;
    expect(survivalView(done).missed.map((word) => word.id)).toEqual([
      second.wordId,
    ]);
    const retry = followSurvival("review-retry", done, true);
    expect(retry.question).toMatchObject({
      wordId: second.wordId,
      direction: "MEANING",
    });
    expect(retry.reviewOf).toHaveLength(1);
    expect(followSurvival("third-stage", done, false).stage).toBe(3);
  });

  it("loses after three wrong answers and keeps the words to practice", () => {
    let state = game();
    for (let index = 0; index < 3; index++) {
      const question = state.question!;
      const choice = (question.options.indexOf(question.wordId) + 1) % 4;
      state = answerSurvivalQuestion(state, question.id, choice).session;
    }
    const result = survivalView(state);
    expect(result).toMatchObject({
      status: "LOST",
      health: 0,
      correct: 0,
      practiced: 3,
      question: null,
    });
    expect(result.missed).toHaveLength(3);
    expect(() => answerSurvivalQuestion(state, "q3", 0)).toThrow("CONFLICT");
  });

  it("filters ambiguous labels and omits the solution from the question view", () => {
    const ambiguous: SourceWord = {
      wordId: "alias",
      wordVersion: 1,
      word: {
        spelling: "alternate",
        otherSpellings: ["WORD 0"],
        meanings: [{ text: "  NGHĨA 0 " }],
      },
    };
    const bank = survivalWords([ambiguous, ...sourceRows]);
    const state = newSurvival(
      "survival-2",
      { sourceType: "PERSONAL_VOCABULARY" },
      bank,
      eligibleSurvivalWords(bank),
    );
    const view = survivalView(state);
    expect(view.question?.options).toHaveLength(4);
    expect(new Set(view.question?.options)).toHaveProperty("size", 4);
    expect(view.question).not.toHaveProperty("wordId");
    expect(state.question?.options).not.toContain("word-0");
  });
});
