import { z } from "zod";
import { cefrLevelSchema } from "./topic-recommendations.js";
import { answerOptions } from "./english-level.js";
import { commandId, identifier, version } from "../../shared/validation.js";

const option = z.string().trim().min(1).max(300);
export const assessmentQuestionSchema = z
  .strictObject({
    id: identifier,
    cefrLevel: cefrLevelSchema,
    context: z.string().trim().min(1).max(800),
    target: z.string().trim().min(1).max(160),
    options: z.strictObject({ a: option, b: option, c: option, d: option }),
    correct: z.enum(answerOptions),
  })
  .refine(
    ({ options }) =>
      new Set(Object.values(options).map((value) => value.toLowerCase()))
        .size === 4,
    "Bốn lựa chọn phải khác nhau.",
  );
export const assessmentQuestionsSchema = z
  .array(assessmentQuestionSchema)
  .max(40)
  .refine(
    (items) => new Set(items.map(({ id }) => id)).size === items.length,
    "Mã câu hỏi phải duy nhất.",
  );
export const assessmentDraftCommand = z.strictObject({
  commandId,
  expectedVersion: version,
});
export const saveAssessmentDraftSchema = assessmentDraftCommand.extend({
  questions: assessmentQuestionsSchema,
});

export type AssessmentQuestion = z.infer<typeof assessmentQuestionSchema>;
export type AssessmentBank = {
  assessmentVersion: string;
  questions: readonly AssessmentQuestion[];
};
