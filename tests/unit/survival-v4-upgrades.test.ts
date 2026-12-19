import { expect, it } from "vitest";
import {
  announceSurvivalV4Intent,
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
  type SurvivalV4Turn,
} from "../../functions/src/domain/survival-v4-combat.js";
import {
  applySurvivalV4Upgrades,
  eligibleSurvivalV4Upgrades,
  newSurvivalV4UpgradeProgress,
  type SurvivalV4UpgradeLevels,
  type SurvivalV4UpgradeProgress,
} from "../../functions/src/domain/survival-v4-upgrades.js";
import {
  answerSurvivalV4Run,
  beginSurvivalV4Encounter,
  chooseSurvivalV4Upgrade,
  newSurvivalV4Run,
  rerollSurvivalV4Draft,
} from "../../functions/src/domain/survival-v4-journey.js";
import type { SurvivalV4Question } from "../../functions/src/domain/survival-v4-questions.js";

const basic = {
  heroHp: 70,
  heroMaxHp: 100,
  energy: 2,
  enemyHp: 100,
  enemyMaxHp: 100,
  enemyShieldHp: 0,
};
const rules = {
  attackDamage: 20,
  attackEnergyGain: 1,
  guardEnergyGain: 1,
  ultimateDamage: 30,
  maxEnergy: 5,
};
const striking = { kind: "ATTACK", damage: 12, guardedDamage: 4 } as const;

function turn(
  options: {
    combat?: Partial<SurvivalV4Turn["combat"]>;
    intent?: SurvivalV4Turn["intent"];
    action?: "ATTACK" | "GUARD";
  } = {},
) {
  return issueSurvivalV4Question(
    chooseSurvivalV4Action(
      announceSurvivalV4Intent(
        { ...basic, ...options.combat },
        rules,
        options.intent ?? striking,
      ),
      options.action ?? "ATTACK",
    ),
    "q1",
  );
}

function apply(
  levels: SurvivalV4UpgradeLevels,
  overrides: Partial<SurvivalV4UpgradeProgress>,
  options: Parameters<typeof turn>[0] = {},
  correct = true,
  number = 1,
) {
  return applySurvivalV4Upgrades(
    turn(options),
    correct,
    levels,
    { ...newSurvivalV4UpgradeProgress(), ...overrides },
    number,
  );
}

it("rewards the C04 shield after four correct answers and combines it with Guard only once", () => {
  const { result, progress } = apply(
    { C04: 1 },
    { counts: { C04: 3 } },
    { action: "GUARD" },
  );
  expect(result.combat).toMatchObject({
    heroHp: 70,
    heroShieldHp: 6,
    energy: 3,
  });
  expect(result.events).toContainEqual({
    type: "ShieldGranted",
    upgradeId: "C04",
    amount: 10,
  });
  expect(result.events).toContainEqual({
    type: "EnemyIntentResolve",
    kind: "ATTACK",
    change: 0,
    shieldDamage: 4,
  });
  expect(result.events.filter(({ type }) => type === "BlockSuccess")).toEqual([
    { type: "BlockSuccess", preventedDamage: 12 },
  ]);
  expect(progress.counts.C04).toBe(0);
  const wrong = apply(
    { C04: 1 },
    { counts: { C04: 3 } },
    { action: "GUARD" },
    false,
  );
  expect(wrong.result.combat.heroHp).toBe(58);
  expect(wrong.progress.counts.C04).toBe(3);
});

it("lets C05 damage shields more efficiently without applying the shield bonus to HP", () => {
  const { result } = apply({ C05: 3 }, {}, { combat: { enemyShieldHp: 15 } });
  expect(result.events).toContainEqual({
    type: "MainAttackSuccess",
    shieldDamage: 15,
    damage: 10,
  });
  expect(result.combat.enemyHp).toBe(90);
  const noShield = apply({ C05: 3 }, {});
  expect(noShield.result.combat.enemyHp).toBe(80);
});

