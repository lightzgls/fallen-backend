import type { Source } from "./values.js";
import {
  makeSurvivalQuestion,
  safeWordHint,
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
import {
  bossPhase,
  canUseCombatCommand,
  combatBalance,
  commandCost,
  currentCombatRules,
  damagePerUnit,
  guardCost,
  maxSurvivalEnergy,
  minimumSurvivalWords,
  monsterMove,
  questionBudget,
  resolveCombat,
  skillCost,
  survivalCommands,
  survivalEncounter,
  survivalHearts,
  validateCombatCommand,
  type SurvivalCombat,
  type SurvivalCommand,
} from "./survival-combat.js";

export const survivalSkills = ["BASIC", "FIRE", "GUARD", "MEND"] as const;
export type SurvivalSkill = (typeof survivalSkills)[number];
const bossChainTarget = 3;
const bossChainXp = 75;
const bossChainLeaves = 1;

type SurvivalStatus = "ACTIVE" | "WON" | "LOST" | "STOPPED" | "REVIEWED";
interface SurvivalAttempt {
  wordId: string;
  correct: boolean;
  direction?: SurvivalDirection;
  questionType?: SurvivalDirection | SurvivalChallenge;
  solutionId?: string;
  responseMs?: number;
}
interface SurvivalMistake {
  wordId: string;
  direction: SurvivalDirection;
}

interface SurvivalProgress {
  challengeMode?: SurvivalMode;
  skill?: SurvivalSkill;
  stage?: number;
  seenBefore?: string[];
  reviewOf?: string[];
  pendingReview?: SurvivalMistake[];
  combat?: SurvivalCombat;
  campaign?: {
    unlocked: number;
    missedHearts: number;
    retryRound?: number;
    goalMet?: boolean;
  };
  attackUnits?: number;
  questionLimit?: number;
  relaxed?: boolean;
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
  bossStreak?: number;
  bossMastered?: boolean;
  skillUsed?: boolean;
  leafUsed?: boolean;
  earnedLeaves?: number;
  endReason?: "QUESTION_LIMIT";
}

export function journeyStages(wordCount: number) {
  return Math.max(3, Math.ceil(wordCount / minimumSurvivalWords));
}

function sideGoal(session: SurvivalSession) {
  return (session.stage ?? 1) % 2 === 0 &&
    session.skill &&
    session.skill !== "BASIC"
    ? "CAST_SKILL"
    : "KEEP_HEARTS";
}

function attackUnits(session: SurvivalSession) {
  return session.attackUnits ?? session.correct;
}

function bossStreak(session: SurvivalSession) {
  return (
    session.bossStreak ??
    Math.max(
      0,
      Math.min(
        session.correct - combatBalance(session.combat?.rulesVersion).bossStart,
        session.streak,
      ),
    )
  );
}

function wordFor(session: SurvivalSession, id: string) {
  return requireRecord(
    session.bank.find((word) => word.id === id),
    "INVALID_DATA",
  );
}

function wordResult(session: SurvivalSession, id: string) {
  const { spelling, meaning, example } = wordFor(session, id);
  return { id, spelling, meaning, ...(example ? { example } : {}) };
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
  const currentWave = survivalEncounter(
    attackUnits(session),
    session.combat?.rulesVersion,
  ).round;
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
  const variation = session.campaign ? (session.stage ?? 1) - 1 : 0;
  const kind =
    challengeOrder[(past.length + variation) % challengeOrder.length];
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
  if (eligible.length < minimumSurvivalWords) fail("INSUFFICIENT_GAME_SOURCE");
  const limit = progress?.reviewOf
    ? undefined
    : questionBudget(
        progress?.attackUnits ?? 0,
        progress?.combat?.rulesVersion,
      );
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
    ...(limit !== undefined ? { questionLimit: limit } : {}),
  };
  return { ...session, question: nextQuestion(session) };
}

