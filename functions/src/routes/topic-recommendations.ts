import type { z } from "zod";
import {
  offlineTopicPackSchema,
  syncOfflineTopicSchema,
  topicCollectionSchema,
  topicListSchema,
  topicRecommendationSchema,
  type TopicRecommendationInput,
} from "../contracts/learning/topic-recommendations.js";
import type { Actor } from "../contracts/callable.js";
import { topicStudySchema } from "../contracts/learning/topic-study.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { readTopicWords } from "../infrastructure/dictionary/topic-words.js";
import {
  collectTopicWords,
  listCollectedTopicWords,
} from "../infrastructure/learning/topic-collection.js";
import { topicStudyStore } from "../infrastructure/learning/topic-study.js";
import { requireUser } from "../middleware/auth.js";
import { recordTopicStudy as record } from "../services/learning/topic-study.js";
import { retrieveFullKala } from "../infrastructure/learning/recent-kala-search.js";
import { readPublishedTopicCatalog } from "../infrastructure/learning/published-topic-catalog.js";
import { fail } from "../shared/errors.js";
import {
  assertTopicExists,
  balanceTopicSuggestions,
  legacyLearningTopics,
  getOfflineTopicWords,
  getTopicRecommendations,
  offlineTopicItems,
  listLearningTopics,
  scoreTopicOverlap,
} from "../services/learning/topic-recommendations.js";

type PublishedCatalog = NonNullable<
  Awaited<ReturnType<typeof readPublishedTopicCatalog>>
>;

async function readCatalogForTopic(
  published: PublishedCatalog | undefined,
  topicId: string,
) {
  if (!published) return undefined;
  const topic = await published.readTopic(topicId);
  if (!topic) fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  return {
    releaseId: published.releaseId,
    topics: [topic],
    candidates: await published.listCandidates(topicId),
  };
}

async function fullKalaRecommendations(
  published: PublishedCatalog,
  actor: Actor,
  input: TopicRecommendationInput,
) {
  const topics = await published.listTopics();
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const topic =
    byId.get(input.topicId) ??
    fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  const active =
    !input.collectSuggestions &&
    input.activeTopicId &&
    byId.has(input.activeTopicId)
      ? input.activeTopicId
      : undefined;
  const chosen = active ?? topic.id;
  const learned = input.useLearningProgress
    ? await topicStudyStore.learnedMeaningIds(actor)
    : [];
  const ranked = await retrieveFullKala({
    topicId: chosen,
    activeTopicId: active,
    recentQueries: input.recentQueries,
    grouped: input.preferRecentTopic && !input.collectSuggestions,
    excludeMeaningIds: [
      ...input.excludeMeaningIds,
      ...input.seenMeaningIds,
      ...learned,
    ],
  });
  const groups = Object.entries(ranked.support).map(([topicId, support]) => ({
    topicId,
    support,
  }));
  const recommendations = [];
  for (const group of ranked.groups) {
    const member = byId.get(group.topicId);
    if (!member) continue;
    const candidates = await published.readRankedCandidates(
      Object.keys(group.scores),
    );
    if (input.collectSuggestions && input.previouslyShownMeaningIds.length) {
      const known = new Set(candidates.map(({ meaningId }) => meaningId));
      const previous = await published.readCandidates(
        input.previouslyShownMeaningIds,
        member.id,
      );
      candidates.push(
        ...previous.filter(({ meaningId }) => !known.has(meaningId)),
      );
    }
    const result = await getTopicRecommendations(
      {
        ...input,
        topicId: member.id,
        excludeMeaningIds: [...input.excludeMeaningIds, ...learned],
      },
      readTopicWords,
      input.useLearningProgress
        ? (meaningIds, topicIds) =>
            topicStudyStore.read(actor, meaningIds, topicIds)
        : undefined,
      input.collectSuggestions
        ? (releaseId, items, previouslyShown) => {
            requireUser(actor);
            return collectTopicWords(
              actor,
              member.id,
              releaseId,
              items,
              previouslyShown,
            );
          }
        : undefined,
      { releaseId: published.releaseId, topics: [member], candidates },
      scoreTopicOverlap(
        candidates,
        new Map(Object.entries(group.scores)),
        groups,
        member.id,
        active,
      ),
    );
    if (!input.preferRecentTopic || input.collectSuggestions) return result;
    if (result.items.length) recommendations.push(result);
    if (recommendations.length === 3) break;
  }
  return (
    balanceTopicSuggestions(recommendations) ?? {
      topicId: chosen,
      releaseId: published.releaseId,
      cefrLevel: input.cefrLevel,
      effectiveCefrLevel: input.cefrLevel,
      items: [],
    }
  );
}

