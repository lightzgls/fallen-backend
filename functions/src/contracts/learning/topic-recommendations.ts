import { z } from "zod";
import { identifier } from "../../shared/validation.js";

export const vocabularyLevels = ["A1", "A2", "B1"] as const;
export const cefrLevelSchema = z.enum(vocabularyLevels);
export const topicListSchema = z.strictObject({
  interestTopicIds: z.array(identifier).max(30).default([]),
  useLearningProgress: z.boolean().default(false),
});
const recentQueries = z
  .array(z.string().trim().min(2).max(100))
  .max(50)
  .default([]);

export const topicRecommendationSchema = topicListSchema.extend({
  topicId: identifier,
  recentQueries,
  preferRecentTopic: z.boolean().default(false),
  activeTopicId: identifier.optional(),
  seenMeaningIds: z.array(identifier).max(600).default([]),
  recentRecallPercent: z.number().int().min(0).max(100).optional(),
  excludeMeaningIds: z.array(identifier).default([]),
  collectSuggestions: z.boolean().default(false),
  previouslyShownMeaningIds: z.array(identifier).max(10).default([]),
  cefrLevel: cefrLevelSchema.default("A1"),
});

export const topicCollectionSchema = z.strictObject({
  topicId: identifier,
  after: z.number().int().nonnegative().default(0),
});

const offlineTopicSchema = z.strictObject({
  topicId: identifier,
  cefrLevel: cefrLevelSchema.default("A1"),
});

export const offlineTopicPackSchema = offlineTopicSchema.extend({
  includeHarder: z.boolean().default(false),
  recentQueries,
  excludeMeaningIds: z.array(identifier).default([]),
});

export const syncOfflineTopicSchema = offlineTopicSchema.extend({
  releaseId: identifier,
  meaningIds: z.array(identifier).min(1).max(30),
});

export type TopicRecommendationInput = z.output<
  typeof topicRecommendationSchema
>;
