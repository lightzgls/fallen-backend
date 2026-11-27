import type { Source } from "./values.js";
import {
  makeSurvivalQuestion,
  survivalLabel,
  type SurvivalDirection,
  type SurvivalQuestion,
  type SurvivalWord,
} from "./survival-questions.js";
import { requireRecord } from "./study-consistency.js";
import { fail } from "../shared/errors.js";

export const correctPerWave = 4;
export const correctToWin = 12;
export const survivalHearts = 3;

type SurvivalStatus = "ACTIVE" | "WON" | "LOST" | "STOPPED" | "REVIEWED";
interface SurvivalAttempt {
  wordId: string;
  correct: boolean;
  direction?: SurvivalDirection;
}
interface SurvivalMistake {
  wordId: string;
  direction: SurvivalDirection;
}

interface SurvivalProgress {
  stage?: number;
  seenBefore?: string[];
  reviewOf?: string[];
  pendingReview?: SurvivalMistake[];
}

export interface SurvivalSession extends SurvivalProgress {
  id: string;
  version: number;
  source: Source;
  bank: SurvivalWord[];
  eligible: string[];
  attempts: SurvivalAttempt[];
  question: SurvivalQuestion | null;
  status: SurvivalStatus;
  health: number;
  correct: number;
  streak: number;
  bestStreak: number;
  xp: number;
  activityDay?: string;
}

function wave(correct: number) {
  return Math.min(3, Math.floor(correct / correctPerWave) + 1);
}

function wordFor(session: SurvivalSession, id: string) {
  return requireRecord(
    session.bank.find((word) => word.id === id),
    "INVALID_DATA",
  );
}

function seenWords(session: SurvivalSession) {
  return new Set([
    ...(session.seenBefore ?? []),
    ...session.attempts.map((attempt) => attempt.wordId),
  ]);
}

function pendingReview(session: SurvivalSession): SurvivalMistake[] {
  if (session.pendingReview) return session.pendingReview;
  const pending = new Map<string, SurvivalMistake>();
  for (const wordId of session.reviewOf ?? [])
    pending.set(wordId, { wordId, direction: "MEANING" });
  for (const attempt of session.attempts) {
    if (!attempt.correct) {
      pending.set(attempt.wordId, {
        wordId: attempt.wordId,
        direction: attempt.direction ?? "MEANING",
      });
    } else if (session.reviewOf) {
      pending.delete(attempt.wordId);
    }
  }
  return [...pending.values()];
}

function opposite(direction: SurvivalDirection): SurvivalDirection {
  return direction === "MEANING" ? "WORD" : "MEANING";
}

function nextQuestion(session: SurvivalSession): SurvivalQuestion {
  const past = session.attempts;
  const seen = seenWords(session);
  const recent = new Set(past.slice(-3).map((attempt) => attempt.wordId));
  const completed = new Set(past.map((attempt) => attempt.wordId));
  const pending = pendingReview(session);
  const fresh = session.eligible.find((id) => !seen.has(id));
  const review = session.reviewOf?.find((id) => !completed.has(id));
  const needsReview = past.find(
    (attempt) =>
      !attempt.correct &&
      !recent.has(attempt.wordId) &&
      !past.some(
        (other) => other.wordId === attempt.wordId && other !== attempt,
      ),
  );
  const earlierMistake = pending.find((item) => !completed.has(item.wordId));
  const target =
    review ??
    (past.length % 4 === 0 ? needsReview?.wordId : undefined) ??
    fresh ??
    needsReview?.wordId ??
    earlierMistake?.wordId ??
    session.eligible.find((id) => !recent.has(id) && !completed.has(id)) ??
    session.eligible.find((id) => !recent.has(id)) ??
    session.eligible[0];
  const currentWave = wave(session.correct);
  const baseDirection: SurvivalDirection =
    currentWave === 1 || (currentWave === 3 && session.correct % 2 === 0)
      ? "MEANING"
      : "WORD";
  const repeated = [...past]
    .reverse()
    .find((attempt) => attempt.wordId === target);
  const lastDirection =
    repeated?.direction ??
    pending.find((item) => item.wordId === target)?.direction;
  const direction = lastDirection ? opposite(lastDirection) : baseDirection;
  return makeSurvivalQuestion(
    `q${session.attempts.length + 1}`,
    wordFor(session, target),
    direction,
    session.bank,
    session.id,
  );
}

export function newSurvival(
  id: string,
  source: Source,
  bank: SurvivalWord[],
  eligible: string[],
  progress?: SurvivalProgress,
): SurvivalSession {
  if (eligible.length < correctToWin) fail("INSUFFICIENT_GAME_SOURCE");
  const session: SurvivalSession = {
    id,
    source,
    bank,
    eligible,
    version: 1,
    status: "ACTIVE",
    health: survivalHearts,
    attempts: [],
    question: null,
    correct: 0,
    streak: 0,
    bestStreak: 0,
    xp: 0,
    ...progress,
  };
  return { ...session, question: nextQuestion(session) };
}

