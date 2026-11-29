import { vocabularyLevels as levels } from "../contracts/learning/topic-recommendations.js";
export type CefrLevel = (typeof levels)[number];

export interface ReviewEvidence {
  meaningId: string;
  cefr: CefrLevel;
  day: string;
  remembered: boolean;
}

export interface TopicProgress {
  newMeaningCount: number;
  activityCount: number;
  lastActivityDay: string;
  reviews: ReviewEvidence[];
}

export interface MeaningProgress {
  learnedAt: string;
  lastReviewDay?: string;
}

export function emptyTopicProgress(): TopicProgress {
  return {
    newMeaningCount: 0,
    activityCount: 0,
    lastActivityDay: "",
    reviews: [],
  };
}

function mastered(reviews: ReviewEvidence[]): boolean {
  const remembered = reviews.filter((review) => review.remembered);
  const meanings = new Set(remembered.map((review) => review.meaningId));
  const days = new Set(remembered.map((review) => review.day));
  return (
    meanings.size >= 3 &&
    days.size >= 2 &&
    remembered.length / reviews.length >= 0.8
  );
}

export function selectTopicDifficulty(
  initial: CefrLevel,
  reviews: ReviewEvidence[],
) {
  const evidence = levels.map((level) =>
    reviews.filter((review) => review.cefr === level),
  );
  let index = levels.indexOf(initial);
  while (
    index + 1 < levels.length &&
    mastered(evidence[index]) &&
    mastered(evidence[index + 1])
  )
    index++;

  if (index + 1 === levels.length || !mastered(evidence[index])) {
    return {
      cefrLevel: levels[index],
      challengeCount: 0,
      challengeLevel: undefined,
    };
  }

  const nextReviews = evidence[index + 1];
  const missed = nextReviews.filter((review) => !review.remembered).length;
  return {
    cefrLevel: levels[index],
    challengeCount: missed > 0 && missed * 2 >= nextReviews.length ? 1 : 2,
    challengeLevel: levels[index + 1],
  };
}

export function applyTopicAttempt(input: {
  progress: MeaningProgress | undefined;
  kind: "LEARNED" | "REVIEWED";
  occurredAt: Date;
  day: string;
}): MeaningProgress | undefined {
  const { progress, kind, occurredAt, day } = input;
  if (kind === "LEARNED")
    return progress ? undefined : { learnedAt: occurredAt.toISOString() };
  if (!progress || (progress.lastReviewDay && progress.lastReviewDay >= day))
    return undefined;
  if (occurredAt.getTime() - Date.parse(progress.learnedAt) < 86_400_000)
    return undefined;
  return { ...progress, lastReviewDay: day };
}

export function refreshTopic(
  progress: TopicProgress,
  activity: {
    origin: boolean;
    newMeaning: boolean;
    day: string;
    review?: ReviewEvidence;
  },
): TopicProgress {
  return {
    newMeaningCount: progress.newMeaningCount + Number(activity.newMeaning),
    activityCount: progress.activityCount + Number(activity.origin),
    lastActivityDay:
      activity.origin && activity.day > progress.lastActivityDay
        ? activity.day
        : progress.lastActivityDay,
    reviews: activity.review
      ? [...progress.reviews, activity.review]
          .sort((a, b) => a.day.localeCompare(b.day))
          .slice(-30)
      : progress.reviews,
  };
}

export function orderTopicSuggestions<
  T extends { meaningId: string; cefr: string },
>(
  ranked: T[],
  difficulty: ReturnType<typeof selectTopicDifficulty>,
  learned: ReadonlySet<string>,
  newMeaningCount: number,
  limit: number,
): { candidate: T; isChallenge: boolean }[] {
  const common = ranked.filter(
    (candidate) =>
      levels.indexOf(candidate.cefr as CefrLevel) <=
      levels.indexOf(difficulty.cefrLevel),
  );
  const remaining = common.filter(
    (candidate) => !learned.has(candidate.meaningId),
  );
  const overflow = common
    .slice(limit)
    .filter((candidate) => !learned.has(candidate.meaningId));
  const fresh =
    newMeaningCount && overflow.length
      ? overflow[(newMeaningCount - 1) % overflow.length]
      : undefined;
  const challenges = ranked
    .filter(
      (candidate) =>
        candidate.cefr === difficulty.challengeLevel &&
        !learned.has(candidate.meaningId),
    )
    .slice(0, difficulty.challengeCount);
  const regular = remaining.filter((candidate) => candidate !== fresh);
  const primaryCount = Math.max(
    0,
    limit - challenges.length - Number(Boolean(fresh)),
  );
  const commonEntry = (candidate: T) => ({ candidate, isChallenge: false });
  return [
    ...regular.slice(0, primaryCount).map(commonEntry),
    ...(fresh ? [commonEntry(fresh)] : []),
    ...challenges.map((candidate) => ({ candidate, isChallenge: true })),
    ...regular.slice(primaryCount).map(commonEntry),
  ];
}