it("arms C06 and E05 without applying either to the action that reached the threshold", () => {
  const levels = { C06: 2, E05: 1 };
  const armed = apply(levels, { streak: 2, counts: { E05: 3 } });
  expect(armed.result.combat.enemyHp).toBe(80);
  expect(armed.progress).toMatchObject({
    streak: 3,
    techniqueReady: true,
    stormReady: true,
  });
  const guarded = apply(levels, armed.progress, { action: "GUARD" });
  expect(guarded.progress).toMatchObject({
    techniqueReady: true,
    stormReady: true,
  });
  const fired = apply(levels, guarded.progress);
  expect(fired.result.combat.enemyHp).toBe(61);
  expect(fired.progress).toMatchObject({
    techniqueReady: false,
    stormReady: false,
  });
  expect(
    fired.result.events.filter(({ type }) => type === "AnswerCorrect"),
  ).toHaveLength(1);
});

it("combines R05 and E04 after one real block and spends E04 only once per encounter", () => {
  const levels = { R05: 1, E04: 1 };
  const resting = apply(
    levels,
    {},
    { action: "GUARD", intent: { kind: "REST", healing: 0 } },
  );
  expect(resting.progress.fortressUsed).toBe(false);
  expect(resting.result.events.map(({ type }) => type)).not.toContain(
    "CounterHit",
  );
  const blocked = apply(levels, resting.progress, { action: "GUARD" });
  expect(blocked.progress.fortressUsed).toBe(true);
  expect(blocked.result.combat).toMatchObject({ enemyHp: 77, energy: 4 });
  expect(
    blocked.result.events.filter((e) => e.type === "CounterHit"),
  ).toMatchObject([
    { upgradeId: "R05", damage: 7 },
    { upgradeId: "E04", damage: 16 },
  ]);
  const next = apply(levels, blocked.progress, { action: "GUARD" });
  expect(
    next.result.events.filter((e) => e.type === "CounterHit"),
  ).toMatchObject([{ upgradeId: "R05", damage: 7 }]);
});

it("uses a successful Guard cast for R06 and requires consecutive correct turns", () => {
  const levels = { R06: 1 };
  const options = {
    action: "GUARD" as const,
    intent: { kind: "CHARGE" as const },
  };
  const swapped = apply(levels, { previousAction: "ATTACK" }, options, true, 2);
  expect(swapped.result.events).toContainEqual({
    type: "EnergyGained",
    upgradeId: "R06",
    amount: 1,
  });
  expect(swapped.result.events.map(({ type }) => type)).not.toContain(
    "BlockSuccess",
  );
  const cooling = apply(levels, swapped.progress, {}, true, 3);
  expect(
    cooling.result.events.filter((e) => e.type === "EnergyGained"),
  ).toHaveLength(0);
  const broken = apply(levels, cooling.progress, options, false, 4);
  expect(broken.progress.previousAction).toBeNull();
  const unpaired = apply(levels, broken.progress, {}, true, 5);
  expect(
    unpaired.result.events.filter((e) => e.type === "EnergyGained"),
  ).toHaveLength(0);
});

it("replaces R01 with E03, uses the shorter cycle and never fires both echoes", () => {
  const { result, progress } = apply(
    { R01: 2, E03: 1 },
    { counts: { R01: 1, C02: 2 }, stormReady: true },
  );
  expect(result.events.filter((e) => e.type === "BonusHit")).toMatchObject([
    { upgradeId: "E03", damage: 15 },
  ]);
  expect(progress.counts.R01).toBe(0);
  expect(eligibleSurvivalV4Upgrades({})).not.toContain("E03");
  expect(eligibleSurvivalV4Upgrades({ R01: 1 })).toContain("E03");
  const maxed = eligibleSurvivalV4Upgrades({ R01: 3, E03: 1, R08: 1 });
  for (const id of ["E03", "R01", "R08"]) expect(maxed).not.toContain(id);
});

