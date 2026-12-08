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
import {
  groupRecentKalaQueries,
  localRecentSearchEnabled,
  rankRecentKalaMeanings,
} from "../infrastructure/learning/recent-kala-search.js";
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
} from "../services/learning/topic-recommendations.js";

async function readCatalogForTopic(topicId: string) {
  const published = await readPublishedTopicCatalog();
  if (!published) return undefined;
  const topic = await published.readTopic(topicId);
  if (!topic) fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  return {
    releaseId: published.releaseId,
    topics: [topic],
    candidates: await published.listCandidates(topicId),
  };
}

async function groupedRecommendations(
  actor: Actor,
  input: TopicRecommendationInput,
) {
  if (
    !input.preferRecentTopic ||
    input.collectSuggestions ||
    !input.recentQueries.length ||
    !localRecentSearchEnabled()
  )
    return;
  const published = await readPublishedTopicCatalog();
  if (!published?.releaseId.startsWith("kala-local-")) return;
  const [topics, candidates] = await Promise.all([
    published.listTopics(),
    published.listCandidates(),
  ]);
  const members = Object.fromEntries(
    topics.map(({ id }) => [
      id,
      candidates
        .filter(({ topicIds }) => topicIds.includes(id))
        .map(({ meaningId }) => meaningId),
    ]),
  );
  const groups = await groupRecentKalaQueries(
    published.releaseId,
    input.recentQueries,
    candidates.map(({ meaningId }) => meaningId),
    members,
  );
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const recommendations = [];
  for (const group of groups) {
    const topic = byId.get(group.topicId);
    if (!topic) continue;
    const result = await getTopicRecommendations(
      { ...input, topicId: topic.id },
      readTopicWords,
      input.useLearningProgress
        ? (meaningIds, topicIds) =>
            topicStudyStore.read(actor, meaningIds, topicIds)
        : undefined,
      undefined,
      { releaseId: published.releaseId, topics: [topic], candidates },
      new Map(Object.entries(group.scores)),
    );
    if (result.items.length) recommendations.push(result);
    if (recommendations.length === 3) break;
  }
  return balanceTopicSuggestions(recommendations);
}

async function recommendationCatalog(input: TopicRecommendationInput) {
  const topicId = input.topicId;
  const published = await readPublishedTopicCatalog();
  if (!published) return { topicId };
  const topic = await published.readTopic(topicId);
  if (!topic) fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  const candidates = await published.listCandidates(topicId);
  const scores = await rankRecentKalaMeanings(
    published.releaseId,
    input.recentQueries,
    candidates.map(({ meaningId }) => meaningId),
  );
  return {
    topicId,
    scores,
    catalog: { releaseId: published.releaseId, topics: [topic], candidates },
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
    const grouped = await groupedRecommendations(actor, input);
    if (grouped) return grouped;
    const { topicId, scores, catalog } = await recommendationCatalog(input);
    return getTopicRecommendations(
      { ...input, topicId },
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
              topicId,
              releaseId,
              items,
              previouslyShown,
            );
          }
        : undefined,
      catalog,
      scores,
    );
  }),
  offlinePack: controller(offlineTopicPackSchema, async (_, input) => {
    const catalog = await readCatalogForTopic(input.topicId);
    const pack = await getOfflineTopicWords(
      input.topicId,
      input.cefrLevel,
      readTopicWords,
      input.includeHarder,
      catalog,
    );
    const scores = await rankRecentKalaMeanings(
      pack.releaseId,
      input.recentQueries,
      pack.items.map(({ meaningId }) => meaningId),
    );
    if (!scores.size) return pack;
    const recentSearchOrder = [...scores.keys()].sort(
      (a, b) => scores.get(b)! - scores.get(a)!,
    );
    return { ...pack, recentSearchOrder };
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
        await catalog?.readCandidates(input.meaningIds),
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
