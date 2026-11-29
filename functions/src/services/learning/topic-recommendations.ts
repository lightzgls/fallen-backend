import type { TopicRecommendationInput } from "../../contracts/learning/topic-recommendations.js";
import { vocabularyLevels } from "../../contracts/learning/topic-recommendations.js";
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

export const listLearningTopics = async () => ({ items: catalog.topics });

export async function getTopicRecommendations(
  input: TopicRecommendationInput,
  readWords: ReadTopicWords,
) {
  const { topicId, cefrLevel } = input;
  const allInterests = [...new Set(input.interestTopicIds)];
  if (!topics.has(topicId) || allInterests.some((id) => !topics.has(id))) {
    fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
  }
  const interests = allInterests.filter((id) => id !== topicId);
  const maxDifficulty = difficulties.get(cefrLevel)!;
  const candidates = catalog.candidates.flatMap((sense) => {
    const difficulty = difficulties.get(sense.cefr)!;
    if (!sense.topicIds.includes(topicId) || difficulty > maxDifficulty)
      return [];

    const scores: Record<string, number> = sense.scores;
    const topicScore = scores[topicId];
    const score = interests.length
      ? 0.6 * topicScore + 0.4 * Math.max(...interests.map((id) => scores[id]))
      : topicScore;
    return [{ ...sense, difficulty, score }];
  });
  candidates.sort(
    (a, b) =>
      b.difficulty - a.difficulty ||
      b.score - a.score ||
      a.meaningId.localeCompare(b.meaningId),
  );

  const words = await readWords(catalog.releaseId, [
    ...new Set(candidates.map((sense) => sense.wordId)),
  ]);
  const items = [];
  for (const candidate of candidates) {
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

  return { topicId, cefrLevel, releaseId: catalog.releaseId, items };
}