async function fullKalaPack(
  published: PublishedCatalog,
  input: z.output<typeof offlineTopicPackSchema>,
) {
  const topic = await published.readTopic(input.topicId);
  if (!topic) fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  const ranked = await retrieveFullKala({ ...input, grouped: false });
  const scores = new Map(Object.entries(ranked.groups[0]?.scores ?? {}));
  const candidates = await published.readRankedCandidates([...scores.keys()]);
  const groups = Object.entries(ranked.support).map(([topicId, support]) => ({
    topicId,
    support,
  }));
  const ordering = scoreTopicOverlap(
    candidates,
    scores,
    groups,
    input.topicId,
    input.topicId,
  );
  const pack = await getOfflineTopicWords(
    input.topicId,
    input.cefrLevel,
    readTopicWords,
    input.includeHarder,
    { releaseId: published.releaseId, topics: [topic], candidates },
  );
  return {
    ...pack,
    indexedMeaningCount: ranked.indexSize,
    recentSearchOrder: pack.items
      .map(({ meaningId }) => meaningId)
      .sort((a, b) => (ordering.get(b) ?? 0) - (ordering.get(a) ?? 0)),
  };
}

export const topicRecommendationHandlers = {
  list: controller(topicListSchema, async (actor, input) => {
    const catalog = await readPublishedTopicCatalog();
    const topics = catalog ? await catalog.listTopics() : legacyLearningTopics;
    const state = input.useLearningProgress
      ? await topicStudyStore.read(
          actor,
          [],
          topics.map((topic) => topic.id),
        )
      : undefined;
    return listLearningTopics(input.interestTopicIds, state?.topics, topics);
  }),
  recommend: controller(topicRecommendationSchema, async (actor, input) => {
    const published = await readPublishedTopicCatalog();
    if (published?.fullKala)
      return fullKalaRecommendations(published, actor, input);
    return getTopicRecommendations(
      input,
      readTopicWords,
      input.useLearningProgress
        ? (meaningIds, topicIds) =>
            topicStudyStore.read(actor, meaningIds, topicIds)
        : undefined,
      input.collectSuggestions
        ? (releaseId, items, previouslyShown) => {
            requireUser(actor);
            return collectTopicWords(
              actor,
              input.topicId,
              releaseId,
              items,
              previouslyShown,
            );
          }
        : undefined,
      await readCatalogForTopic(published, input.topicId),
    );
  }),
  offlinePack: controller(offlineTopicPackSchema, async (_, input) => {
    const published = await readPublishedTopicCatalog();
    if (published?.fullKala) return fullKalaPack(published, input);
    return getOfflineTopicWords(
      input.topicId,
      input.cefrLevel,
      readTopicWords,
      input.includeHarder,
      await readCatalogForTopic(published, input.topicId),
    );
  }),
  syncOffline: controller(
    syncOfflineTopicSchema,
    async (actor, input) => {
      const catalog = await readPublishedTopicCatalog(input.releaseId);
      const items = await offlineTopicItems(
        input.topicId,
        input.releaseId,
        input.meaningIds,
        readTopicWords,
        await catalog?.readCandidates(input.meaningIds, input.topicId),
      );
      await collectTopicWords(actor, input.topicId, input.releaseId, items);
      return { meaningIds: items.map((item) => item.meaningId) };
    },
    requireUser,
  ),
  collection: controller(
    topicCollectionSchema,
    async (actor, input) => {
      const catalog = await readPublishedTopicCatalog();
      const topic = await catalog?.readTopic(input.topicId);
      assertTopicExists(
        input.topicId,
        catalog ? (topic ? [topic] : []) : undefined,
      );
      return listCollectedTopicWords(actor, input.topicId, input.after);
    },
    requireUser,
  ),
  record: controller(
    topicStudySchema,
    async (actor, input) => {
      const catalog = await readPublishedTopicCatalog(input.releaseId);
      const candidates = await catalog?.readCandidates(
        input.attempts.map(({ meaningId }) => meaningId),
        input.topicId,
      );
      return record(actor, input, topicStudyStore, candidates);
    },
    requireUser,
  ),
};

export const getLearningTopics = callable(
  "getLearningTopics",
  topicRecommendationHandlers.list,
  { access: "public" },
);
export const getLearningTopicRecommendations = callable(
  "getLearningTopicRecommendations",
  topicRecommendationHandlers.recommend,
  { access: "public" },
);
export const getTopicCollection = callable(
  "getTopicCollection",
  topicRecommendationHandlers.collection,
);

export const getOfflineTopicPack = callable(
  "getOfflineTopicPack",
  topicRecommendationHandlers.offlinePack,
  { access: "public" },
);

export const syncOfflineTopic = callable(
  "syncOfflineTopic",
  topicRecommendationHandlers.syncOffline,
);

export const recordTopicStudy = callable(
  "recordTopicStudy",
  topicRecommendationHandlers.record,
);