it("restores HP through R08 before rest, carries counters and clears the one-use marker for a new encounter", () => {
  const run = beginSurvivalV4Encounter({
    ...newSurvivalV4Run("run", "seed"),
    wins: 2,
    heroHp: 70,
    upgraded: { R08: 1, C04: 1, E04: 1 },
    draft: null,
    upgradeProgress: {
      ...newSurvivalV4UpgradeProgress(),
      recoveryWins: 2,
      fortressUsed: true,
      counts: { C04: 2 },
    },
  });
  expect(run.upgradeProgress).toMatchObject({
    fortressUsed: false,
    recoveryWins: 2,
    counts: { C04: 2 },
  });
  const ready = turn({ combat: { enemyHp: 10 } });
  const won = answerSurvivalV4Run(
    {
      ...run,
      turn: ready,
      question: {
        id: "q1",
        kind: "WORD",
        prompt: "Nhanh",
        options: ["fast"],
        letters: [],
        wordId: "fast",
        wordVersion: 1,
        senseId: "speed",
        solution: "fast",
        meaning: "Nhanh",
        correctChoice: 0,
      },
    },
    "q1",
    0,
  );
  expect(won).toMatchObject({
    heroHp: 90,
    wins: 3,
    rest: true,
    upgradeProgress: { recoveryWins: 0, counts: { C04: 3 } },
  });
  expect(won.feedback?.events).toContainEqual({
    type: "HpRestored",
    upgradeId: "R08",
    amount: 20,
  });
});

it("holds the opening draw to eligible distinct cards and spends one token for a different draw", () => {
  const run = newSurvivalV4Run("one", "seed");
  expect(newSurvivalV4Run("two", "seed").draft).toEqual(run.draft);
  expect(new Set(run.draft!.options).size).toBe(3);
  expect(run.draft!.options.every((id) => !id.startsWith("E"))).toBe(true);
  const rerolled = rerollSurvivalV4Draft({ ...run, tokens: 1 });
  expect(rerolled.tokens).toBe(0);
  expect(
    rerolled.draft!.options.some((id) => run.draft!.options.includes(id)),
  ).toBe(false);
  expect(() => chooseSurvivalV4Upgrade(run, "E03")).toThrow("CONFLICT");
});

it("preserves partially charged legacy upgrades when resuming a saved preview run", () => {
  const stored = {
    ...newSurvivalV4Run("old", "seed"),
    draft: null,
    upgraded: { C02: 1, C03: 2, R01: 1, C07: 1 },
    upgradeProgress: undefined,
    attackCounts: { C02: 5, R01: 4 },
    correctForEnergy: 5,
    enemyActions: 11,
    lastBlockReward: 10,
  };
  expect(beginSurvivalV4Encounter(stored).upgradeProgress).toMatchObject({
    counts: { C02: 2, R01: 1, C03: 2 },
    enemyActions: 11,
    lastBlockReward: 10,
  });
});

it("applies burn after the main hit and boosts R04 only when the target was already burning", () => {
  const levels = { C01: 3, R03: 3, R04: 1 };
  const first = apply(levels, { counts: { R03: 1 } });
  expect(first.result.events).toContainEqual({
    type: "MainAttackSuccess",
    damage: 20,
    shieldDamage: 0,
  });
  expect(first.result.events).toContainEqual({
    type: "StatusTick",
    status: "BURN",
    stacks: 3,
    remainingTurns: 2,
    damage: 9,
    shieldDamage: 0,
  });
  const second = apply(levels, first.progress, { combat: first.result.combat });
  expect(second.result.events).toContainEqual({
    type: "MainAttackSuccess",
    damage: 24,
    shieldDamage: 0,
  });
  expect(second.result.combat).toMatchObject({ burnStacks: 3, burnTurns: 2 });
});

it("ticks a live burn after exactly three enemy actions and spends no energy on a wrong Guard", () => {
  const options = {
    action: "GUARD" as const,
    intent: { kind: "REST" as const, healing: 0 },
  };
  let previous = apply({ C01: 3 }, {}, { intent: options.intent });
  expect(previous.result.combat).toMatchObject({
    enemyHp: 77,
    burnStacks: 1,
    burnTurns: 2,
  });
  for (const hp of [74, 71, 71]) {
    previous = apply(
      { C01: 3 },
      previous.progress,
      { ...options, combat: previous.result.combat },
      false,
    );
    expect(previous.result.combat).toMatchObject({ enemyHp: hp, energy: 3 });
    expect(previous.result.events.map((e) => e.type)).not.toContain(
      "GuardCastSuccess",
    );
  }
  expect(previous.result.combat).toMatchObject({ burnStacks: 0, burnTurns: 0 });
});

