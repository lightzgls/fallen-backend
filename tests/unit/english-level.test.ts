import { describe, expect, it } from "vitest";
import {
  assessmentVersion,
  questions,
} from "../../functions/src/domain/english-level-bank.js";
import {
  estimateEnglishLevel,
  getEnglishLevelAssessment,
} from "../../functions/src/services/learning/english-level.js";

const answers = (a1: number, a2: number, b1: number) => {
  const remaining = { A1: a1, A2: a2, B1: b1 };
  return questions.map((question) => ({
    questionId: question.id,
    optionId: remaining[question.cefrLevel]-- > 0 ? question.correct : null,
  }));
};

describe("initial English level assessment", () => {
  it("returns twelve distinct questions with difficulty metadata but no answer key", () => {
    const assessment = getEnglishLevelAssessment();
    expect(assessment.assessmentVersion).toBe(assessmentVersion);
    expect(assessment.estimatedMinutes).toBe(3);
    expect(new Set(assessment.questions.map((item) => item.id)).size).toBe(12);
    for (const question of assessment.questions) {
      expect(Object.keys(question).sort()).toEqual([
        "cefrLevel",
        "context",
        "id",
        "options",
        "skill",
        "target",
      ]);
      expect(question.cefrLevel).toBe(
        questions.find(({ id }) => id === question.id)?.cefrLevel,
      );
      expect(question.skill).toBe("VOCABULARY");
      expect(question.options.map((option) => option.id)).toEqual([
        "a",
        "b",
        "c",
        "d",
      ]);
      expect(new Set(question.options.map((option) => option.text)).size).toBe(
        4,
      );
    }
  });

  it.each([
    [0, 0, 0, "A1"],
    [2, 4, 4, "A1"],
    [3, 2, 4, "A1"],
    [3, 3, 2, "A2"],
    [3, 3, 3, "B1"],
    [4, 4, 4, "B1"],
  ])("maps %s/%s/%s correct answers to %s", (a1, a2, b1, cefrLevel) => {
    expect(
      estimateEnglishLevel({
        assessmentVersion,
        answers: answers(a1, a2, b1).reverse(),
      }),
    ).toEqual({
      cefrLevel,
      assessmentVersion,
      correctByLevel: { A1: a1, A2: a2, B1: b1 },
    });
  });

  it("rejects stale, incomplete, duplicate and foreign questions", () => {
    const current = answers(4, 4, 4);
    expect(() =>
      estimateEnglishLevel({ assessmentVersion: "old", answers: current }),
    ).toThrow("Bài ước lượng đã được cập nhật");
    for (const invalid of [
      current.slice(1),
      [...current.slice(1), current[1]],
      [...current.slice(1), { questionId: "unknown", optionId: null }],
    ]) {
      expect(() =>
        estimateEnglishLevel({ assessmentVersion, answers: invalid }),
      ).toThrow("Gửi mỗi câu hỏi đúng một lần");
    }
  });
});
