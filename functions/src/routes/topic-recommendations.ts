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

async function recentTopicGroups(
  published: PublishedCatalog | undefined,
  queries: string[],
  activeTopicId?: string,
) {
  if (
    !published?.releaseId.startsWith("kala-local-") ||
    !queries.length ||
    !localRecentSearchEnabled()
  )
    return;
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
  const allGroups = await groupRecentKalaQueries(
    published.releaseId,
    queries,
    candidates.map(({ meaningId }) => meaningId),
    members,
  );
  const strongestSupport = Math.max(
    0,
    ...allGroups.map(({ support }) => support),
  );
  // A weak secondary match should not take a full lane away from supported topics.
  const groups = allGroups.filter(
    ({ topicId, support }) =>
      topicId === activeTopicId || support >= strongestSupport / 4,
  );
  return { releaseId: published.releaseId, topics, candidates, groups };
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
  const context = await recentTopicGroups(
    await readPublishedTopicCatalog(),
    input.recentQueries,
    input.activeTopicId,
  );
  if (!context?.groups.length) return;

  const { topics, candidates, groups, releaseId } = context;
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const active =
    input.activeTopicId && byId.has(input.activeTopicId)
      ? input.activeTopicId
      : undefined;
  const orderedGroups = [...groups].sort(
    (a, b) => Number(b.topicId === active) - Number(a.topicId === active),
  );
  const recommendations = [];
  for (const group of orderedGroups) {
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
      { releaseId, topics: [topic], candidates },
      scoreTopicOverlap(
        candidates,
        new Map(Object.entries(group.scores)),
        groups,
        group.topicId,
        active,
      ),
    );
    if (result.items.length) recommendations.push(result);
    if (recommendations.length === 3) break;
  }
  return balanceTopicSuggestions(recommendations);
}

async function recommendationCatalog(input: TopicRecommendationInput) {
  let topicId = input.topicId;
  const published = await readPublishedTopicCatalog();
  if (!published) return { topicId };
  const active =
    !input.collectSuggestions &&
    localRecentSearchEnabled() &&
    published.releaseId.startsWith("kala-local-") &&
    input.activeTopicId
      ? await published.readTopic(input.activeTopicId)
      : undefined;
  if (active) topicId = active.id;
  const topic = active ?? (await published.readTopic(topicId));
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
    const published = await readPublishedTopicCatalog();
    const catalog = await readCatalogForTopic(published, input.topicId);
    const pack = await getOfflineTopicWords(
      input.topicId,
      input.cefrLevel,
      readTopicWords,
      input.includeHarder,
      catalog,
    );
    const recent = await recentTopicGroups(
      published,
      input.recentQueries,
      input.topicId,
    );
    const group = recent?.groups.find(
      ({ topicId }) => topicId === input.topicId,
    );
    const scores = group
      ? new Map(Object.entries(group.scores))
      : await rankRecentKalaMeanings(
          pack.releaseId,
          input.recentQueries,
          pack.items.map(({ meaningId }) => meaningId),
        );
    if (!scores.size) return pack;
    const eligible = new Set(pack.items.map(({ meaningId }) => meaningId));
    const ranked = scoreTopicOverlap(
      (catalog?.candidates ?? []).filter(({ meaningId }) =>
        eligible.has(meaningId),
      ),
      scores,
      recent?.groups ?? [],
      input.topicId,
      input.topicId,
    );
    const recentSearchOrder = [...ranked.keys()].sort(
      (a, b) => ranked.get(b)! - ranked.get(a)!,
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
