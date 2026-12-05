import { z } from "zod";
import { identifier } from "../../shared/validation.js";
import { cefrLevelSchema } from "./topic-recommendations.js";

const learningTopicSchema = z.strictObject({
  id: identifier,
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  image: z.string().trim().min(1).max(2000).optional(),
});

const topicCandidateSchema = z.strictObject({
  wordId: identifier,
  meaningId: identifier,
  cefr: cefrLevelSchema,
  topicIds: z.array(identifier).min(1),
  scores: z.record(identifier, z.number()).default({}),
});

export const learningCatalogSchema = z.strictObject({
  topics: z.array(learningTopicSchema),
  candidates: z.array(topicCandidateSchema),
});

export type LearningTopic = z.output<typeof learningTopicSchema>;
export type TopicCandidate = z.output<typeof topicCandidateSchema>;
export type TopicCatalog = z.output<typeof learningCatalogSchema> & {
  releaseId: string;
};
