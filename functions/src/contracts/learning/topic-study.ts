import { z } from "zod";
import type { Actor } from "../callable.js";
import type {
  MeaningProgress,
  TopicProgress,
} from "../../domain/topic-adaptation.js";
import { commandId, identifier } from "../../shared/validation.js";

export const topicStudySchema = z.strictObject({
  commandId,
  releaseId: identifier,
  topicId: identifier,
  attempts: z
    .array(
      z.strictObject({
        meaningId: identifier,
        outcome: z.enum(["LEARNED", "REMEMBERED", "NOT_REMEMBERED"]),
        occurredAt: z.iso.datetime({ offset: true }),
      }),
    )
    .min(1)
    .max(30),
});

export type TopicStudyInput = z.output<typeof topicStudySchema>;

export interface TopicStudyState {
  meanings: Map<string, MeaningProgress>;
  topics: Map<string, TopicProgress>;
}

export interface TopicStudyUpdates extends TopicStudyState {
  receipt: { learned: number; reviews: number; affectedTopicIds: string[] };
}

export interface TopicStudyStore {
  record(
    actor: Actor,
    input: TopicStudyInput,
    meaningIds: string[],
    topicIds: string[],
    apply: (now: Date, state: TopicStudyState) => TopicStudyUpdates,
  ): Promise<unknown>;
  read(
    actor: Actor,
    meaningIds: string[],
    topicIds: string[],
  ): Promise<TopicStudyState>;
}
