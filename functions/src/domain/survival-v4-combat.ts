import { fail } from "../shared/errors.js";

export const survivalV4Actions = ["ATTACK", "GUARD"] as const;
type Action = (typeof survivalV4Actions)[number];

type Intent =
  | { kind: "ATTACK"; damage: number; guardedDamage: number }
  | { kind: "CHARGE" }
  | { kind: "SHIELD"; shieldHp: number }
  | { kind: "DRAIN"; energyLost: number }
  | { kind: "REST"; healing: number };

type Combat = {
  heroHp: number;
  heroMaxHp: number;
  heroShieldHp?: number;
  energy: number;
  enemyHp: number;
  enemyMaxHp: number;
  enemyShieldHp: number;
  burnStacks?: number;
  burnTurns?: number;
};

type Rules = {
  maxEnergy: number;
  attackDamage: number;
  attackEnergyGain: number;
  guardEnergyGain: number;
  ultimateDamage: number;
};

type Outcome = "ONGOING" | "VICTORY" | "DEFEAT";

type UpgradeAmount = { upgradeId: string; amount: number };
type BurnApplication = { upgradeId: string; stacks: number };

export interface SurvivalV4TurnEffects {
  attackMultiplier?: number;
  shieldMultiplier?: number;
  shield?: UpgradeAmount;
  burn?: BurnApplication[];
  burstDamage?: number;
  bonusHits?: (UpgradeAmount & { copiedBurn?: number })[];
  energy?: UpgradeAmount[];
  onBlock?: { counters: UpgradeAmount[]; energy: UpgradeAmount[] };
}

type TurnEvent =
  | { type: "AnswerCorrect" | "AnswerIncorrect"; questionId: string }
  | { type: "MainAttackSuccess"; damage: number; shieldDamage: number }
  | { type: "ActionEnergyGained"; amount: number }
  | UltimateCast
  | {
      type: "BonusHit" | "CounterHit";
      upgradeId: string;
      damage: number;
      shieldDamage: number;
    }
  | { type: "GuardCastSuccess" }
  | {
      type: "EnemyIntentResolve";
      kind: Intent["kind"];
      change: number;
      shieldDamage?: number;
    }
  | { type: "BlockSuccess"; preventedDamage: number }
  | { type: "EnergyGained"; upgradeId: string; amount: number }
  | { type: "ShieldGranted"; upgradeId: string; amount: number }
  | { type: "HpRestored"; upgradeId: string; amount: number }
  | { type: "StatusApplied"; status: "BURN"; upgradeId: string; stacks: number }
  | {
      type: "StatusTick";
      status: "BURN";
      stacks: number;
      remainingTurns: number;
      damage: number;
      shieldDamage: number;
    }
  | {
      type: "BurnBurst";
      upgradeId: "E01";
      damage: number;
      shieldDamage: number;
    }
  | { type: "CloneSummoned"; upgradeId: "R02" | "E02"; copies: number }
  | { type: "SealReleased"; upgradeId: "E06" }
  | { type: "IntentRead" | "IntentReadAttack"; upgradeId: "R07" }
  | { type: "TurnEnd" }
  | { type: "EncounterEnd"; outcome: Exclude<Outcome, "ONGOING"> };

type UltimateCast = {
  type: "UltimateCast";
  amount: number;
  damage: number;
  shieldDamage: number;
};

export type SurvivalV4Turn = {
  combat: Combat;
  rules: Rules;
  intent: Intent;
} & (
  | { phase: "CHOOSE_ACTION" }
  | { phase: "AWAIT_QUESTION"; action: Action }
  | { phase: "AWAIT_ANSWER"; action: Action; questionId: string }
  | {
      phase: "RESOLVED";
      action: Action;
      questionId: string;
      outcome: Outcome;
      events: TurnEvent[];
    }
);

function validAmount(amount: number) {
  return Number.isFinite(amount) && amount >= 0;
}

export function announceSurvivalV4Intent(
  combat: Combat,
  rules: Rules,
  intent: Intent,
): Extract<SurvivalV4Turn, { phase: "CHOOSE_ACTION" }> {
  if (
    !Object.values(combat).every(validAmount) ||
    !Object.values(rules).every(validAmount) ||
    combat.heroHp === 0 ||
    combat.enemyHp === 0 ||
    combat.heroHp > combat.heroMaxHp ||
    combat.enemyHp > combat.enemyMaxHp ||
    (combat.burnStacks ?? 0) > 3 ||
    (combat.burnTurns ?? 0) > 3 ||
    combat.energy > rules.maxEnergy
  ) {
    fail("VALIDATION_FAILED");
  }

  const amounts = Object.values(intent).filter(
    (value): value is number => typeof value === "number",
  );
  if (
    !amounts.every(validAmount) ||
    (intent.kind === "ATTACK" && intent.guardedDamage > intent.damage)
  ) {
    fail("VALIDATION_FAILED");
  }

  return {
    combat: { ...combat },
    rules: { ...rules },
    intent: { ...intent },
    phase: "CHOOSE_ACTION",
  };
}

