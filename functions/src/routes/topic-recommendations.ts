import {
  offlineTopicPackSchema,
  syncOfflineTopicSchema,
  topicCollectionSchema,
  topicListSchema,
  topicRecommendationSchema,
} from "../contracts/learning/topic-recommendations.js";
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
import { readPublishedTopicCatalog } from "../infrastructure/learning/published-topic-catalog.js";
import { fail } from "../shared/errors.js";
import {
  assertTopicExists,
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
  recommend: controller(topicRecommendationSchema, async (actor, input) =>
    getTopicRecommendations(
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
      await readCatalogForTopic(input.topicId),
    ),
  ),
  offlinePack: controller(offlineTopicPackSchema, async (_, input) =>
    getOfflineTopicWords(
      input.topicId,
      input.cefrLevel,
      readTopicWords,
      input.includeHarder,
      await readCatalogForTopic(input.topicId),
    ),
  ),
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
