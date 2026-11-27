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
