import type { Source } from "./values.js";
import {
  makeSurvivalQuestion,
  survivalLabel,
  survivalChallenge,
  supportsChallenge,
  type SurvivalChallenge,
  type SurvivalMode,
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
  challengeMode?: SurvivalMode;
  stage?: number;
  seenBefore?: string[];
  reviewOf?: string[];
  pendingReview?: SurvivalMistake[];
}

const challengeOrder: (SurvivalChallenge | null)[] = [
  null,
  null,
  "BLANK",
  "SPELLING",
  "LISTEN",
  "SYNONYM",
];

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
    session.challengeMode && past.length === 1
      ? "WORD"
      : currentWave === 1 || (currentWave === 3 && session.correct % 2 === 0)
        ? "MEANING"
        : "WORD";
  const repeated = [...past]
    .reverse()
    .find((attempt) => attempt.wordId === target);
  const lastDirection =
    repeated?.direction ??
    pending.find((item) => item.wordId === target)?.direction;
  const direction = lastDirection ? opposite(lastDirection) : baseDirection;
  const question = makeSurvivalQuestion(
    `q${session.attempts.length + 1}`,
    wordFor(session, target),
    direction,
    session.bank,
    session.id,
  );
  const kind = challengeOrder[past.length % challengeOrder.length];
  if (!session.challengeMode || !kind || review || lastDirection)
    return question;
  if (kind === "LISTEN" && session.challengeMode !== "MIXED_WITH_AUDIO")
    return question;
  if (fresh === target) {
    const eligible = new Set(session.eligible);
    for (const word of session.bank) {
      if (
        seen.has(word.id) ||
        !eligible.has(word.id) ||
        !supportsChallenge(word, kind)
      )
        continue;
      const candidate =
        word.id === target
          ? question
          : makeSurvivalQuestion(
              question.id,
              word,
              direction,
              session.bank,
              session.id,
            );
      const challenge = survivalChallenge(candidate, word, kind, session.bank);
      if (challenge) return challenge;
    }
  }
  return (
    survivalChallenge(question, wordFor(session, target), kind, session.bank) ??
    question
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
    ...(previous.challengeMode
      ? { challengeMode: previous.challengeMode }
      : {}),
    ...(reviewOf ? { reviewOf } : {}),
  });
}

export function answerSurvivalQuestion(
  session: SurvivalSession,
  questionId: string,
  choice: number | string,
) {
  const question = session.question;
  if (session.status !== "ACTIVE" || !question || question.id !== questionId)
    fail("CONFLICT");
  const solution = wordFor(session, question.solution ?? question.wordId);
  const choiceIndex = question.options.indexOf(solution.id);
  if (question.challenge === "SPELLING") {
    if (
      typeof choice !== "string" ||
      [...choice.toLowerCase()].sort().join("") !==
        [...(question.letters ?? [])].sort().join("")
    )
      fail("VALIDATION_FAILED");
  } else if (typeof choice !== "number" || !question.options[choice]) {
    fail("VALIDATION_FAILED");
  }
  const correct =
    typeof choice === "number"
      ? choiceIndex === choice
      : choice.toLowerCase() === solution.spelling.toLowerCase();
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
  const direction = question.challenge ? "WORD" : question.direction;
  const bossCombo = Math.min(score - 8, streak);
  const bossBonus =
    session.challengeMode && !reviewing && correct && bossCombo === 3 ? 75 : 0;
  const pending = [...pendingReview(session)];
  const answered = pending.find((item) => item.wordId === question.wordId);
  if (correct && reviewing && answered) {
    pending.splice(pending.indexOf(answered), 1);
  } else if (!correct) {
    if (answered) pending.splice(pending.indexOf(answered), 1);
    pending.push({ wordId: question.wordId, direction });
  }
  const next: SurvivalSession = {
    ...session,
    version: session.version + 1,
    health,
    correct: score,
    streak,
    bestStreak: Math.max(session.bestStreak, streak),
    xp:
      session.xp +
      (correct ? 100 + (streak % 3 === 0 ? 50 : 0) : 0) +
      bossBonus,
    pendingReview: pending,
    attempts: [
      ...session.attempts,
      { wordId: question.wordId, direction, correct },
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
      correctIndex: question.challenge === "SPELLING" ? -1 : choiceIndex,
      healed,
      ...(bossBonus ? { bossBonus } : {}),
      answer: survivalLabel(
        solution,
        question.challenge ? "WORD" : question.direction,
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
    bossCombo:
      session.challengeMode && !session.reviewOf
        ? Math.max(0, Math.min(session.correct - 8, session.streak))
        : null,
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
        ...(question.challenge ? { challenge: question.challenge } : {}),
        ...(question.letters ? { letters: question.letters } : {}),
        ...(question.challenge === "LISTEN"
          ? { audioText: target.spelling }
          : {}),
        ...(question.challenge === "BLANK" ? { clue: target.meaning } : {}),
        prompt:
          question.challenge === "BLANK"
            ? target.blank
            : question.challenge === "SYNONYM"
              ? target.spelling
              : question.challenge === "LISTEN"
                ? ""
                : question.challenge === "SPELLING"
                  ? target.meaning
                  : survivalLabel(
                      target,
                      question.direction === "MEANING" ? "WORD" : "MEANING",
                    ),
        options:
          question.challenge === "SPELLING"
            ? []
            : question.options.map((id) =>
                survivalLabel(
                  wordFor(session, id),
                  question.challenge ? "WORD" : question.direction,
                ),
              ),
      },
  };
}
