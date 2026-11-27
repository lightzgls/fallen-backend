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

type SurvivalStatus = "ACTIVE" | "WON" | "LOST" | "STOPPED";
interface SurvivalAttempt {
  wordId: string;
  correct: boolean;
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

function nextQuestion(session: SurvivalSession): SurvivalQuestion {
  const seen = new Set(session.attempts.map((attempt) => attempt.wordId));
  const target =
    session.eligible.find((id) => !seen.has(id)) ??
    session.eligible[session.attempts.length % session.eligible.length];
  const currentWave = wave(session.correct);
  const direction: SurvivalDirection =
    currentWave === 1 || (currentWave === 3 && session.correct % 2 === 0)
      ? "MEANING"
      : "WORD";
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
  };
  return { ...session, question: nextQuestion(session) };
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
  const healed =
    score === 8 && session.correct === 7 && session.health < survivalHearts;
  const health = session.health - Number(!correct) + Number(healed);
  const streak = correct ? session.streak + 1 : 0;
  const next: SurvivalSession = {
    ...session,
    version: session.version + 1,
    health,
    correct: score,
    streak,
    bestStreak: Math.max(session.bestStreak, streak),
    xp: session.xp + (correct ? 100 + (streak % 3 === 0 ? 50 : 0) : 0),
    attempts: [...session.attempts, { wordId: question.wordId, correct }],
    status: health === 0 ? "LOST" : score === correctToWin ? "WON" : "ACTIVE",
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
  const first = new Map<string, boolean>();
  for (const attempt of session.attempts)
    if (!first.has(attempt.wordId)) first.set(attempt.wordId, attempt.correct);
  const missed = [...first]
    .filter(([, correct]) => !correct)
    .map(([id]) => {
      const { spelling, meaning } = wordFor(session, id);
      return { id, spelling, meaning };
    });
  const round = wave(session.correct);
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
    practiced: first.size,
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
