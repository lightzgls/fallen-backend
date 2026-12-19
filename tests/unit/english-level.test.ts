import { describe, expect, it } from "vitest";
import {
  assessmentVersion,
  legacyAssessmentVersion,
  questions,
} from "../../functions/src/domain/english-level-bank.js";
import {
  scoreEnglishLevelAssessment,
  type ScorableQuestion,
} from "../../functions/src/domain/english-level-scorer.js";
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

const sampleTenQuestions: ScorableQuestion[] = Array.from(
  { length: 10 },
  (_, index) => ({
    id: `q-${index + 1}`,
    cefrLevel: index < 3 ? "A1" : index < 7 ? "A2" : "B1",
    correct: "a",
  }),
);

describe("initial English level assessment", () => {
  it("returns twelve distinct questions without the answer key or difficulty per question", () => {
    const assessment = getEnglishLevelAssessment();
    expect(assessment.assessmentVersion).toBe(assessmentVersion);
    expect(new Set(assessment.questions.map((item) => item.id)).size).toBe(12);
    for (const question of assessment.questions) {
      expect(Object.keys(question).sort()).toEqual([
        "context",
        "id",
        "options",
        "target",
      ]);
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
    [0, 0, 0, 0, 0, "A1"],
    [2, 2, 1, 5, 41, "A1"],
    [2, 2, 2, 6, 50, "A2"],
    [3, 3, 2, 8, 66, "A2"],
    [3, 2, 4, 9, 75, "B1"],
    [2, 4, 4, 10, 83, "B1"],
    [4, 4, 4, 12, 100, "B1"],
  ] as const)(
    "maps %s/%s/%s correct answers (%s/12 = %s%%) to %s",
    (a1, a2, b1, totalCorrect, scorePercent, cefrLevel) => {
      expect(
        estimateEnglishLevel({
          assessmentVersion,
          answers: answers(a1, a2, b1).reverse(),
        }),
      ).toEqual({
        cefrLevel,
        assessmentVersion,
        totalCorrect,
        totalQuestions: 12,
        scorePercent,
        correctByLevel: { A1: a1, A2: a2, B1: b1 },
      });
    },
  );

  it.each([
    [3, 2, 4, "A1"],
    [3, 3, 2, "A2"],
    [3, 3, 3, "B1"],
  ] as const)(
    "keeps v1 scoring for %s/%s/%s correct answers",
    (a1, a2, b1, cefrLevel) => {
      expect(
        estimateEnglishLevel({
          assessmentVersion: legacyAssessmentVersion,
          answers: answers(a1, a2, b1),
        }),
      ).toMatchObject({
        cefrLevel,
        assessmentVersion: legacyAssessmentVersion,
      });
    },
  );

  it("rejects unknown versions, incomplete, duplicate and foreign questions", () => {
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

describe("scoreEnglishLevelAssessment", () => {
  it.each([
    [9, 90, "B1"],
    [6, 60, "A2"],
    [3, 30, "A1"],
    [10, 100, "B1"],
    [0, 0, "A1"],
  ] as const)(
    "maps %s/10 correct (%s%%) to %s",
    (correctCount, expectedPercent, expectedLevel) => {
      const answerMap = new Map(
        sampleTenQuestions.map((question, index) => [
          question.id,
          index < correctCount ? question.correct : ("b" as const),
        ]),
      );
      expect(
        scoreEnglishLevelAssessment(sampleTenQuestions, answerMap),
      ).toMatchObject({
        cefrLevel: expectedLevel,
        totalCorrect: correctCount,
        totalQuestions: 10,
        scorePercent: expectedPercent,
      });
    },
  );

  it.each([
    [8, 40, "A1"],
    [9, 45, "A2"],
  ] as const)(
    "scores %s/20 as %s%% and places the learner in %s",
    (correctCount, scorePercent, cefrLevel) => {
      const firstHalf = new Map(
        sampleTenQuestions
          .slice(0, correctCount)
          .map(({ id, correct }) => [id, correct]),
      );
      const twentyQuestions = [
        ...sampleTenQuestions,
        ...sampleTenQuestions.map((question) => ({
          ...question,
          id: "extra-" + question.id,
        })),
      ];
      expect(
        scoreEnglishLevelAssessment(twentyQuestions, firstHalf),
      ).toMatchObject({
        totalCorrect: correctCount,
        totalQuestions: 20,
        scorePercent,
        cefrLevel,
      });
    },
  );

  it("returns 0% and A1 when no answers are submitted", () => {
    expect(
      scoreEnglishLevelAssessment(sampleTenQuestions, new Map()),
    ).toMatchObject({
      cefrLevel: "A1",
      totalCorrect: 0,
      totalQuestions: 10,
      scorePercent: 0,
      correctByLevel: { A1: 0, A2: 0, B1: 0 },
    });
  });

  it("returns 0% and A1 when the assessment contains zero questions", () => {
    expect(scoreEnglishLevelAssessment([], new Map())).toEqual({
      cefrLevel: "A1",
      totalCorrect: 0,
      totalQuestions: 0,
      scorePercent: 0,
      correctByLevel: { A1: 0, A2: 0, B1: 0 },
    });
  });
});
