import { z } from "zod";
import { identifier } from "../../shared/validation.js";

export const vocabularyLevels = ["A1", "A2", "B1"] as const;
export const topicRecommendationSchema = z.strictObject({
  topicId: identifier,
  cefrLevel: z.enum(vocabularyLevels).default("A1"),
  interestTopicIds: z.array(identifier).max(30).default([]),
});

export type TopicRecommendationInput = z.output<
  typeof topicRecommendationSchema
>;
