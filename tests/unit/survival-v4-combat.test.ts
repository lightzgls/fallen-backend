import assert from "node:assert/strict";
import { test } from "vitest";
import {
  announceSurvivalV4Intent,
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
  resolveSurvivalV4Answer,
  type SurvivalV4Turn,
} from "../../functions/src/domain/survival-v4-combat.js";

const combat = {
  heroHp: 100,
  heroMaxHp: 100,
  energy: 2,
  enemyHp: 60,
  enemyMaxHp: 60,
  enemyShieldHp: 0,
};
const rules = {
  maxEnergy: 5,
  guardEnergyGain: 1,
  ultimateDamage: 30,
  attackEnergyGain: 1,
  attackDamage: 20,
};
const attack = { kind: "ATTACK", damage: 10, guardedDamage: 3 } as const;
const questionId = "question-1";

function announce(
  intent: SurvivalV4Turn["intent"] = attack,
  changes: Partial<typeof combat> = {},
) {
  return announceSurvivalV4Intent({ ...combat, ...changes }, rules, intent);
}

function issue(
  turn: SurvivalV4Turn,
  action: Parameters<typeof chooseSurvivalV4Action>[1],
) {
  return issueSurvivalV4Question(
    chooseSurvivalV4Action(turn, action),
    questionId,
  );
}

function resolve(turn: SurvivalV4Turn, correct: boolean) {
  return resolveSurvivalV4Answer(turn, questionId, correct);
}

function eventTypes(turn: ReturnType<typeof resolveSurvivalV4Answer>) {
  return turn.events.map((event) => event.type);
}

test("locks the action before issuing a question and rejects an answer for another question", () => {
  const start = announce();
  assert.throws(() => issueSurvivalV4Question(start, questionId), {
    details: { code: "CONFLICT" },
  });
  const ready = issue(start, "ATTACK");
  assert.throws(() => chooseSurvivalV4Action(ready, "GUARD"), {
    details: { code: "CONFLICT" },
  });
  assert.throws(() => resolveSurvivalV4Answer(ready, "question-2", true), {
    details: { code: "CONFLICT" },
  });
  assert.throws(() => issueSurvivalV4Question(ready, "question-2"), {
    details: { code: "CONFLICT" },
  });
});

test("correct Attack produces one primary hit followed by the announced hostile action", () => {
  const ready = issue(announce(), "ATTACK");
  const result = resolve(ready, true);
  assert.deepEqual(eventTypes(result), [
    "AnswerCorrect",
    "MainAttackSuccess",
    "ActionEnergyGained",
    "EnemyIntentResolve",
    "TurnEnd",
  ]);
  assert.equal(result.combat.enemyHp, 40);
  assert.equal(result.combat.heroHp, 90);
  assert.equal(result.combat.energy, 3);
  assert.deepEqual(ready.combat, combat);
  assert.throws(() => resolve(result, true), { details: { code: "CONFLICT" } });
});

test("correct Guard gains energy and emits a separate BlockSuccess against direct damage", () => {
  const result = resolve(issue(announce(), "GUARD"), true);
  assert.deepEqual(eventTypes(result), [
    "AnswerCorrect",
    "GuardCastSuccess",
    "EnemyIntentResolve",
    "BlockSuccess",
    "ActionEnergyGained",
    "TurnEnd",
  ]);
  assert.equal(result.combat.enemyHp, 60);
  assert.equal(result.combat.heroHp, 97);
  assert.equal(result.combat.energy, 3);
  assert.deepEqual(result.events[3], {
    type: "BlockSuccess",
    preventedDamage: 7,
  });
});

test("correct Guard can cast before Charge without claiming a block", () => {
  const result = resolve(issue(announce({ kind: "CHARGE" }), "GUARD"), true);
  assert.deepEqual(eventTypes(result), [
    "AnswerCorrect",
    "GuardCastSuccess",
    "EnemyIntentResolve",
    "ActionEnergyGained",
    "TurnEnd",
  ]);
  assert.equal(result.combat.heroHp, 100);
  assert.equal(result.combat.energy, 3);
});

test("wrong Guard still resolves an attack without gaining energy", () => {
  const result = resolve(issue(announce(), "GUARD"), false);
  assert.deepEqual(eventTypes(result), [
    "AnswerIncorrect",
    "EnemyIntentResolve",
    "TurnEnd",
  ]);
  assert.equal(result.combat.heroHp, 90);
  assert.equal(result.combat.enemyHp, 60);
  assert.equal(result.combat.energy, 2);
});