it("resolves Hỏa Kiếp before a queued bonus hit and cancels the intent when the burst kills", () => {
  const run = apply(
    { C01: 3, R03: 3, E01: 1, C02: 1 },
    { counts: { R03: 1, C02: 2 } },
    { combat: { enemyHp: 34, burnStacks: 2, burnTurns: 2 } },
  );
  expect(run.result.outcome).toBe("VICTORY");
  expect(run.result.events.filter((e) => e.type === "BurnBurst")).toEqual([
    { type: "BurnBurst", upgradeId: "E01", damage: 14, shieldDamage: 0 },
  ]);
  const types = run.result.events.map((e) => e.type);
  for (const event of ["BonusHit", "EnemyIntentResolve", "StatusTick"])
    expect(types).not.toContain(event);
  expect(run.progress.pendingHits).toEqual([]);
});

it("summons only one clone from three correct answers and fires it on a later main attack", () => {
  const levels = { R02: 2, E02: 1 };
  const summoned = apply(levels, { counts: { R02: 2 } });
  expect(summoned.result.events).toContainEqual({
    type: "CloneSummoned",
    upgradeId: "E02",
    copies: 3,
  });
  expect(summoned.result.events.map((event) => event.type)).not.toContain(
    "BonusHit",
  );
  const copied = apply(levels, summoned.progress);
  expect(copied.result.events).toContainEqual({
    type: "BonusHit",
    upgradeId: "E02",
    damage: 8,
    shieldDamage: 0,
  });
  expect(copied.progress.cloneCopies).toBe(2);
  const wrong = apply(levels, { counts: { R02: 3 } }, {}, false);
  expect(wrong.result.events.map((event) => event.type)).not.toContain(
    "CloneSummoned",
  );
  const normal = apply({ R02: 1 }, { counts: { R02: 2 } });
  expect(normal.progress.cloneCopies).toBe(2);
});

it("caps copied fire and permits at most one Hỏa Kiếp per main attack", () => {
  const levels = { C01: 3, R02: 2, E02: 1, E01: 1 };
  const run = apply(
    levels,
    { cloneCopies: 3 },
    { combat: { burnStacks: 2, burnTurns: 2 } },
  );
  expect(run.result.events.filter((e) => e.type === "BurnBurst")).toHaveLength(
    1,
  );
  expect(run.result.events).toContainEqual({
    type: "StatusApplied",
    status: "BURN",
    upgradeId: "E02",
    stacks: 1,
  });
  expect(
    run.result.events.filter((e) => e.type === "AnswerCorrect"),
  ).toHaveLength(1);
  expect(run.result.combat).toMatchObject({
    enemyHp: 53,
    burnStacks: 1,
    burnTurns: 2,
  });
  const withoutFire = apply({ R02: 2, E02: 1 }, { cloneCopies: 3 });
  expect(withoutFire.result.combat.burnStacks).toBeUndefined();
});

it("defers a fourth bonus in FIFO order and clears it before the next encounter", () => {
  const levels = { C02: 1, R01: 1, R02: 1, E05: 1 };
  const first = apply(levels, {
    counts: { C02: 2, R01: 2 },
    cloneCopies: 2,
    stormReady: true,
  });
  expect(
    first.result.events.flatMap((e) =>
      e.type === "BonusHit" ? [e.upgradeId] : [],
    ),
  ).toEqual(["C02", "R01", "R02"]);
  expect(first.progress.pendingHits).toEqual(["E05"]);
  const next = apply(levels, first.progress);
  expect(
    next.result.events.flatMap((e) =>
      e.type === "BonusHit" ? [e.upgradeId] : [],
    ),
  ).toEqual(["E05", "R02"]);
  const newEnemy = beginSurvivalV4Encounter({
    ...newSurvivalV4Run("fixture", "seed"),
    draft: null,
    upgraded: levels,
    upgradeProgress: first.progress,
  });
  expect(newEnemy.upgradeProgress).toMatchObject({
    cloneCopies: 0,
    pendingHits: [],
    counts: { C02: 0, R01: 0 },
  });
  expect(newEnemy.turn?.combat.burnStacks).toBeUndefined();
});