export function followSurvival(
  id: string,
  previous: SurvivalSession,
  review: boolean,
  skill = previous.skill,
  replay?: "WAVE" | "STAGE",
) {
  if (previous.status === "ACTIVE") fail("CONFLICT");
  const stage = previous.stage ?? 1;
  const campaign = previous.campaign;
  const rules = previous.combat?.rulesVersion;
  const retryRound =
    campaign?.retryRound ??
    (previous.status === "LOST" || previous.status === "STOPPED"
      ? survivalEncounter(attackUnits(previous), rules).round
      : undefined);
  if (replay && (!campaign || (replay === "WAVE" && retryRound === undefined)))
    fail("VALIDATION_FAILED");
  const seenBefore = [...seenWords(previous)];
  const pending = pendingReview(previous);
  const reviewOf = review
    ? pending.slice(0, minimumSurvivalWords).map((item) => item.wordId)
    : undefined;
  if (review && !reviewOf?.length) fail("SOURCE_EXHAUSTED");
  if (!review && !replay) {
    if (
      campaign &&
      (stage + 1 > campaign.unlocked ||
        stage >= journeyStages(previous.eligible.length))
    )
      fail("CONFLICT");
    if (
      !campaign &&
      !previous.eligible.some((word) => !seenBefore.includes(word))
    )
      fail("SOURCE_EXHAUSTED");
  }
  const balance = combatBalance(rules);
  return newSurvival(id, previous.source, previous.bank, previous.eligible, {
    stage: stage + Number(!review && !replay),
    seenBefore: replay === "STAGE" ? (previous.seenBefore ?? []) : seenBefore,
    pendingReview: pending,
    ...(previous.challengeMode
      ? { challengeMode: previous.challengeMode }
      : {}),
    ...(skill ? { skill } : {}),
    ...(previous.combat
      ? {
          combat: {
            energy: 0,
            cooldown: 0,
            ...(previous.combat.rulesVersion
              ? { rulesVersion: previous.combat.rulesVersion }
              : {}),
          },
        }
      : {}),
    ...(previous.relaxed ? { relaxed: true } : {}),
    ...(reviewOf ? { reviewOf } : {}),
    ...(campaign
      ? {
          campaign: {
            unlocked: campaign.unlocked,
            missedHearts: 0,
            ...(review && retryRound !== undefined ? { retryRound } : {}),
          },
        }
      : {}),
    ...(replay === "WAVE" && retryRound !== undefined
      ? {
          attackUnits:
            retryRound === 3
              ? balance.bossStart
              : retryRound === 2
                ? balance.first
                : 0,
        }
      : {}),
  });
}

export function useSurvivalLeaf(session: SurvivalSession): SurvivalSession {
  if (
    session.status !== "ACTIVE" ||
    !session.skill ||
    session.reviewOf ||
    session.leafUsed ||
    session.health >= survivalHearts
  )
    fail("LEAF_UNAVAILABLE");
  return {
    ...session,
    version: session.version + 1,
    health: session.health + 1,
    leafUsed: true,
  };
}

