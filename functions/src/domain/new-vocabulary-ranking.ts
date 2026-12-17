import { vocabularyLevels } from "../contracts/learning/topic-recommendations.js";
import type { CefrLevel, ReviewEvidence } from "./topic-adaptation.js";
import { selectTopicDifficulty } from "./topic-adaptation.js";
import { addDays } from "../shared/clock.js";

type Candidate = { meaningId: string; spelling: string; cefr: CefrLevel };
const lookupKey = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();

export function rankNewVocabulary<T extends Candidate>(
  candidates: T[],
  collected: ReadonlySet<string>,
  queries: string[],
  cefr: CefrLevel,
  reviews: ReviewEvidence[],
  today: string,
  limit: number,
) {
  // Same selection rules as Android's selectTopicFlashcards. Candidates have
  // already been filtered for eligibility and ordered by topic relevance.
  const difficulty = selectTopicDifficulty(
    cefr,
    reviews.filter(({ day }) => day >= addDays(today, -21) && day <= today),
  );
  const distinctReviews = new Map<string, ReviewEvidence>();
  const since = addDays(today, -7);
  const recent = reviews
    .filter(
      ({ day, cefr }) =>
        cefr === difficulty.cefrLevel && day >= since && day <= today,
    )
    .sort((a, b) => b.day.localeCompare(a.day));
  for (const review of recent) {
    if (!distinctReviews.has(review.meaningId))
      distinctReviews.set(review.meaningId, review);
    if (distinctReviews.size === 6) break;
  }
  const evidence = [...distinctReviews.values()];
  const needsPractice =
    evidence.length >= 3 &&
    new Set(evidence.map(({ day }) => day)).size >= 2 &&
    evidence.filter(({ remembered }) => !remembered).length * 2 >=
      evidence.length;

  const level = vocabularyLevels.indexOf(difficulty.cefrLevel);
  const easier = Math.max(0, level - 1);
  const queryScores = new Map<string, number>();
  queries.slice(0, 12).forEach((query, index) => {
    const key = lookupKey(query);
    queryScores.set(
      key,
      Math.min(24, (queryScores.get(key) ?? 0) + 12 - index),
    );
  });

  const regular = candidates
    .map((candidate) => ({
      candidate,
      key: lookupKey(candidate.spelling),
      level: vocabularyLevels.indexOf(candidate.cefr),
      collected: Number(collected.has(candidate.meaningId)),
    }))
    .filter((item) => item.level <= level);
  const counts = new Map<string, number>();
  for (const { key } of regular) counts.set(key, (counts.get(key) ?? 0) + 1);
  const lookupScore = (key: string) =>
    counts.get(key) === 1 ? (queryScores.get(key) ?? 0) : 0;
  regular.sort(
    (a, b) =>
      (needsPractice
        ? Math.abs(a.level - easier) - Math.abs(b.level - easier)
        : 0) ||
      lookupScore(b.key) - lookupScore(a.key) ||
      a.collected - b.collected ||
      b.level - a.level,
  );

  const challenges = needsPractice
    ? []
    : uniqueHeadwords(
        candidates
          .filter(
            ({ cefr, spelling }) =>
              cefr === difficulty.challengeLevel &&
              !counts.has(lookupKey(spelling)),
          )
          .sort(
            (a, b) =>
              Number(collected.has(a.meaningId)) -
              Number(collected.has(b.meaningId)),
          ),
      ).slice(0, Math.min(limit, difficulty.challengeCount));
  return [
    ...uniqueHeadwords(regular.map(({ candidate }) => candidate)).slice(
      0,
      limit - challenges.length,
    ),
    ...challenges,
  ];
}

function uniqueHeadwords<T extends Candidate>(candidates: T[]) {
  const used = new Set<string>();
  return candidates.filter(({ spelling }) => {
    const key = lookupKey(spelling);
    if (used.has(key)) return false;
    used.add(key);
    return true;
  });
}