it("offers each elemental upgrade only after its enabling upgrade", () => {
  const fresh = eligibleSurvivalV4Upgrades({});
  for (const id of ["R04", "E01", "E02"]) expect(fresh).not.toContain(id);
  expect(eligibleSurvivalV4Upgrades({ C01: 1 })).toEqual(
    expect.arrayContaining(["R04", "E01"]),
  );
  expect(eligibleSurvivalV4Upgrades({ R02: 1 })).toContain("E02");
});

it("records a wrong sense, rewards a spaced review once and boosts only the following main attack", () => {
  const base = beginSurvivalV4Encounter({
    ...newSurvivalV4Run("memory", "fixture"),
    draft: null,
    wins: 5,
    upgraded: { C08: 2 },
  });
  const question: SurvivalV4Question = {
    id: "q1",
    kind: "WORD",
    prompt: "Nhanh",
    options: ["fast", "slow"],
    letters: [],
    wordId: "fast",
    wordVersion: 1,
    senseId: "speed",
    solution: "fast",
    meaning: "Nhanh",
    correctChoice: 0,
  };
  const wrong = answerSurvivalV4Run(
    { ...base, turn: turn({ action: "GUARD" }), question },
    "q1",
    1,
  );
  expect(wrong.misses).toEqual([
    { wordId: "fast", senseId: "speed", kind: "WORD", eligibleAfter: 4 },
  ]);
  const reviewed = {
    ...question,
    kind: "MEANING" as const,
    review: true as const,
  };
  const early = answerSurvivalV4Run(
    { ...wrong, turn: turn({ action: "GUARD" }), question: reviewed },
    "q1",
    0,
  );
  expect(early.rewardedMemories).toHaveLength(0);
  const eligible = { ...wrong, answers: 4, turn: turn(), question: reviewed };
  const corrected = answerSurvivalV4Run(eligible, "q1", 0);
  expect(corrected.misses).toEqual([]);
  expect(corrected.rewardedMemories).toHaveLength(1);
  expect(corrected.feedback?.events).toEqual(
    expect.arrayContaining([
      { type: "MainAttackSuccess", damage: 20, shieldDamage: 0 },
      { type: "EnergyGained", upgradeId: "C08", amount: 1 },
    ]),
  );
  const followUp = answerSurvivalV4Run(
    { ...corrected, turn: turn(), question },
    "q1",
    0,
  );
  expect(followUp.feedback?.events).toContainEqual({
    type: "MainAttackSuccess",
    damage: 24,
    shieldDamage: 0,
  });
  const repeat = answerSurvivalV4Run(
    { ...eligible, rewardedMemories: corrected.rewardedMemories },
    "q1",
    0,
  );
  expect(
    repeat.feedback?.events.some((event) => event.type === "EnergyGained"),
  ).toBe(false);
  const capped = Array.from({ length: 12 }, (_, index) => `previous-${index}`);
  const afterCap = answerSurvivalV4Run(
    { ...eligible, rewardedMemories: capped },
    "q1",
    0,
  );
  expect(afterCap.rewardedMemories).toEqual(capped);
  expect(
    afterCap.feedback?.events.some((event) => event.type === "EnergyGained"),
  ).toBe(false);
  expect(eligibleSurvivalV4Upgrades({})).not.toContain("C08");
  expect(eligibleSurvivalV4Upgrades({}, true)).toContain("C08");
  expect(
    newSurvivalV4Run("new", "fixture", wrong.misses).misses?.[0].eligibleAfter,
  ).toBe(0);
});