function playTurn(
  session: SurvivalSession,
  correct: boolean,
  streak: number,
  action: SurvivalCommand,
) {
  const previousUnits = attackUnits(session);
  const rules = session.combat?.rulesVersion;
  const counterplay = rules === currentCombatRules;
  const { round: enemy, remaining: enemyUnits } = survivalEncounter(
    previousUnits,
    rules,
  );
  const { bossStart } = combatBalance(rules);
  const previousCombat = session.reviewOf ? undefined : session.combat;
  const move = previousCombat
    ? monsterMove(enemy, enemyUnits, session.attempts.length, previousCombat)
    : undefined;
  const intent = move?.intent;
  const passive =
    session.reviewOf || session.skillUsed ? undefined : session.skill;
  const active = action === "SKILL" ? session.skill : undefined;
  const counter = !correct && !session.reviewOf && intent !== "WARD";
  const manualGuard = counter && (action === "GUARD" || active === "GUARD");
  const preparedGuard = counter && (previousCombat?.shieldTurns ?? 0) > 0;
  const passiveGuard =
    counter && !manualGuard && !preparedGuard && passive === "GUARD";
  const guarded = manualGuard || preparedGuard || passiveGuard;
  const passiveFire =
    correct &&
    !active &&
    passive === "FIRE" &&
    streak >= 3 &&
    enemyUnits >= 2 &&
    !move?.absorbsBonus;
  const fire = correct && (active === "FIRE" || passiveFire);
  const ward = move?.absorbsBonus === true;
  const shieldBroken = counterplay && correct && ward && active === "FIRE";
  const enemyShield =
    correct && ward && (counterplay ? !shieldBroken : fire && enemyUnits >= 2);
  const cautious =
    counterplay &&
    action === "GUARD" &&
    intent !== "CHARGE" &&
    intent !== "FRENZY";
  const strength =
    fire && !enemyShield
      ? 2
      : counterplay && (enemyShield || cautious)
        ? 0.5
        : 1;
  const damageUnits = correct ? Math.min(enemyUnits, strength) : 0;
  const units = previousUnits + damageUnits;
  const healed =
    !session.reviewOf &&
    previousUnits < bossStart &&
    units === bossStart &&
    session.health < survivalHearts;
  const relaxedSave =
    counter && !guarded && session.relaxed === true && session.health === 1;
  const healthLost = Number(counter && !guarded && !relaxedSave);
  const healthAfterHit = session.health - healthLost + Number(healed);
  const canMend = correct && healthAfterHit < survivalHearts;
  const passiveMend = canMend && !active && passive === "MEND" && streak >= 3;
  const mended = canMend && (active === "MEND" || passiveMend);
  const spentPassive = passiveGuard || passiveFire || passiveMend;
  const triggered = spentPassive
    ? passive
    : fire || mended || (guarded && active === "GUARD")
      ? active
      : undefined;
  const energyAvailable = (previousCombat?.energy ?? 0) - commandCost(action);
  const energyLost =
    healthLost > 0 ? Math.min(move?.energyLoss ?? 0, energyAvailable) : 0;
  const prepareShield = counterplay ? active === "GUARD" : action === "GUARD";
  const combat =
    previousCombat &&
    resolveCombat(
      previousCombat,
      action,
      correct,
      streak,
      energyLost,
      prepareShield,
    );
  if (combat && counterplay) {
    const next = survivalEncounter(units, rules);
    const changedPhase =
      enemy === 3 &&
      bossPhase(enemyUnits, rules) !== bossPhase(next.remaining, rules);
    combat.moveIndex =
      next.round !== enemy || changedPhase
        ? 0
        : (previousCombat?.moveIndex ?? 0) + 1;
  }
  return {
    enemy,
    units,
    damageUnits,
    healed,
    health: healthAfterHit + Number(mended),
    triggered,
    spentPassive,
    combat,
    intent,
    guarded,
    healthLost,
    energyLost,
    relaxedSave,
    enemyShield,
    shieldBroken,
  };
}

function commandForecasts(session: SurvivalSession, combat: SurvivalCombat) {
  const hasSkill = !!session.skill && session.skill !== "BASIC";
  return survivalCommands
    .filter((action) => canUseCombatCommand(combat, action, hasSkill))
    .map((action) => {
      const cost = commandCost(action);
      const hit = playTurn(session, true, session.streak + 1, action);
      const miss = playTurn(session, false, 0, action);
      return {
        action,
        cost,
        hit: {
          damage: hit.damageUnits * damagePerUnit,
          energyGained: (hit.combat?.energy ?? 0) - combat.energy + cost,
          healthGained: hit.health - session.health,
          shieldRaised: (hit.combat?.shieldTurns ?? 0) > 0,
          shieldBroken: hit.shieldBroken,
        },
        miss: {
          blocked: miss.guarded,
          healthLost: miss.healthLost,
          energyLost: miss.energyLost,
          relaxedSave: miss.relaxedSave,
        },
      };
    });
}

