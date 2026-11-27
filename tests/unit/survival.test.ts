import { describe, expect, it } from "vitest";
import {
  answerSurvivalQuestion,
  newSurvival,
  survivalView,
} from "../../functions/src/domain/survival.js";
import {
  eligibleSurvivalWords,
  survivalWords,
} from "../../functions/src/domain/survival-questions.js";
import type { SourceWord } from "../../functions/src/domain/dictionary/source.js";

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
    expect(directions.slice(0, 5)).toEqual(Array(5).fill("MEANING"));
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
