import { z } from "zod";
import { commandId, identifier, version } from "../../shared/validation.js";
import { cefrLevelSchema } from "./topic-recommendations.js";

export const answerOptions = ["a", "b", "c", "d"] as const;
export type AnswerOptionId = (typeof answerOptions)[number];
const answer = z.strictObject({
  questionId: identifier,
  optionId: z.enum(answerOptions).nullable(),
});

export const englishLevelAssessmentSchema = z.strictObject({
  assessmentVersion: identifier,
  answers: z.array(answer).min(1).max(40),
});

const selectedLevel = z.strictObject({
  source: z.literal("SELF_SELECTED"),
  cefrLevel: cefrLevelSchema,
});
const estimatedLevel = z.strictObject({
  source: z.literal("ESTIMATED"),
  cefrLevel: cefrLevelSchema,
  assessmentVersion: identifier,
});
export const englishLevelSchema = z.discriminatedUnion("source", [
  selectedLevel,
  estimatedLevel,
]);

const command = { commandId, expectedProfileVersion: version };
export const saveEnglishLevelSchema = z.discriminatedUnion("source", [
  selectedLevel.extend(command),
  englishLevelAssessmentSchema.extend({
    source: z.literal("ESTIMATED"),
    ...command,
  }),
]);

export type EnglishLevel = z.output<typeof englishLevelSchema>;
export type EnglishLevelAssessmentInput = z.output<
  typeof englishLevelAssessmentSchema
>;
export type SaveEnglishLevelInput = z.output<typeof saveEnglishLevelSchema>;
