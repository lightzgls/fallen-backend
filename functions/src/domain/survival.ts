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

export interface SurvivalSession {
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
  seenBefore?: string[];
  reviewOf?: string[];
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

function firstAnswers(session: SurvivalSession) {
  const first = new Map<string, boolean>();
  for (const attempt of session.attempts)
    if (!first.has(attempt.wordId)) first.set(attempt.wordId, attempt.correct);
  return first;
}

function missedWords(session: SurvivalSession) {
  return [...firstAnswers(session)]
    .filter(([, correct]) => !correct)
    .map(([id]) => id);
}

function opposite(direction: SurvivalDirection): SurvivalDirection {
  return direction === "MEANING" ? "WORD" : "MEANING";
}

function nextQuestion(session: SurvivalSession): SurvivalQuestion {
  const past = session.attempts;
  const seen = seenWords(session);
  const recent = new Set(past.slice(-3).map((attempt) => attempt.wordId));
  const completed = new Set(past.map((attempt) => attempt.wordId));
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
  const target =
    review ??
    (past.length % 4 === 0 ? needsReview?.wordId : undefined) ??
    fresh ??
    needsReview?.wordId ??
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
  const direction = review
    ? past.length % 2 === 0
      ? "WORD"
      : "MEANING"
    : repeated?.direction
      ? opposite(repeated.direction)
      : baseDirection;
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
  history?: { seenBefore: string[]; reviewOf?: string[] },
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
    ...history,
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
  const reviewOf = review ? missedWords(previous) : undefined;
  if (
    review
      ? !reviewOf?.length
      : !previous.eligible.some((word) => !seenBefore.includes(word))
  )
    fail("SOURCE_EXHAUSTED");
  return newSurvival(id, previous.source, previous.bank, previous.eligible, {
    seenBefore,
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
  const next: SurvivalSession = {
    ...session,
    version: session.version + 1,
    health,
    correct: score,
    streak,
    bestStreak: Math.max(session.bestStreak, streak),
    xp: session.xp + (correct ? 100 + (streak % 3 === 0 ? 50 : 0) : 0),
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
  const missed = missedWords(session).map((id) => {
    const { spelling, meaning } = wordFor(session, id);
    return { id, spelling, meaning };
  });
  const round = wave(session.correct);
  const seen = seenWords(session);
  return {
    id: session.id,
    version: session.version,
    status: session.status,
    health: session.health,
    round,
    xp: session.xp,
    streak: session.streak,
    correct: session.correct,
    bestStreak: session.bestStreak,
    incorrect: session.attempts.length - session.correct,
    practiced: firstAnswers(session).size,
    remainingWords: session.eligible.filter((id) => !seen.has(id)).length,
    reviewSize: session.reviewOf?.length ?? 0,
    enemyHealth: (round * correctPerWave - session.correct) * 20,
    missed: session.status === "ACTIVE" ? [] : missed,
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
