import type { Actor } from "../../contracts/callable.js";
import {
  answerOptions,
  type EnglishLevel,
  type EnglishLevelAssessmentInput,
  type SaveEnglishLevelInput,
} from "../../contracts/learning/english-level.js";
import type { ProfileStore } from "../../contracts/profile/store.js";
import {
  assessmentVersion,
  legacyAssessmentVersion,
  questions,
} from "../../domain/english-level-bank.js";
import {
  scoreEnglishLevelAssessment,
  scoreLegacyPlacementLevel,
} from "../../domain/english-level-scorer.js";
import { fail } from "../../shared/errors.js";
import { checkVersion } from "../../shared/validation.js";

export function getEnglishLevelAssessment() {
  return {
    assessmentVersion,
    questions: questions.map(({ id, context, target, options }) => ({
      id,
      context,
      target,
      options: answerOptions.map((id) => ({ id, text: options[id] })),
    })),
  };
}

export function estimateEnglishLevel(input: EnglishLevelAssessmentInput) {
  const isLegacy = input.assessmentVersion === legacyAssessmentVersion;
  if (!isLegacy && input.assessmentVersion !== assessmentVersion) {
    fail(
      "VALIDATION_FAILED",
      "Bài ước lượng đã được cập nhật. Hãy tải lại câu hỏi.",
    );
  }
  const answers = new Map(
    input.answers.map(({ questionId, optionId }) => [questionId, optionId]),
  );
  if (
    input.answers.length !== questions.length ||
    answers.size !== questions.length ||
    questions.some(({ id }) => !answers.has(id))
  ) {
    fail(
      "VALIDATION_FAILED",
      "Gửi mỗi câu hỏi đúng một lần. Chọn không biết nếu muốn bỏ qua.",
    );
  }

  const scored = scoreEnglishLevelAssessment(questions, answers);
  return {
    cefrLevel: isLegacy
      ? scoreLegacyPlacementLevel(scored.correctByLevel)
      : scored.cefrLevel,
    assessmentVersion: input.assessmentVersion,
    totalCorrect: scored.totalCorrect,
    totalQuestions: scored.totalQuestions,
    scorePercent: scored.scorePercent,
    correctByLevel: scored.correctByLevel,
  };
}

export function saveEnglishLevel(
  actor: Actor,
  input: SaveEnglishLevelInput,
  store: ProfileStore,
) {
  return store.command(actor, "saveEnglishLevel", input, async (tx) => {
    const user = (await tx.readProfile()) ?? fail("NOT_FOUND");
    checkVersion(user.profileVersion, input.expectedProfileVersion);
    let englishLevel: EnglishLevel;
    if (input.source === "SELF_SELECTED") {
      englishLevel = { source: input.source, cefrLevel: input.cefrLevel };
    } else {
      const result = estimateEnglishLevel(input);
      englishLevel = {
        source: input.source,
        cefrLevel: result.cefrLevel,
        assessmentVersion: result.assessmentVersion,
      };
    }
    const profileVersion = user.profileVersion + 1;
    tx.saveProfile({
      ...user,
      englishLevel,
      profileVersion,
      updatedAt: tx.now,
    });
    return { englishLevel, profileVersion };
  });
}
