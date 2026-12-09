import type {
  AnswerOptionId,
  EnglishLevel,
} from "../contracts/learning/english-level.js";

export type CefrLevel = EnglishLevel["cefrLevel"];

export interface PlacementThresholds {
  a2MinPercent: number;
  b1MinPercent: number;
}

export const defaultPlacementThresholds: PlacementThresholds = {
  a2MinPercent: 45,
  b1MinPercent: 75,
};

export interface ScorableQuestion {
  id: string;
  cefrLevel: CefrLevel;
  correct: AnswerOptionId;
}

export interface PlacementScoreResult {
  cefrLevel: CefrLevel;
  totalCorrect: number;
  totalQuestions: number;
  scorePercent: number;
  correctByLevel: Record<CefrLevel, number>;
}

export function scoreLegacyPlacementLevel(
  correctByLevel: Readonly<Record<CefrLevel, number>>,
): CefrLevel {
  const passingAnswers = 3;
  if (
    correctByLevel.A1 < passingAnswers ||
    correctByLevel.A2 < passingAnswers
  ) {
    return "A1";
  }
  return correctByLevel.B1 >= passingAnswers ? "B1" : "A2";
}

/**
 * Scores an English placement assessment using overall accuracy percentage
 * and maps it to an overall CEFR level (A1, A2, or B1).
 */
export function scoreEnglishLevelAssessment(
  questions: readonly ScorableQuestion[],
  answers: ReadonlyMap<string, AnswerOptionId | null>,
  thresholds: PlacementThresholds = defaultPlacementThresholds,
): PlacementScoreResult {
  const totalQuestions = questions.length;
  const correctByLevel: Record<CefrLevel, number> = { A1: 0, A2: 0, B1: 0 };
  let totalCorrect = 0;

  for (const question of questions) {
    if (answers.get(question.id) === question.correct) {
      totalCorrect++;
      correctByLevel[question.cefrLevel]++;
    }
  }

  const scorePercent =
    totalQuestions === 0
      ? 0
      : Math.floor((totalCorrect * 100) / totalQuestions);

  let cefrLevel: CefrLevel = "A1";
  if (scorePercent >= thresholds.b1MinPercent) {
    cefrLevel = "B1";
  } else if (scorePercent >= thresholds.a2MinPercent) {
    cefrLevel = "A2";
  }

  return {
    cefrLevel,
    totalCorrect,
    totalQuestions,
    scorePercent,
    correctByLevel,
  };
}
