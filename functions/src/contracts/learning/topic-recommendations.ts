import { z } from "zod";
import { identifier } from "../../shared/validation.js";

export const vocabularyLevels = ["A1", "A2", "B1"] as const;
export const cefrLevelSchema = z.enum(vocabularyLevels);
export const topicRecommendationSchema = z.strictObject({
  topicId: identifier,
  cefrLevel: cefrLevelSchema.default("A1"),
  interestTopicIds: z.array(identifier).max(30).default([]),
});

export type TopicRecommendationInput = z.output<
  typeof topicRecommendationSchema
>;
