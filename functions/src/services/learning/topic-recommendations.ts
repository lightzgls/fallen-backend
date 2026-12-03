import type { TopicRecommendationInput } from "../../contracts/learning/topic-recommendations.js";
import { vocabularyLevels } from "../../contracts/learning/topic-recommendations.js";
import type { TopicStudyState } from "../../contracts/learning/topic-study.js";
import {
  orderTopicSuggestions,
  selectTopicDifficulty,
  type TopicProgress,
} from "../../domain/topic-adaptation.js";
import { addDays, dayKey } from "../../shared/clock.js";
import { fail } from "../../shared/errors.js";
import type { Data } from "../../shared/types.js";
import catalog from "./topic-catalog.json";

const maxItems = 10;
const topics = new Map(catalog.topics.map((topic) => [topic.id, topic]));
const difficulties = new Map<string, number>(
  vocabularyLevels.map((level, index) => [level, index]),
);

type ReadTopicWords = (
  releaseId: string,
  wordIds: string[],
) => Promise<Map<string, Data>>;

type ReadTopicProgress = (
  meaningIds: string[],
  topicIds: string[],
) => Promise<TopicStudyState>;

export function listLearningTopics(
  interestTopicIds: string[],
  progress?: Map<string, TopicProgress>,
) {
  if (interestTopicIds.some((id) => !topics.has(id)))
    fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  const favorites = new Set(interestTopicIds);
  const items = [...catalog.topics].sort((a, b) => {
    const priority = Number(favorites.has(b.id)) - Number(favorites.has(a.id));
    if (priority) return priority;
    const left = progress?.get(a.id);
    const right = progress?.get(b.id);
    return (
      (right?.lastActivityDay ?? "").localeCompare(
        left?.lastActivityDay ?? "",
      ) || (right?.activityCount ?? 0) - (left?.activityCount ?? 0)
    );
  });
  return { items };
}

export async function getTopicRecommendations(
  input: TopicRecommendationInput,
  readWords: ReadTopicWords,
  readProgress?: ReadTopicProgress,
) {
  const { topicId, cefrLevel } = input;
  const allInterests = [...new Set(input.interestTopicIds)];
  if (!topics.has(topicId) || allInterests.some((id) => !topics.has(id))) {
    fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  }
  const interests = allInterests.filter((id) => id !== topicId);
  const topicCandidates = catalog.candidates.filter((sense) =>
    sense.topicIds.includes(topicId),
  );
  const state = await readProgress?.(
    topicCandidates.map((sense) => sense.meaningId),
    [topicId],
  );
  const progress = state?.topics.get(topicId);
  const since = addDays(dayKey(), -21);
  const difficulty = selectTopicDifficulty(
    cefrLevel,
    progress?.reviews.filter((review) => review.day >= since) ?? [],
  );
  const candidates = topicCandidates.map((sense) => {
    const scores: Record<string, number> = sense.scores;
    const topicScore = scores[topicId];
    const score = interests.length
      ? 0.6 * topicScore + 0.4 * Math.max(...interests.map((id) => scores[id]))
      : topicScore;
    return { ...sense, difficulty: difficulties.get(sense.cefr)!, score };
  });
  candidates.sort(
    (a, b) =>
      b.difficulty - a.difficulty ||
      b.score - a.score ||
      a.meaningId.localeCompare(b.meaningId),
  );

  const ordered = orderTopicSuggestions(
    candidates,
    difficulty,
    new Set([...(state?.meanings.keys() ?? []), ...input.excludeMeaningIds]),
    progress?.newMeaningCount ?? 0,
    maxItems,
  );
  const words = await readWords(catalog.releaseId, [
    ...new Set(ordered.map(({ candidate }) => candidate.wordId)),
  ]);
  const items = [];
  for (const { candidate, isChallenge } of ordered) {
    const word = words.get(candidate.wordId);
    const meaning = word?.meanings?.find(
      (value: Data) => value.id === candidate.meaningId,
    );
    if (!word || !meaning) continue;

    items.push({
      wordId: candidate.wordId,
      wordVersion: word.wordVersion,
      meaningId: candidate.meaningId,
      cefr: candidate.cefr,
      isChallenge,
      spelling: word.spelling,
      phonetic: word.phonetic,
      meaning: {
        id: meaning.id,
        partOfSpeech: meaning.partOfSpeech,
        text: meaning.text,
        example: meaning.example,
        exampleTranslation: meaning.exampleTranslation,
        imageAssetId: meaning.imageAssetId,
        imageAlt: meaning.imageAlt,
      },
    });
    if (items.length === maxItems) break;
  }

  return {
    topicId,
    cefrLevel,
    effectiveCefrLevel: difficulty.cefrLevel,
    releaseId: catalog.releaseId,
    items,
  };
}