it("arms R07 once on a successful Guard and spends its 20% bonus on the next correct main attack", () => {
  const levels = { R07: 1, E06: 1 };
  const guarded = apply(levels, {}, { action: "GUARD" });
  expect(guarded.result.combat.energy).toBe(4);
  expect(guarded.progress).toMatchObject({
    intentRead: "READY",
    seals: { wisdom: true },
  });
  expect(guarded.result.events).toEqual(
    expect.arrayContaining([
      { type: "IntentRead", upgradeId: "R07" },
      { type: "EnergyGained", upgradeId: "R07", amount: 1 },
    ]),
  );
  const wrong = apply(levels, guarded.progress, {}, false);
  expect(wrong.progress.intentRead).toBe("READY");
  const spent = apply(levels, wrong.progress);
  expect(spent.progress.intentRead).toBe("SPENT");
  expect(spent.result.events).toContainEqual({
    type: "MainAttackSuccess",
    damage: 24,
    shieldDamage: 0,
  });
  const repeated = apply(levels, spent.progress, { action: "GUARD" });
  expect(repeated.progress.intentRead).toBe("SPENT");
  expect(
    repeated.result.events.some(
      (event) => "upgradeId" in event && event.upgradeId === "R07",
    ),
  ).toBe(false);
  expect(apply(levels, repeated.progress).result.events).toContainEqual({
    type: "MainAttackSuccess",
    damage: 40,
    shieldDamage: 0,
  });
  const next = beginSurvivalV4Encounter({
    ...newSurvivalV4Run("new-opponent", "seed"),
    draft: null,
    upgraded: levels,
    upgradeProgress: repeated.progress,
  });
  expect(next.upgradeProgress?.intentRead).toBeUndefined();
});

it("does not arm R07 for a passive shield, a wrong answer or a non-attack intent", () => {
  const levels = { R07: 1 };
  const passive = apply(levels, {}, { combat: { heroShieldHp: 20 } });
  expect(
    passive.result.events.some(({ type }) => type === "BlockSuccess"),
  ).toBe(true);
  expect(passive.progress.intentRead).toBeUndefined();
  expect(
    apply(levels, {}, { action: "GUARD" }, false).progress.intentRead,
  ).toBeUndefined();
  expect(
    apply(
      levels,
      {},
      { action: "GUARD", intent: { kind: "DRAIN", energyLost: 1 } },
    ).progress.intentRead,
  ).toBeUndefined();
});

it("arms E06 through a correct streak and spends it only on a later correct attack", () => {
  const levels = { E06: 1 };
  const resting = { kind: "REST" as const, healing: 0 };
  const war = apply(levels, {}, { intent: resting });
  const guard = apply(levels, war.progress, {
    intent: resting,
    action: "GUARD",
  });
  expect(guard.progress.seals).toEqual({
    war: true,
    guard: true,
    wisdom: false,
    used: false,
  });
  const armed = apply(levels, guard.progress, { intent: resting });
  expect(armed.progress.seals?.wisdom).toBe(true);
  expect(
    armed.result.events.some((event) => event.type === "SealReleased"),
  ).toBe(false);
  const missed = apply(levels, armed.progress, {}, false);
  expect(missed.progress.seals?.used).toBe(false);
  const consumed = apply(levels, missed.progress);
  expect(consumed.result.events).toEqual(
    expect.arrayContaining([
      { type: "MainAttackSuccess", damage: 40, shieldDamage: 0 },
      { type: "SealReleased", upgradeId: "E06" },
      { type: "EnergyGained", upgradeId: "E06", amount: 1 },
    ]),
  );
  expect(
    apply(levels, consumed.progress).result.events.some(
      (event) => event.type === "SealReleased",
    ),
  ).toBe(false);
});

it("charges E06 wisdom from a successful Guard against an attack and resets it on a new opponent", () => {
  const levels = { E06: 1 };
  const passiveShield = apply(
    levels,
    {},
    { action: "GUARD", combat: { heroShieldHp: 12 } },
    false,
  );
  expect(
    passiveShield.result.events.some((event) => event.type === "BlockSuccess"),
  ).toBe(true);
  expect(passiveShield.progress.seals?.wisdom).toBe(false);
  const guarded = apply(levels, {}, { action: "GUARD" });
  expect(guarded.progress.seals).toEqual({
    war: false,
    guard: true,
    wisdom: true,
    used: false,
  });
  const next = beginSurvivalV4Encounter({
    ...newSurvivalV4Run("seals", "fixture"),
    draft: null,
    upgraded: levels,
    upgradeProgress: guarded.progress,
  });
  expect(next.upgradeProgress?.seals).toBeUndefined();
  expect(next.upgradeProgress?.encounterStreak).toBe(0);
});
