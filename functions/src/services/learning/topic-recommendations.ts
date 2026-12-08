import {
  learningCatalogSchema,
  type LearningTopic,
  type TopicCandidate,
  type TopicCatalog,
} from "../../contracts/learning/topic-catalog.js";
import type { TopicRecommendationInput } from "../../contracts/learning/topic-recommendations.js";
import { vocabularyLevels } from "../../contracts/learning/topic-recommendations.js";
import type { TopicStudyState } from "../../contracts/learning/topic-study.js";
import {
  orderTopicSuggestions,
  selectTopicDifficulty,
  type TopicProgress,
} from "../../domain/topic-adaptation.js";
import { addDays, dayKey } from "../../shared/clock.js";
import { ApplicationError, fail } from "../../shared/errors.js";
import type { Data } from "../../shared/types.js";
import bundledTopicData from "./topic-catalog.json";
import { previewTopicCatalog } from "./topic-kala-preview.js";
import offlineFoodData from "./offline-food-catalog.json";

const parseLegacyCatalog = (data: {
  releaseId: string;
  topics: unknown;
  candidates: unknown;
}) => ({
  releaseId: data.releaseId,
  ...learningCatalogSchema.parse({
    topics: data.topics,
    candidates: data.candidates,
  }),
});
const bundledTopicCatalog = parseLegacyCatalog(bundledTopicData);
const offlineFoodCatalog = parseLegacyCatalog(offlineFoodData);
const catalog = previewTopicCatalog ?? bundledTopicCatalog;
const maxItems = 10;
export const legacyLearningTopics = catalog.topics;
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
  availableTopics: LearningTopic[] = legacyLearningTopics,
) {
  const favorites = new Set(interestTopicIds);
  const items = [...availableTopics].sort((a, b) => {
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

export function assertTopicExists(
  topicId: string,
  availableTopics: LearningTopic[] = legacyLearningTopics,
) {
  if (!availableTopics.some(({ id }) => id === topicId))
    fail("VALIDATION_FAILED", "Chủ đề học không hợp lệ.");
}

export async function getTopicRecommendations(
  input: TopicRecommendationInput,
  readWords: ReadTopicWords,
  readProgress?: ReadTopicProgress,
  collect?: CollectRecommendations,
  published?: TopicCatalog,
  semanticScores: ReadonlyMap<string, number> = new Map(),
) {
  if (published)
    return recommendFromCatalog(
      published,
      input,
      readWords,
      readProgress,
      collect,
      semanticScores,
    );
  try {
    return await recommendFromCatalog(
      catalog,
      input,
      readWords,
      readProgress,
      collect,
    );
  } catch (error) {
    if (!previewTopicCatalog || !unavailableRelease(error)) throw error;
    return recommendFromCatalog(
      bundledTopicCatalog,
      input,
      readWords,
      readProgress,
      collect,
    );
  }
}

type CollectRecommendations = (
  releaseId: string,
  items: Awaited<ReturnType<typeof topicItems>>,
  previouslyShown: Awaited<ReturnType<typeof topicItems>>,
) => Promise<void>;

function unavailableRelease(error: unknown) {
  return (
    error instanceof ApplicationError &&
    error.details.code === "RELEASE_UNAVAILABLE"
  );
}

async function recommendFromCatalog(
  activeCatalog: TopicCatalog,
  input: TopicRecommendationInput,
  readWords: ReadTopicWords,
  readProgress?: ReadTopicProgress,
  collect?: CollectRecommendations,
  semanticScores: ReadonlyMap<string, number> = new Map(),
) {
  const { topicId, cefrLevel } = input;
  const allInterests = [...new Set(input.interestTopicIds)];
  assertTopicExists(topicId, activeCatalog.topics);
  const interests = allInterests.filter((id) => id !== topicId);
  const topicCandidates = activeCatalog.candidates.filter((sense) =>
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
  if (
    input.recentRecallPercent !== undefined &&
    input.recentRecallPercent <= 50
  ) {
    difficulty.challengeCount = 0;
  }
  const candidates = topicCandidates.map((sense) => {
    const scores: Record<string, number> = sense.scores;
    const topicScore = Object.hasOwn(scores, topicId) ? scores[topicId] : 0;
    const interestScores = interests.flatMap((id) =>
      Object.hasOwn(scores, id) ? [scores[id]] : [],
    );
    const score = interestScores.length
      ? 0.6 * topicScore + 0.4 * Math.max(...interestScores)
      : topicScore;
    return { ...sense, difficulty: difficulties.get(sense.cefr)!, score };
  });
  candidates.sort(
    (a, b) =>
      b.difficulty - a.difficulty ||
      (semanticScores.get(b.meaningId) ?? 0) -
        (semanticScores.get(a.meaningId) ?? 0) ||
      b.score - a.score ||
      a.meaningId.localeCompare(b.meaningId),
  );

  const ordered = orderTopicSuggestions(
    candidates,
    difficulty,
    new Set([
      ...(state?.meanings.keys() ?? []),
      ...input.excludeMeaningIds,
      ...input.seenMeaningIds,
    ]),
    progress?.newMeaningCount ?? 0,
    maxItems,
  );
  const items = await topicItems(
    ordered,
    readWords,
    maxItems,
    activeCatalog.releaseId,
    new Set(
      input.recentQueries.map((query) =>
        query.normalize("NFKC").trim().toLowerCase(),
      ),
    ),
    activeCatalog.releaseId.startsWith("kala-local-"),
  );
  if (collect) {
    const byId = new Map(
      topicCandidates.map((candidate) => [candidate.meaningId, candidate]),
    );
    const previous = input.previouslyShownMeaningIds.flatMap((id) => {
      const candidate = byId.get(id);
      return candidate ? [{ candidate, isChallenge: false }] : [];
    });
    await collect(
      activeCatalog.releaseId,
      items,
      previous.length
        ? await topicItems(
            previous,
            readWords,
            maxItems,
            activeCatalog.releaseId,
          )
        : [],
    );
  }

  return {
    topicId,
    cefrLevel,
    effectiveCefrLevel: difficulty.cefrLevel,
    releaseId: activeCatalog.releaseId,
    items,
  };
}

export function scoreTopicOverlap(
  candidates: TopicCandidate[],
  semanticScores: ReadonlyMap<string, number>,
  groups: readonly { topicId: string; support: number }[],
  rankedTopicId: string,
  activeTopicId?: string,
) {
  const support = new Map(
    groups.map((group) => [group.topicId, group.support]),
  );
  const strongest = Math.max(0, ...support.values()) || 1;
  const scores = new Map<string, number>();
  for (const candidate of candidates) {
    const similarity = semanticScores.get(candidate.meaningId);
    if (similarity === undefined) continue;
    const topicIds = new Set(candidate.topicIds);
    const overlap = [...topicIds].reduce(
      (sum, id) =>
        sum + (id === rankedTopicId ? 0 : (support.get(id) ?? 0) / strongest),
      0,
    );
    const current = activeTopicId && topicIds.has(activeTopicId) ? 0.05 : 0;
    scores.set(
      candidate.meaningId,
      similarity + 0.04 * Math.min(2, overlap) + current,
    );
  }
  return scores;
}

type TopicSuggestion = Awaited<ReturnType<typeof getTopicRecommendations>>;

export function balanceTopicSuggestions(groups: TopicSuggestion[]) {
  const limit = 10;
  if (!groups.length) return undefined;
  const lanes = groups
    .filter(({ items }) => items.length)
    .slice(0, 3)
    .map((group) => ({
      group,
      regular: group.items.filter(({ isChallenge }) => !isChallenge),
      challenges: group.items.filter(({ isChallenge }) => isChallenge),
      count: 0,
    }));
  if (!lanes.length) return undefined;
  const seen = new Set<string>();
  type Card = TopicSuggestion["items"][number] & { topicId: string };
  const regular: Card[] = [];
  const challenges: Card[] = [];

  function take(
    lane: (typeof lanes)[number],
    pool: "regular" | "challenges",
    into: Card[],
  ) {
    const eligible = lane[pool].find(({ wordId }) => !seen.has(wordId));
    if (!eligible) return false;
    seen.add(eligible.wordId);
    lane.count++;
    into.push({ ...eligible, topicId: lane.group.topicId });
    return true;
  }

  for (const lane of lanes) {
    if (challenges.length >= 2) break;
    take(lane, "challenges", challenges);
  }
  if (lanes.length === 1 && challenges.length === 1)
    take(lanes[0], "challenges", challenges);
  while (regular.length + challenges.length < limit) {
    const fewestFirst = [...lanes].sort((a, b) => a.count - b.count);
    if (!fewestFirst.some((lane) => take(lane, "regular", regular))) break;
  }
  const items = [...regular, ...challenges];
  const usedTopics = [...new Set(items.map(({ topicId }) => topicId))];
  const primary =
    lanes.find(({ group }) => group.topicId === usedTopics[0])?.group ??
    lanes[0].group;
  return { ...primary, topicId: primary.topicId, items };
}

function offlineTopicCandidates(topicId: string, releaseId: string) {
  const support = [
    previewTopicCatalog,
    offlineFoodCatalog,
    bundledTopicCatalog,
  ].find((source) => source?.releaseId === releaseId);
  if (support)
    return support.candidates.filter((candidate) =>
      candidate.topicIds.includes(topicId),
    );
  return fail("RELEASE_UNAVAILABLE");
}

export async function getOfflineTopicWords(
  topicId: string,
  cefrLevel: (typeof vocabularyLevels)[number],
  readWords: ReadTopicWords,
  includeHarder = false,
  published?: TopicCatalog,
) {
  if (published) {
    assertTopicExists(topicId, published.topics);
    return buildOfflineTopicPack(
      topicId,
      cefrLevel,
      published.releaseId,
      readWords,
      includeHarder,
      published.candidates,
    );
  }

  assertTopicExists(topicId);
  const sources = [
    previewTopicCatalog,
    offlineFoodCatalog,
    bundledTopicCatalog,
  ];
  for (const source of sources) {
    if (!source?.candidates.some(({ topicIds }) => topicIds.includes(topicId)))
      continue;
    try {
      const pack = await buildOfflineTopicPack(
        topicId,
        cefrLevel,
        source.releaseId,
        readWords,
        includeHarder,
        offlineTopicCandidates(topicId, source.releaseId),
      );
      if (source === previewTopicCatalog || source === bundledTopicCatalog)
        return pack;

      // The extended demo release contains only part of the level range.
      const coveredLevels = new Set(pack.items.map(({ cefr }) => cefr));
      try {
        const reference = await buildOfflineTopicPack(
          topicId,
          cefrLevel,
          bundledTopicCatalog.releaseId,
          readWords,
          includeHarder,
          offlineTopicCandidates(topicId, bundledTopicCatalog.releaseId),
        );
        pack.items.push(
          ...reference.items.filter(({ cefr }) => !coveredLevels.has(cefr)),
        );
      } catch (error) {
        if (!unavailableRelease(error) || !pack.items.length) throw error;
      }
      return pack;
    } catch (error) {
      if (!unavailableRelease(error) || source === bundledTopicCatalog)
        throw error;
    }
  }
  return fail("RELEASE_UNAVAILABLE");
}

async function buildOfflineTopicPack(
  topicId: string,
  cefrLevel: (typeof vocabularyLevels)[number],
  releaseId: string,
  readWords: ReadTopicWords,
  includeHarder: boolean,
  topicCandidates: TopicCandidate[],
) {
  const candidates = topicCandidates.filter(
    ({ cefr }) =>
      includeHarder || difficulties.get(cefr)! <= difficulties.get(cefrLevel)!,
  );
  const items = await topicItems(
    candidates.map((candidate) => ({ candidate, isChallenge: false })),
    readWords,
    candidates.length,
    releaseId,
  );
  const scores = new Map(
    candidates.map(({ meaningId, scores }) => [meaningId, scores]),
  );
  return {
    topicId,
    level: cefrLevel,
    releaseId,
    items: items.map((item) => ({
      ...item,
      releaseId,
      scores: scores.get(item.meaningId)!,
    })),
  };
}

export async function offlineTopicItems(
  topicId: string,
  releaseId: string,
  meaningIds: string[],
  readWords: ReadTopicWords,
  candidates = offlineTopicCandidates(topicId, releaseId),
) {
  const byId = new Map(
    candidates
      .filter(({ topicIds }) => topicIds.includes(topicId))
      .map((candidate) => [candidate.meaningId, candidate]),
  );
  const ordered = [...new Set(meaningIds)].map((meaningId) => {
    const candidate = byId.get(meaningId) ?? fail("VALIDATION_FAILED");
    return { candidate, isChallenge: false };
  });
  const items = await topicItems(ordered, readWords, ordered.length, releaseId);
  if (items.length !== ordered.length) fail("RELEASE_UNAVAILABLE");
  return items;
}

async function topicItems(
  ordered: { candidate: TopicCandidate; isChallenge: boolean }[],
  readWords: ReadTopicWords,
  limit: number,
  releaseId = catalog.releaseId,
  visitedSpellings: ReadonlySet<string> = new Set(),
  uniqueWords = false,
) {
  const words = await readWords(releaseId, [
    ...new Set(ordered.map(({ candidate }) => candidate.wordId)),
  ]);
  const items = [];
  const usedWords = new Set<string>();
  for (const { candidate, isChallenge } of ordered) {
    if (uniqueWords && usedWords.has(candidate.wordId)) continue;
    const word = words.get(candidate.wordId);
    const meaning = word?.meanings?.find(
      (value: Data) => value.id === candidate.meaningId,
    );
    if (
      !word ||
      !meaning ||
      visitedSpellings.has(
        String(word.spelling).normalize("NFKC").trim().toLowerCase(),
      )
    )
      continue;

    usedWords.add(candidate.wordId);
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
    if (items.length === limit) break;
  }
  return items;
}