export function followSurvival(
  id: string,
  previous: SurvivalSession,
  review: boolean,
) {
  if (previous.status === "ACTIVE") fail("CONFLICT");
  const seenBefore = [...seenWords(previous)];
  const pending = pendingReview(previous);
  const reviewOf = review
    ? pending.slice(0, correctToWin).map((item) => item.wordId)
    : undefined;
  if (
    review
      ? !reviewOf?.length
      : !previous.eligible.some((word) => !seenBefore.includes(word))
  )
    fail("SOURCE_EXHAUSTED");
  return newSurvival(id, previous.source, previous.bank, previous.eligible, {
    stage: (previous.stage ?? 1) + Number(!review),
    seenBefore,
    pendingReview: pending,
    ...(reviewOf ? { reviewOf } : {}),
  });
}

export function answerSurvivalQuestion(
  session: SurvivalSession,
  questionId: string,
  choice: number,
) {
  const question = session.question;
  if (session.status !== "ACTIVE" || !question || question.id !== questionId)
    fail("CONFLICT");
  if (!question.options[choice]) fail("VALIDATION_FAILED");
  const correctIndex = question.options.indexOf(question.wordId);
  const correct = correctIndex === choice;
  const score = session.correct + Number(correct);
  const reviewing = session.reviewOf != null;
  const healed =
    !reviewing &&
    score === 8 &&
    session.correct === 7 &&
    session.health < survivalHearts;
  const health = reviewing
    ? session.health
    : session.health - Number(!correct) + Number(healed);
  const streak = correct ? session.streak + 1 : 0;
  const pending = [...pendingReview(session)];
  const answered = pending.find((item) => item.wordId === question.wordId);
  if (correct && reviewing && answered) {
    pending.splice(pending.indexOf(answered), 1);
  } else if (!correct) {
    if (answered) pending.splice(pending.indexOf(answered), 1);
    pending.push({ wordId: question.wordId, direction: question.direction });
  }
  const next: SurvivalSession = {
    ...session,
    version: session.version + 1,
    health,
    correct: score,
    streak,
    bestStreak: Math.max(session.bestStreak, streak),
    xp: session.xp + (correct ? 100 + (streak % 3 === 0 ? 50 : 0) : 0),
    pendingReview: pending,
    attempts: [
      ...session.attempts,
      { wordId: question.wordId, direction: question.direction, correct },
    ],
    status: reviewing
      ? session.attempts.length + 1 === session.reviewOf?.length
        ? "REVIEWED"
        : "ACTIVE"
      : health === 0
        ? "LOST"
        : score === correctToWin
          ? "WON"
          : "ACTIVE",
    question: null,
  };
  if (next.status === "ACTIVE") next.question = nextQuestion(next);
  return {
    session: next,
    feedback: {
      correct,
      correctIndex,
      healed,
      answer: survivalLabel(
        wordFor(session, question.wordId),
        question.direction,
      ),
    },
  };
}

export function survivalView(session: SurvivalSession) {
  const question = session.question;
  const target = question && wordFor(session, question.wordId);
  const missed =
    session.status === "ACTIVE"
      ? []
      : pendingReview(session).map(({ wordId }) => {
          const { spelling, meaning } = wordFor(session, wordId);
          return { id: wordId, spelling, meaning };
        });
  const round = wave(session.correct);
  const seen = seenWords(session);
  return {
    id: session.id,
    version: session.version,
    status: session.status,
    health: session.health,
    round,
    stage: session.stage ?? 1,
    activityDay: session.activityDay ?? null,
    xp: session.xp,
    streak: session.streak,
    correct: session.correct,
    bestStreak: session.bestStreak,
    incorrect: session.attempts.length - session.correct,
    practiced: new Set(session.attempts.map((attempt) => attempt.wordId)).size,
    seenCount: seen.size,
    sourceSize: session.eligible.length,
    remainingWords: session.eligible.filter((id) => !seen.has(id)).length,
    reviewSize: session.reviewOf?.length ?? 0,
    enemyHealth: (round * correctPerWave - session.correct) * 20,
    missed,
    question: question &&
      target && {
        id: question.id,
        direction: question.direction,
        prompt: survivalLabel(
          target,
          question.direction === "MEANING" ? "WORD" : "MEANING",
        ),
        options: question.options.map((id) =>
          survivalLabel(wordFor(session, id), question.direction),
        ),
      },
  };
}