export function chooseSurvivalV4Action(
  turn: SurvivalV4Turn,
  action: Action,
): Extract<SurvivalV4Turn, { phase: "AWAIT_QUESTION" }> {
  if (turn.phase !== "CHOOSE_ACTION") fail("CONFLICT");
  if (!survivalV4Actions.includes(action)) fail("VALIDATION_FAILED");
  return { ...turn, phase: "AWAIT_QUESTION", action };
}

export function issueSurvivalV4Question(
  turn: SurvivalV4Turn,
  questionId: string,
): Extract<SurvivalV4Turn, { phase: "AWAIT_ANSWER" }> {
  if (turn.phase !== "AWAIT_QUESTION") fail("CONFLICT");
  if (!questionId.trim()) fail("VALIDATION_FAILED");
  return { ...turn, phase: "AWAIT_ANSWER", questionId };
}

function resolveIntent(
  combat: Combat,
  intent: Intent,
  guarding: boolean,
  events: TurnEvent[],
) {
  const kind = intent.kind;
  let change = 0;
  let preventedDamage = 0;
  let shieldDamage = 0;
  switch (kind) {
    case "ATTACK": {
      const damage = guarding ? intent.guardedDamage : intent.damage;
      const shield = combat.heroShieldHp ?? 0;
      shieldDamage = Math.min(shield, damage);
      if (shieldDamage > 0) combat.heroShieldHp = shield - shieldDamage;
      change = Math.min(combat.heroHp, damage - shieldDamage);
      combat.heroHp -= change;
      preventedDamage = intent.damage - damage + shieldDamage;
      break;
    }
    case "SHIELD":
      change = intent.shieldHp - combat.enemyShieldHp;
      combat.enemyShieldHp = intent.shieldHp;
      break;
    case "DRAIN":
      change = Math.min(combat.energy, intent.energyLost);
      combat.energy -= change;
      break;
    case "REST":
      change = Math.min(combat.enemyMaxHp - combat.enemyHp, intent.healing);
      combat.enemyHp += change;
      break;
    case "CHARGE":
      break;
  }
  events.push({
    type: "EnemyIntentResolve",
    kind,
    change,
    ...(shieldDamage > 0 ? { shieldDamage } : {}),
  });
  if (preventedDamage > 0) {
    events.push({ type: "BlockSuccess", preventedDamage });
  }
  return preventedDamage > 0;
}

function hitEnemy(combat: Combat, amount: number, shieldMultiplier = 1) {
  if (!validAmount(amount)) fail("VALIDATION_FAILED");
  const shieldDamage = Math.min(
    combat.enemyShieldHp,
    amount * shieldMultiplier,
  );
  const damage = Math.min(
    combat.enemyHp,
    Math.max(0, amount - shieldDamage / shieldMultiplier),
  );
  combat.enemyShieldHp -= shieldDamage;
  combat.enemyHp -= damage;
  return { damage, shieldDamage };
}

export function castSurvivalV4Ultimate(
  combat: Combat,
  rules: Rules,
): UltimateCast | undefined {
  if (
    combat.energy < rules.maxEnergy ||
    combat.heroHp <= 0 ||
    combat.enemyHp <= 0
  )
    return;
  const amount = combat.energy;
  combat.energy = 0;
  return {
    type: "UltimateCast",
    amount,
    ...hitEnemy(combat, rules.ultimateDamage),
  };
}

function grantActionEnergy(
  combat: Combat,
  max: number,
  gain: number,
  events: TurnEvent[],
) {
  const amount = Math.min(gain, max - combat.energy);
  if (amount <= 0) return;
  combat.energy += amount;
  events.push({ type: "ActionEnergyGained", amount });
}

function grantEnergy(
  combat: Combat,
  max: number,
  gains: UpgradeAmount[],
  events: TurnEvent[],
) {
  for (const gain of gains) {
    const amount = Math.min(gain.amount, max - combat.energy);
    combat.energy += amount;
    if (amount > 0)
      events.push({ type: "EnergyGained", upgradeId: gain.upgradeId, amount });
  }
}

function applyBurn(
  combat: Combat,
  application: BurnApplication,
  events: TurnEvent[],
) {
  if (combat.enemyHp === 0) return;
  combat.burnStacks = Math.min(
    3,
    (combat.burnStacks ?? 0) + application.stacks,
  );
  combat.burnTurns = 3;
  events.push({
    type: "StatusApplied",
    status: "BURN",
    upgradeId: application.upgradeId,
    stacks: combat.burnStacks,
  });
}

