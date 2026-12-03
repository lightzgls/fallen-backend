import { z } from "zod";
import { identifier } from "../../shared/validation.js";

export const vocabularyLevels = ["A1", "A2", "B1"] as const;
export const cefrLevelSchema = z.enum(vocabularyLevels);
export const topicListSchema = z.strictObject({
  interestTopicIds: z.array(identifier).max(30).default([]),
  useLearningProgress: z.boolean().default(false),
});
export const topicRecommendationSchema = topicListSchema.extend({
  topicId: identifier,
  excludeMeaningIds: z.array(identifier).default([]),
  cefrLevel: cefrLevelSchema.default("A1"),
});

export type TopicRecommendationInput = z.output<
  typeof topicRecommendationSchema
>;
