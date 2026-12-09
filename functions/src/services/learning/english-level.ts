import type { AssessmentBank } from "../../contracts/learning/assessment-admin.js";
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
  questions,
} from "../../domain/english-level-bank.js";
import { fail } from "../../shared/errors.js";
import { checkVersion } from "../../shared/validation.js";

const passingAnswers = 3;

const defaultBank: AssessmentBank = { assessmentVersion, questions };

export function getEnglishLevelAssessment({
  assessmentVersion,
  questions,
}: AssessmentBank = defaultBank) {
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

export function estimateEnglishLevel(
  input: EnglishLevelAssessmentInput,
  { assessmentVersion, questions }: AssessmentBank = defaultBank,
) {
  if (input.assessmentVersion !== assessmentVersion) {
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

  const correctByLevel = { A1: 0, A2: 0, B1: 0 };
  for (const question of questions) {
    if (answers.get(question.id) === question.correct)
      correctByLevel[question.cefrLevel]++;
  }
  let cefrLevel: EnglishLevel["cefrLevel"] = "A1";
  if (
    correctByLevel.A1 >= passingAnswers &&
    correctByLevel.A2 >= passingAnswers
  ) {
    cefrLevel = correctByLevel.B1 >= passingAnswers ? "B1" : "A2";
  }
  return { cefrLevel, assessmentVersion, correctByLevel };
}

export function saveEnglishLevel(
  actor: Actor,
  input: SaveEnglishLevelInput,
  store: ProfileStore,
  readBank: (version: string) => Promise<AssessmentBank> = async () =>
    defaultBank,
) {
  return store.command(actor, "saveEnglishLevel", input, async (tx) => {
    const user = (await tx.readProfile()) ?? fail("NOT_FOUND");
    checkVersion(user.profileVersion, input.expectedProfileVersion);
    let englishLevel: EnglishLevel;
    if (input.source === "SELF_SELECTED") {
      englishLevel = { source: input.source, cefrLevel: input.cefrLevel };
    } else {
      const result = estimateEnglishLevel(
        input,
        await readBank(input.assessmentVersion),
      );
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
