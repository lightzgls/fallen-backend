import { fail } from "../shared/errors.js";

export const survivalCommands = ["ATTACK", "GUARD", "SKILL"] as const;
export type SurvivalCommand = (typeof survivalCommands)[number];
export type SurvivalIntent = "CHARGE" | "LEAF" | "WARD" | "BREATH" | "FRENZY";

export const maxSurvivalEnergy = 5;
export const guardCost = 1;
export const skillCost = 3;
export const skillCooldown = 2;
export const tacticalCombatRules = 2;
export const currentCombatRules = 3;
export type SurvivalCombatRules =
  typeof tacticalCombatRules | typeof currentCombatRules;
const shieldCombo = 5;
const bossEnrageUnits = 2;
const normalBossMoves = ["BREATH", "LEAF", "WARD"] as const;

export function bossPhase(remainingUnits: number) {
  return remainingUnits <= bossEnrageUnits ? "ENRAGED" : "NORMAL";
}

export interface SurvivalCombat {
  energy: number;
  cooldown: number;
  skillUses?: number;
  rulesVersion?: SurvivalCombatRules;
  shieldTurns?: number;
}

export function monsterMove(
  round: number,
  remainingUnits: number,
  attempts: number,
  combat: SurvivalCombat,
) {
  const tactical = combat.rulesVersion !== undefined;
  let intent: SurvivalIntent = "CHARGE";
  if (round === 3) {
    intent =
      bossPhase(remainingUnits) === "ENRAGED"
        ? "FRENZY"
        : combat.rulesVersion === currentCombatRules
          ? normalBossMoves[(attempts + 1) % normalBossMoves.length]
          : "BREATH";
  } else if (round === 2)
    intent = (["WARD", "LEAF", "CHARGE"] as const)[attempts % 3];
  else if (tactical && attempts % 4 === 3) intent = "WARD";
  return {
    intent,
    heartLoss: intent === "WARD" ? 0 : 1,
    energyLoss:
      intent === "FRENZY"
        ? 2
        : Number(tactical && round === 2 && intent === "CHARGE"),
    absorbsBonus: tactical && intent === "WARD",
  };
}

export function validateCombatCommand(
  combat: SurvivalCombat | undefined,
  command: SurvivalCommand,
  canUseSkill: boolean,
) {
  if (command === "ATTACK") return;
  if (!combat) fail("VALIDATION_FAILED");
  if (command === "GUARD" && combat.energy >= guardCost) return;
  if (
    command === "SKILL" &&
    canUseSkill &&
    combat.energy >= skillCost &&
    combat.cooldown === 0
  )
    return;
  fail("VALIDATION_FAILED");
}

export function resolveCombat(
  combat: SurvivalCombat,
  command: SurvivalCommand,
  correct: boolean,
  streak: number,
  energyLost: number,
): SurvivalCombat {
  const spent =
    command === "SKILL" ? skillCost : command === "GUARD" ? guardCost : 0;
  const charge =
    correct && command === "ATTACK" ? 1 + Number(streak % 3 === 0) : 0;
  const renewShield =
    correct && (command === "GUARD" || streak === shieldCombo);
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