test("wrong Guard before Drain loses only the energy explicitly drained", () => {
  const result = resolve(
    issue(announce({ kind: "DRAIN", energyLost: 1 }), "GUARD"),
    false,
  );
  assert.equal(result.combat.energy, 1);
  assert.equal(result.combat.heroHp, 100);
  assert.deepEqual(result.events[1], {
    type: "EnemyIntentResolve",
    kind: "DRAIN",
    change: 1,
  });
});

test("wrong Attack before Shield applies the announced shield without a penalty hit", () => {
  const result = resolve(
    issue(announce({ kind: "SHIELD", shieldHp: 8 }), "ATTACK"),
    false,
  );
  assert.equal(result.combat.enemyShieldHp, 8);
  assert.equal(result.combat.enemyHp, 60);
  assert.equal(result.combat.heroHp, 100);
  assert.equal(result.combat.energy, 2);
  assert.deepEqual(result.events[1], {
    type: "EnemyIntentResolve",
    kind: "SHIELD",
    change: 8,
  });
});

test("a correct Attack fills energy and casts before the enemy responds", () => {
  const result = resolve(
    issue(announce(attack, { energy: 4, enemyHp: 45 }), "ATTACK"),
    true,
  );
  assert.deepEqual(eventTypes(result), [
    "AnswerCorrect",
    "MainAttackSuccess",
    "ActionEnergyGained",
    "UltimateCast",
    "TurnEnd",
    "EncounterEnd",
  ]);
  assert.deepEqual(result.events[3], {
    type: "UltimateCast",
    amount: 5,
    damage: 25,
    shieldDamage: 0,
  });
  assert.equal(result.combat.energy, 0);
  assert.equal(result.combat.heroHp, 100);
});

test("a correct Guard casts the Ultimate after defending and can be chosen at zero energy", () => {
  const result = resolve(issue(announce(attack, { energy: 4 }), "GUARD"), true);
  assert.deepEqual(eventTypes(result), [
    "AnswerCorrect",
    "GuardCastSuccess",
    "EnemyIntentResolve",
    "BlockSuccess",
    "ActionEnergyGained",
    "UltimateCast",
    "TurnEnd",
  ]);
  assert.equal(result.combat.energy, 0);
  assert.equal(result.combat.heroHp, 97);
  assert.equal(result.combat.enemyHp, 30);
  const empty = resolve(issue(announce(attack, { energy: 0 }), "GUARD"), true);
  assert.equal(empty.combat.energy, 1);
});

test("an Ultimate spends all energy even against a shield", () => {
  const result = resolve(
    issue(announce(attack, { energy: 4, enemyShieldHp: 40 }), "ATTACK"),
    true,
  );
  assert.deepEqual(result.events[3], {
    type: "UltimateCast",
    amount: 5,
    damage: 10,
    shieldDamage: 20,
  });
  assert.equal(result.combat.energy, 0);
});

test("a killing hit cancels the announced action, even when it would defeat the hero", () => {
  const result = resolve(
    issue(
      announce(attack, { heroHp: 2, energy: 4, enemyHp: 12, enemyShieldHp: 8 }),
      "ATTACK",
    ),
    true,
  );
  assert.deepEqual(eventTypes(result), [
    "AnswerCorrect",
    "MainAttackSuccess",
    "ActionEnergyGained",
    "TurnEnd",
    "EncounterEnd",
  ]);
  assert.equal(result.combat.heroHp, 2);
  assert.equal(result.combat.enemyHp, 0);
  assert.equal(result.combat.energy, 5);
  assert.equal(result.combat.enemyShieldHp, 0);
  assert.deepEqual(result.events[1], {
    type: "MainAttackSuccess",
    damage: 12,
    shieldDamage: 8,
  });
  assert.equal(result.outcome, "VICTORY");
});

test("an announced attack can end the encounter at zero hero HP", () => {
  const result = resolve(
    issue(announce(attack, { heroHp: 2 }), "ATTACK"),
    false,
  );
  assert.equal(result.combat.heroHp, 0);
  assert.equal(result.outcome, "DEFEAT");
  assert.deepEqual(result.events.at(-1), {
    type: "EncounterEnd",
    outcome: "DEFEAT",
  });
  assert.throws(() => announceSurvivalV4Intent(result.combat, rules, attack), {
    details: { code: "VALIDATION_FAILED" },
  });
});
