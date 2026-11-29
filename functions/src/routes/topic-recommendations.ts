import { topicRecommendationSchema } from "../contracts/learning/topic-recommendations.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { readTopicWords } from "../infrastructure/dictionary/topic-words.js";
import { empty } from "../shared/validation.js";
import {
  getTopicRecommendations,
  listLearningTopics,
} from "../services/learning/topic-recommendations.js";

export const topicRecommendationHandlers = {
  list: controller(empty, listLearningTopics),
  recommend: controller(topicRecommendationSchema, (_actor, input) =>
    getTopicRecommendations(input, readTopicWords),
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