function burst(
  combat: Combat,
  amount: number | undefined,
  events: TurnEvent[],
) {
  if (amount === undefined || combat.enemyHp === 0 || combat.burnStacks !== 3)
    return false;
  combat.burnStacks = 0;
  combat.burnTurns = 0;
  events.push({
    type: "BurnBurst",
    upgradeId: "E01",
    ...hitEnemy(combat, amount),
  });
  return true;
}

function resolveAttackEffects(
  combat: Combat,
  effects: SurvivalV4TurnEffects,
  events: TurnEvent[],
) {
  for (const application of effects.burn ?? [])
    applyBurn(combat, application, events);
  let burstUsed = burst(combat, effects.burstDamage, events);
  for (const hit of effects.bonusHits?.slice(0, 3) ?? []) {
    if (combat.enemyHp === 0) break;
    events.push({
      type: "BonusHit",
      upgradeId: hit.upgradeId,
      ...hitEnemy(combat, hit.amount),
    });
    if (hit.copiedBurn) {
      applyBurn(
        combat,
        { upgradeId: hit.upgradeId, stacks: hit.copiedBurn },
        events,
      );
      if (!burstUsed) burstUsed = burst(combat, effects.burstDamage, events);
    }
  }
}

function tickBurn(combat: Combat, base: number, events: TurnEvent[]) {
  const stacks = combat.burnStacks ?? 0;
  if (
    !stacks ||
    !combat.burnTurns ||
    combat.enemyHp === 0 ||
    combat.heroHp === 0
  )
    return;
  const remainingTurns = combat.burnTurns - 1;
  const damage = hitEnemy(combat, base * 0.15 * stacks);
  combat.burnTurns = remainingTurns;
  if (!remainingTurns) combat.burnStacks = 0;
  events.push({
    type: "StatusTick",
    status: "BURN",
    stacks,
    remainingTurns,
    ...damage,
  });
}

export function resolveSurvivalV4Answer(
  turn: SurvivalV4Turn,
  questionId: string,
  correct: boolean,
  effects: SurvivalV4TurnEffects = {},
): Extract<SurvivalV4Turn, { phase: "RESOLVED" }> {
  if (turn.phase !== "AWAIT_ANSWER" || turn.questionId !== questionId) {
    fail("CONFLICT");
  }

  const combat = { ...turn.combat };
  const { action, rules, intent } = turn;
  const events: TurnEvent[] = [
    { type: correct ? "AnswerCorrect" : "AnswerIncorrect", questionId },
  ];
  const guarding = correct && action === "GUARD";

  if (guarding) {
    events.push({ type: "GuardCastSuccess" });
  } else if (correct) {
    events.push({
      type: "MainAttackSuccess",
      ...hitEnemy(
        combat,
        rules.attackDamage * (effects.attackMultiplier ?? 1),
        effects.shieldMultiplier,
      ),
    });
    resolveAttackEffects(combat, effects, events);
    grantActionEnergy(combat, rules.maxEnergy, rules.attackEnergyGain, events);
  }

  if (correct) {
    const shield = effects.shield;
    if (shield && shield.amount > (combat.heroShieldHp ?? 0)) {
      combat.heroShieldHp = shield.amount;
      events.push({ type: "ShieldGranted", ...shield });
    }
    grantEnergy(combat, rules.maxEnergy, effects.energy ?? [], events);
  }
  const earlyUltimate = guarding
    ? undefined
    : castSurvivalV4Ultimate(combat, rules);
  if (earlyUltimate) events.push(earlyUltimate);
  const blocked =
    combat.enemyHp > 0 && resolveIntent(combat, intent, guarding, events);
  if (guarding && combat.heroHp > 0) {
    grantActionEnergy(combat, rules.maxEnergy, rules.guardEnergyGain, events);
  }
  if (blocked && combat.heroHp > 0 && effects.onBlock) {
    grantEnergy(combat, rules.maxEnergy, effects.onBlock.energy, events);
    for (const hit of effects.onBlock.counters) {
      if (combat.enemyHp === 0) break;
      events.push({
        type: "CounterHit",
        upgradeId: hit.upgradeId,
        ...hitEnemy(combat, hit.amount),
      });
    }
  }
  tickBurn(combat, rules.attackDamage, events);
  const lateUltimate = earlyUltimate
    ? undefined
    : castSurvivalV4Ultimate(combat, rules);
  if (lateUltimate) events.push(lateUltimate);
  events.push({ type: "TurnEnd" });

  let outcome: Outcome = "ONGOING";
  if (combat.enemyHp === 0) outcome = "VICTORY";
  if (combat.heroHp === 0) outcome = "DEFEAT";
  if (outcome !== "ONGOING") events.push({ type: "EncounterEnd", outcome });

  return { ...turn, combat, phase: "RESOLVED", outcome, events };
}