export function answerSurvivalQuestion(
  session: SurvivalSession,
  questionId: string,
  choice: number | string,
  action: SurvivalCommand = "ATTACK",
  responseMs?: number,
) {
  const question = session.question;
  if (session.status !== "ACTIVE" || !question || question.id !== questionId)
    fail("CONFLICT");
  validateCombatCommand(
    session.reviewOf ? undefined : session.combat,
    action,
    !!session.skill && session.skill !== "BASIC",
  );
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
  const streak = correct ? session.streak + 1 : 0;
  const turn = playTurn(session, correct, streak, action);
  const direction = question.challenge ? "WORD" : question.direction;
  const bossCombo =
    !reviewing && correct && turn.enemy === 3 ? bossStreak(session) + 1 : 0;
  const bossBonus =
    (session.challengeMode || session.skill) &&
    session.bossMastered !== true &&
    bossCombo === bossChainTarget
      ? bossChainXp
      : 0;
  const bossMastered = session.bossMastered === true || bossBonus > 0;
  const rules = session.combat?.rulesVersion;
  const { total } = combatBalance(rules);
  const won = !reviewing && turn.units === total;
  const exhausted =
    !reviewing &&
    !won &&
    turn.health > 0 &&
    session.questionLimit !== undefined &&
    session.attempts.length + 1 >= session.questionLimit;
  const bossEnraged =
    !reviewing &&
    turn.enemy === 3 &&
    !won &&
    !exhausted &&
    bossPhase(total - attackUnits(session), rules) === "NORMAL" &&
    bossPhase(total - turn.units, rules) === "ENRAGED";
  const missedHearts = (session.campaign?.missedHearts ?? 0) + turn.healthLost;
  const goalMet =
    session.campaign &&
    won &&
    (sideGoal(session) === "CAST_SKILL"
      ? (turn.combat?.skillUses ?? 0) > 0
      : missedHearts === 0);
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
    health: turn.health,
    correct: score,
    streak,
    attackUnits: turn.units,
    bossStreak: bossCombo,
    ...(bossMastered ? { bossMastered } : {}),
    ...(turn.spentPassive ? { skillUsed: true } : {}),
    ...(turn.combat ? { combat: turn.combat } : {}),
    ...(session.campaign
      ? {
          campaign: {
            ...session.campaign,
            missedHearts,
            ...(goalMet ? { goalMet } : {}),
          },
        }
      : {}),
    ...(won && session.skill
      ? { earnedLeaves: 1 + (bossMastered ? bossChainLeaves : 0) }
      : {}),
    ...(exhausted ? { endReason: "QUESTION_LIMIT" } : {}),
    bestStreak: Math.max(session.bestStreak, streak),
    xp:
      session.xp +
      (correct ? 100 + (streak % 3 === 0 ? 50 : 0) : 0) +
      bossBonus +
      (goalMet ? 100 : 0),
    pendingReview: pending,
    attempts: [
      ...session.attempts,
      {
        wordId: question.wordId,
        direction,
        correct,
        questionType: question.challenge ?? question.direction,
        ...(solution.id !== question.wordId ? { solutionId: solution.id } : {}),
        ...(responseMs !== undefined ? { responseMs } : {}),
      },
    ],
    status: reviewing
      ? session.attempts.length + 1 === session.reviewOf?.length
        ? "REVIEWED"
        : "ACTIVE"
      : turn.health === 0 || exhausted
        ? "LOST"
        : won
          ? "WON"
          : "ACTIVE",
    question: null,
  };
  if (next.status === "ACTIVE") next.question = nextQuestion(next);
  const encountered =
    solution.id === question.wordId
      ? [solution]
      : [wordFor(session, question.wordId), solution];
  return {
    session: next,
    encounters: encountered.flatMap(({ id, senseId }) =>
      senseId
        ? [
            {
              wordId: id,
              senseId,
              correct: id === question.wordId ? correct : undefined,
            },
          ]
        : [],
    ),
    feedback: {
      correct,
      correctIndex: question.challenge === "SPELLING" ? -1 : choiceIndex,
      healed: turn.healed,
      damage: reviewing ? 0 : turn.damageUnits * damagePerUnit,
      ...(turn.triggered ? { skillTriggered: turn.triggered } : {}),
      ...(turn.relaxedSave ? { relaxedSave: true } : {}),
      ...(bossEnraged ? { bossEnraged: true } : {}),
      ...(turn.enemyShield ? { enemyShield: true } : {}),
      ...(turn.shieldBroken ? { shieldBroken: true } : {}),
      ...(turn.combat?.shieldTurns
        ? {
            shieldRaised: true,
            comboShield:
              action !== "GUARD" &&
              turn.triggered !== "GUARD" &&
              !(
                rules === currentCombatRules &&
                action === "SKILL" &&
                session.skill === "GUARD"
              ),
          }
        : {}),
      ...(turn.intent
        ? {
            intent: turn.intent,
            blocked: turn.guarded,
            healthLost: turn.healthLost,
            energyLost: turn.energyLost,
          }
        : {}),
      ...(bossBonus ? { bossBonus } : {}),
      answer: survivalLabel(
        solution,
        question.challenge ? "WORD" : question.direction,
      ),
      ...(correct && !reviewing ? { castWord: solution.spelling } : {}),
      ...(!correct ? { explanation: wordResult(session, solution.id) } : {}),
    },
  };
}

