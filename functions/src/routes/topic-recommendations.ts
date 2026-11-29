import {
  topicListSchema,
  topicRecommendationSchema,
} from "../contracts/learning/topic-recommendations.js";
import { topicStudySchema } from "../contracts/learning/topic-study.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { readTopicWords } from "../infrastructure/dictionary/topic-words.js";
import { topicStudyStore } from "../infrastructure/learning/topic-study.js";
import { requireUser } from "../middleware/auth.js";
import { recordTopicStudy as record } from "../services/learning/topic-study.js";
import catalog from "../services/learning/topic-catalog.json";
import {
  getTopicRecommendations,
  listLearningTopics,
} from "../services/learning/topic-recommendations.js";

export const topicRecommendationHandlers = {
  list: controller(topicListSchema, async (actor, input) => {
    const state = input.useLearningProgress
      ? await topicStudyStore.read(
          actor,
          [],
          catalog.topics.map((topic) => topic.id),
        )
      : undefined;
    return listLearningTopics(input.interestTopicIds, state?.topics);
  }),
  recommend: controller(topicRecommendationSchema, (actor, input) =>
    getTopicRecommendations(
      input,
      readTopicWords,
      input.useLearningProgress
        ? (meaningIds, topicIds) =>
            topicStudyStore.read(actor, meaningIds, topicIds)
        : undefined,
    ),
  ),
  record: controller(
    topicStudySchema,
    (actor, input) => record(actor, input, topicStudyStore),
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
export const recordTopicStudy = callable(
  "recordTopicStudy",
  topicRecommendationHandlers.record,
);
