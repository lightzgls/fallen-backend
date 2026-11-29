import { fail } from "../shared/errors.js";

export const survivalCommands = ["ATTACK", "GUARD", "SKILL"] as const;
export type SurvivalCommand = (typeof survivalCommands)[number];
export type SurvivalIntent = "CHARGE" | "LEAF" | "WARD" | "BREATH" | "FRENZY";

export const maxSurvivalEnergy = 5;
export const guardCost = 1;
export const skillCost = 3;
export const skillCooldown = 2;
export const tacticalCombatRules = 2;
export const dragonCombatRules = 3;
export const balancedCombatRules = 4;
export const currentCombatRules = 5;
export type SurvivalCombatRules =
  | typeof tacticalCombatRules
  | typeof dragonCombatRules
  | typeof balancedCombatRules
  | typeof currentCombatRules;
const shieldCombo = 5;
const normalBossMoves = ["BREATH", "LEAF", "WARD"] as const;
const enragedBossMoves = ["FRENZY", "LEAF", "BREATH"] as const;
const mossMoves = ["CHARGE", "CHARGE", "LEAF"] as const;
const eliteMoves = ["WARD", "LEAF", "CHARGE"] as const;

export const survivalHearts = 3;
export const damagePerUnit = 20;
export const minimumSurvivalWords = 12;
const legacyWaves = [4, 4, 4] as const;
const balancedWaves = [3, 4, 5] as const;
const spareQuestions = 6;

export function combatBalance(version?: SurvivalCombatRules) {
  const [first, second, boss] =
    (version ?? 0) >= balancedCombatRules ? balancedWaves : legacyWaves;
  const bossStart = first + second;
  return { first, second, boss, bossStart, total: bossStart + boss };
}

export function questionBudget(
  startingUnits: number,
  version?: SurvivalCombatRules,
) {
  return (version ?? 0) >= balancedCombatRules
    ? combatBalance(version).total - startingUnits + spareQuestions
    : undefined;
}

export function survivalEncounter(
  units: number,
  version?: SurvivalCombatRules,
) {
  const balance = combatBalance(version);
  if (units < balance.first)
    return {
      round: 1,
      maxUnits: balance.first,
      remaining: balance.first - units,
    };
  if (units < balance.bossStart)
    return {
      round: 2,
      maxUnits: balance.second,
      remaining: balance.bossStart - units,
    };
  return { round: 3, maxUnits: balance.boss, remaining: balance.total - units };
}

export function bossPhase(
  remainingUnits: number,
  version?: SurvivalCombatRules,
) {
  return remainingUnits * 2 <= combatBalance(version).boss
    ? "ENRAGED"
    : "NORMAL";
}

export interface SurvivalCombat {
  energy: number;
  cooldown: number;
  skillUses?: number;
  rulesVersion?: SurvivalCombatRules;
  shieldTurns?: number;
  moveIndex?: number;
}

export function monsterMove(
  round: number,
  remainingUnits: number,
  attempts: number,
  combat: SurvivalCombat,
) {
  const tactical = combat.rulesVersion !== undefined;
  let intent: SurvivalIntent = "CHARGE";
  const counterplay = combat.rulesVersion === currentCombatRules;
  if (counterplay) {
    const moves =
      round === 1
        ? mossMoves
        : round === 2
          ? eliteMoves
          : bossPhase(remainingUnits, combat.rulesVersion) === "ENRAGED"
            ? enragedBossMoves
            : normalBossMoves;
    intent = moves[(combat.moveIndex ?? 0) % moves.length];
    if (intent === "WARD" && remainingUnits <= 0.5) intent = "LEAF";
    if (intent === "FRENZY" && combat.energy === 0) intent = "BREATH";
  } else if (round === 3) {
    intent =
      bossPhase(remainingUnits, combat.rulesVersion) === "ENRAGED"
        ? "FRENZY"
        : (combat.rulesVersion ?? 0) >= dragonCombatRules
          ? normalBossMoves[(attempts + 1) % normalBossMoves.length]
          : "BREATH";
  } else if (round === 2) intent = eliteMoves[attempts % 3];
  else if (tactical && attempts % 4 === 3) intent = "WARD";
  return {
    intent,
    heartLoss: intent === "WARD" ? 0 : 1,
    energyLoss:
      intent === "FRENZY"
        ? 2
        : Number(
            !counterplay && tactical && round === 2 && intent === "CHARGE",
          ),
    absorbsBonus: tactical && intent === "WARD",
  };
}

export function commandCost(command: SurvivalCommand) {
  return command === "SKILL" ? skillCost : command === "GUARD" ? guardCost : 0;
}

export function canUseCombatCommand(
  combat: SurvivalCombat | undefined,
  command: SurvivalCommand,
  canUseSkill: boolean,
) {
  if (command === "ATTACK") return true;
  return (
    !!combat &&
    combat.energy >= commandCost(command) &&
    (command === "GUARD" || (canUseSkill && combat.cooldown === 0))
  );
}

export function validateCombatCommand(
  combat: SurvivalCombat | undefined,
  command: SurvivalCommand,
  canUseSkill: boolean,
) {
  if (!canUseCombatCommand(combat, command, canUseSkill))
    fail("VALIDATION_FAILED");
}

export function resolveCombat(
  combat: SurvivalCombat,
  command: SurvivalCommand,
  correct: boolean,
  streak: number,
  energyLost: number,
  prepareShield: boolean,
): SurvivalCombat {
  const spent = commandCost(command);
  const charge =
    correct && command === "ATTACK" ? 1 + Number(streak % 3 === 0) : 0;
  const renewShield = correct && (prepareShield || streak === shieldCombo);
  return {
    energy: Math.max(
      0,
      Math.min(maxSurvivalEnergy, combat.energy - spent + charge - energyLost),
    ),
    cooldown:
      command === "SKILL" ? skillCooldown : Math.max(0, combat.cooldown - 1),
    skillUses: (combat.skillUses ?? 0) + Number(command === "SKILL"),
    ...(combat.rulesVersion !== undefined
      ? {
          rulesVersion: combat.rulesVersion,
          shieldTurns: Number(renewShield),
        }
      : {}),
  };
}