export function survivalView(session: SurvivalSession, leaves = 0) {
  const question = session.question;
  const target = question && wordFor(session, question.wordId);
  const hint = question?.challenge && target ? safeWordHint(target) : undefined;
  const completed = session.status !== "ACTIVE";
  const missed = completed
    ? pendingReview(session).map(({ wordId }) => wordResult(session, wordId))
    : [];
  const correctWords = completed
    ? [
        ...new Set(
          session.attempts
            .filter((attempt) => attempt.correct)
            .map(({ wordId }) => wordId),
        ),
      ].map((id) => wordResult(session, id))
    : [];
  const units = attackUnits(session);
  const { round, maxUnits, remaining } = survivalEncounter(
    units,
    session.combat?.rulesVersion,
  );
  const bossCombo =
    (session.challengeMode || session.skill) && !session.reviewOf
      ? bossStreak(session)
      : null;
  const move = session.combat
    ? monsterMove(round, remaining, session.attempts.length, session.combat)
    : undefined;
  const seen = seenWords(session);
  return {
    id: session.id,
    version: session.version,
    status: session.status,
    health: session.health,
    maxHealth: survivalHearts,
    round,
    stage: session.stage ?? 1,
    activityDay: session.activityDay ?? null,
    xp: session.xp,
    streak: session.streak,
    correct: session.correct,
    bestStreak: session.bestStreak,
    bossCombo,
    ...(round === 3 && bossCombo !== null
      ? {
          bossChallenge: {
            progress: Math.min(bossCombo, bossChainTarget),
            target: bossChainTarget,
            earned: session.bossMastered === true,
            rewardXp: bossChainXp,
            rewardLeaves: session.skill ? bossChainLeaves : 0,
          },
        }
      : {}),
    incorrect: session.attempts.length - session.correct,
    practiced: new Set(session.attempts.map((attempt) => attempt.wordId)).size,
    seenCount: seen.size,
    sourceSize: session.eligible.length,
    remainingWords: session.eligible.filter((id) => !seen.has(id)).length,
    reviewSize: session.reviewOf?.length ?? 0,
    enemyHealth: Math.max(0, remaining * damagePerUnit),
    enemyMaxHealth: maxUnits * damagePerUnit,
    baseDamage: damagePerUnit,
    ...(session.questionLimit !== undefined
      ? {
          questionsLeft: Math.max(
            0,
            session.questionLimit - session.attempts.length,
          ),
        }
      : {}),
    ...(session.endReason ? { endReason: session.endReason } : {}),
    ...(round === 3 && !session.reviewOf && !completed
      ? { bossPhase: bossPhase(remaining, session.combat?.rulesVersion) }
      : {}),
    ...(session.campaign
      ? {
          journey: {
            unlocked: session.campaign.unlocked,
            stages: journeyStages(session.eligible.length),
            retryWave:
              session.campaign.retryRound ??
              (session.status === "LOST" || session.status === "STOPPED"
                ? round
                : null),
            objective: sideGoal(session),
            goalMet: session.campaign.goalMet === true,
          },
        }
      : {}),
    ...(session.combat && move && !session.reviewOf
      ? {
          combat: {
            ...session.combat,
            guardCost,
            skillCost,
            maxEnergy: maxSurvivalEnergy,
            ...(!completed && session.combat.rulesVersion === currentCombatRules
              ? { forecasts: commandForecasts(session, session.combat) }
              : {}),
            ...(completed
              ? {
                  intent: move.intent,
                  heartLoss: 0,
                  energyLoss: 0,
                  absorbsBonus: false,
                }
              : move),
          },
        }
      : {}),
    ...(session.skill
      ? {
          kit: {
            skill: session.skill,
            skillUsed: session.skillUsed === true,
            leafUsed: session.leafUsed === true,
            leaves,
            earnedLeaves: session.earnedLeaves ?? 0,
          },
        }
      : {}),
    missed,
    correctWords,
    question: question &&
      target && {
        id: question.id,
        direction: question.direction,
        ...(question.challenge ? { challenge: question.challenge } : {}),
        ...(question.letters ? { letters: question.letters } : {}),
        ...(question.challenge === "LISTEN"
          ? { audioText: target.spelling }
          : {}),
        ...(hint &&
        (question.challenge === "BLANK" || question.challenge === "LISTEN")
          ? { clue: hint }
          : {}),
        prompt:
          question.challenge === "BLANK"
            ? target.blank
            : question.challenge === "SYNONYM"
              ? target.spelling
              : question.challenge === "LISTEN"
                ? ""
                : question.challenge === "SPELLING"
                  ? (hint ?? "Ghép theo các ký tự cho sẵn")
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
