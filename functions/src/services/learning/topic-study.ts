import type { TopicCandidate } from "../../contracts/learning/topic-catalog.js";
import type { Actor } from "../../contracts/callable.js";
import type {
  TopicStudyInput,
  TopicStudyStore,
  TopicStudyUpdates,
} from "../../contracts/learning/topic-study.js";
import {
  applyTopicAttempt,
  emptyTopicProgress,
  refreshTopic,
  type CefrLevel,
} from "../../domain/topic-adaptation.js";
import { dayKey } from "../../shared/clock.js";
import { fail } from "../../shared/errors.js";
import catalog from "./topic-catalog.json";
import offlineFoodCatalog from "./offline-food-catalog.json";
import { previewTopicCatalog } from "./topic-kala-preview.js";

const candidatesByRelease = new Map(
  [
    catalog,
    offlineFoodCatalog,
    ...(previewTopicCatalog ? [previewTopicCatalog] : []),
  ].map(({ releaseId, candidates }) => [
    releaseId,
    new Map(candidates.map((candidate) => [candidate.meaningId, candidate])),
  ]),
);

export function recordTopicStudy(
  actor: Actor,
  input: TopicStudyInput,
  store: TopicStudyStore,
  publishedCandidates?: TopicCandidate[],
) {
  const candidates = publishedCandidates
    ? new Map(
        publishedCandidates.map((candidate) => [
          candidate.meaningId,
          candidate,
        ]),
      )
    : (candidatesByRelease.get(input.releaseId) ?? fail("RELEASE_UNAVAILABLE"));
  const attempts = input.attempts
    .map((attempt) => {
      const sense = candidates.get(attempt.meaningId);
      if (!sense || !sense.topicIds.includes(input.topicId))
        fail("VALIDATION_FAILED", "Từ không thuộc chủ đề đã học.");
      return { ...attempt, sense, time: Date.parse(attempt.occurredAt) };
    })
    .sort((a, b) => a.time - b.time);
  const meaningIds = [...new Set(attempts.map(({ meaningId }) => meaningId))];
  const topicIds = [
    ...new Set(attempts.flatMap(({ sense }) => sense.topicIds)),
  ];

  return store.record(actor, input, meaningIds, topicIds, (now, state) => {
    const changes: TopicStudyUpdates = {
      meanings: new Map(),
      topics: new Map(),
      receipt: { learned: 0, reviews: 0, affectedTopicIds: [] },
    };
    for (const { meaningId, outcome, time, sense } of attempts) {
      if (time > now.getTime() + 300_000)
        fail("VALIDATION_FAILED", "Thời điểm học chưa xảy ra.");
      const occurredAt = new Date(Math.min(time, now.getTime()));
      const day = dayKey(occurredAt);
      const newMeaning = outcome === "LEARNED";
      const progress = applyTopicAttempt({
        progress:
          changes.meanings.get(meaningId) ?? state.meanings.get(meaningId),
        kind: newMeaning ? "LEARNED" : "REVIEWED",
        occurredAt,
        day,
      });
      if (!progress) continue;

      changes.meanings.set(meaningId, progress);
      if (newMeaning) changes.receipt.learned++;
      else changes.receipt.reviews++;
      for (const topicId of sense.topicIds) {
        const previous =
          changes.topics.get(topicId) ??
          state.topics.get(topicId) ??
          emptyTopicProgress();
        changes.topics.set(
          topicId,
          refreshTopic(previous, {
            origin: topicId === input.topicId,
            newMeaning,
            day,
            review: newMeaning
              ? undefined
              : {
                  meaningId,
                  day,
                  cefr: sense.cefr as CefrLevel,
                  remembered: outcome === "REMEMBERED",
                },
          }),
        );
      }
    }
    changes.receipt.affectedTopicIds = [...changes.topics.keys()].sort();
    return changes;
  });
}
