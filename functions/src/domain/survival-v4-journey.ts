import { fail } from "../shared/errors.js";
import { hash } from "../shared/values.js";
import {
  announceSurvivalV4Intent,
  castSurvivalV4Ultimate,
  resolveSurvivalV4Answer,
  type SurvivalV4Turn,
} from "./survival-v4-combat.js";
import {
  gradeSurvivalV4Question,
  recordKind,
  type QuestionBag,
  survivalV4SenseKey,
  type SurvivalV4Explanation,
  type SurvivalV4Miss,
  type SurvivalV4Question,
} from "./survival-v4-questions.js";
import {
  applySurvivalV4Upgrades,
  eligibleSurvivalV4Upgrades,
  newSurvivalV4UpgradeProgress,
  survivalV4DraftSynergies,
  survivalV4Upgrades,
  type SurvivalV4UpgradeId,
  type SurvivalV4UpgradeLevels,
  type SurvivalV4UpgradeProgress,
} from "./survival-v4-upgrades.js";

const stages = [
  { background: "FOREST", enemies: ["MUSHROOM", "GOBLIN", "GOBLIN_ELITE"] },
  { background: "CAVE", enemies: ["BAT", "SKELETON", "SKELETON_ELITE"] },
  { background: "BEACH", enemies: ["SEA_SLIME", "CRAB", "CRAB_ELITE"] },
  {
    background: "DESERT",
    enemies: ["WALKING_CACTUS", "SCORPION_ELITE", "FIRE_WORM"],
  },
] as const;

export const survivalV4Encounters = stages.flatMap(
  ({ background, enemies }, stage) =>
    enemies.map((enemy, index) => ({
      number: stage * 3 + index + 1,
      stage: stage + 1,
      background,
      enemy,
      tier:
        enemy === "FIRE_WORM"
          ? "BOSS"
          : enemy.endsWith("_ELITE")
            ? "ELITE"
            : "NORMAL",
    })),
);

export type SurvivalV4Mode = "JOURNEY" | "ENDLESS";

function encounterAt(wins: number, mode?: SurvivalV4Mode) {
  const length = survivalV4Encounters.length;
  if (mode !== "ENDLESS") {
    return survivalV4Encounters[Math.min(wins, length - 1)];
  }
  const cycle = Math.floor(wins / length);
  const slot = wins % length;
  const route = survivalV4Encounters[slot];
  const start = slot - (slot % 3);
  const choices = route.stage === stages.length ? 2 : 3;
  const variant =
    route.tier === "BOSS"
      ? route
      : survivalV4Encounters[start + ((slot - start + cycle) % choices)];
  return {
    ...variant,
    number: wins + 1,
    stage: cycle * stages.length + route.stage,
  };
}

const trial = {
  heroMaxHp: 100,
  initialEnergy: 2,
  maxEnergy: 5,
  attackDamage: 20,
  attackEnergyGain: 1,
  guardEnergyGain: 1,
  ultimateDamage: 30,
};
const maxRestTickets = 2;
const maxPendingReviews = 32;

type ResolvedTurn = ReturnType<typeof resolveSurvivalV4Answer>;
type Draft = {
  options: SurvivalV4UpgradeId[];
  revision: number;
  quality: "STANDARD" | "HIGH";
};

export interface SurvivalV4Run {
  id: string;
  mode?: SurvivalV4Mode;
  version: number;
  seed: string;
  intentOrderVersion?: 1;
  status: "CHECKPOINT" | "BATTLE" | "WON" | "LOST";
  wins: number;
  heroHp: number;
  energy: number;
  openingUltimate?: ReturnType<typeof castSurvivalV4Ultimate>;
  tokens: number;
  rewards?: { firstBossDefeated: boolean };
  endlessResult?: { record: number; newRecord: boolean };
  upgraded: SurvivalV4UpgradeLevels;
  upgradeProgress?: SurvivalV4UpgradeProgress;
  attackCounts?: { C02: number; R01: number };
  correctForEnergy?: number;
  enemyActions?: number;
  lastBlockReward?: number;
  rest: boolean;
  draft: Draft | null;
  turn: SurvivalV4Turn | null;
  question: SurvivalV4Question | null;
  lastVocabulary?: {
    questionId: string;
    words: NonNullable<SurvivalV4Question["vocabulary"]>;
  };
  encounterTurns: number;
  answers: number;
  correct: number;
  recent: string[];
  questionBag?: QuestionBag;
  lookupWordIds?: string[];
  lookupPageCount?: number;
  misses?: SurvivalV4Miss[];
  rewardedMemories?: string[];
  feedback: {
    questionId: string;
    correct: boolean;
    solution: string;
    meaning: string;
    explanation?: SurvivalV4Explanation;
    events: ResolvedTurn["events"];
  } | null;
}

function draftPool(run: SurvivalV4Run) {
  const hasReview =
    (run.rewardedMemories?.length ?? 0) < 12 &&
    run.misses?.some(
      (miss) => !run.rewardedMemories?.includes(survivalV4SenseKey(miss)),
    ) === true;
  return eligibleSurvivalV4Upgrades(run.upgraded, hasReview).filter(
    (id) => run.wins >= 4 || survivalV4Upgrades[id].rarity !== "EPIC",
  );
}

function draftOptions(run: SurvivalV4Run, revision: number): Draft {
  const quality = run.wins === 6 ? "HIGH" : "STANDARD";
  const weights =
    quality === "HIGH" || run.wins >= 8
      ? { COMMON: 25, RARE: 50, EPIC: 25 }
      : run.wins >= 4
        ? { COMMON: 50, RARE: 40, EPIC: 10 }
        : { COMMON: 75, RARE: 25, EPIC: 0 };
  const pool = draftPool(run);
  const groups = (["COMMON", "RARE", "EPIC"] as const).flatMap((rarity) => {
    const options = pool.filter(
      (id) => survivalV4Upgrades[id].rarity === rarity,
    );
    return options.length ? [{ options, weight: weights[rarity] }] : [];
  });
  const complete = groups.filter(({ options }) => options.length >= 3);
  const eligible = complete.length > 0 ? complete : groups;
  const total = eligible.reduce((sum, group) => sum + group.weight, 0);
  const entropy = draftEntropy(run, revision, 0);
  let roll = total > 0 ? parseInt(entropy.slice(0, 8), 16) % total : 0;
  const selected =
    eligible.find(({ weight }) => (roll -= weight) < 0) ?? eligible[0];
  return {
    options: pickDraftOptions(run, revision, selected?.options ?? []),
    revision,
    quality,
  };
}

function draftEntropy(run: SurvivalV4Run, revision: number, slot: number) {
  return hash({ seed: run.seed, wins: run.wins, revision, slot });
}

function pickDraftOptions(
  run: SurvivalV4Run,
  revision: number,
  eligible: SurvivalV4UpgradeId[],
  retained: SurvivalV4UpgradeId[] = [],
) {
  let pool = eligible;
  const options: SurvivalV4UpgradeId[] = [];
  while (options.length < 3) {
    if (!pool.length) pool = retained.filter((id) => !options.includes(id));
    if (!pool.length) break;
    const entropy = draftEntropy(run, revision, options.length);
    const id = pool[parseInt(entropy.slice(8, 16), 16) % pool.length];
    options.push(id);
    pool = pool.filter((item) => item !== id);
  }
  return options;
}

function activeDraft(run: SurvivalV4Run) {
  const draft = run.draft;
  if (!draft) return null;
  const pool = draftPool(run);
  const first = draft.options[0];
  if (
    first &&
    new Set(draft.options).size === draft.options.length &&
    draft.options.every(
      (id) =>
        pool.includes(id) &&
        survivalV4Upgrades[id].rarity === survivalV4Upgrades[first].rarity,
    )
  ) {
    return draft;
  }
  return draftOptions(run, draft.revision);
}

function freshDraftOptions(run: SurvivalV4Run, draft: Draft) {
  const first = draft.options[0];
  if (!first) return [];
  const rarity = survivalV4Upgrades[first].rarity;
  return draftPool(run).filter(
    (id) =>
      survivalV4Upgrades[id].rarity === rarity && !draft.options.includes(id),
  );
}

export function newSurvivalV4Run(
  id: string,
  seed: string,
  pastMisses: SurvivalV4Miss[] = [],
  mode: SurvivalV4Mode = "JOURNEY",
): SurvivalV4Run {
  const run: SurvivalV4Run = {
    id,
    seed,
    ...(mode === "ENDLESS" && { mode }),
    intentOrderVersion: 1,
    version: 1,
    status: "CHECKPOINT",
    wins: 0,
    heroHp: trial.heroMaxHp,
    energy: trial.initialEnergy,
    tokens: 0,
    upgraded: {},
    upgradeProgress: newSurvivalV4UpgradeProgress(),
    rest: false,
    draft: null,
    turn: null,
    question: null,
    encounterTurns: 0,
    answers: 0,
    correct: 0,
    recent: [],
    misses: pastMisses.slice(0, maxPendingReviews).map((miss) => ({
      ...miss,
      eligibleAfter: 0,
    })),
    rewardedMemories: [],
    feedback: null,
  };
  return { ...run, draft: draftOptions(run, 0) };
}

export function chooseSurvivalV4Upgrade(
  run: SurvivalV4Run,
  id: SurvivalV4UpgradeId,
): SurvivalV4Run {
  if (!activeDraft(run)?.options.includes(id)) fail("CONFLICT");
  return {
    ...run,
    upgraded: { ...run.upgraded, [id]: (run.upgraded[id] ?? 0) + 1 },
    draft: null,
  };
}

export function rerollSurvivalV4Draft(run: SurvivalV4Run): SurvivalV4Run {
  const prior = activeDraft(run);
  if (!prior || run.tokens === 0) fail("CONFLICT");
  const fresh = freshDraftOptions(run, prior);
  if (fresh.length === 0) fail("CONFLICT", "Đã xem hết nâng cấp cùng độ hiếm.");
  const revision = prior.revision + 1;
  const draft = {
    ...prior,
    revision,
    options: pickDraftOptions(run, revision, fresh, prior.options),
  };
  return { ...run, draft, tokens: run.tokens - 1 };
}

function upgradeProgress(run: SurvivalV4Run): SurvivalV4UpgradeProgress {
  return (
    run.upgradeProgress ?? {
      ...newSurvivalV4UpgradeProgress(),
      counts: {
        C02: (run.attackCounts?.C02 ?? 0) % 3,
        R01: (run.attackCounts?.R01 ?? 0) % 3,
        C03:
          (run.correctForEnergy ?? 0) %
          ([4, 3, 2][(run.upgraded.C03 ?? 1) - 1] ?? 4),
      },
      enemyActions: run.enemyActions ?? 0,
      lastBlockReward: run.lastBlockReward ?? -1,
    }
  );
}

function restRewards(run: SurvivalV4Run) {
  return {
    healedHp: Math.min(trial.heroMaxHp, run.heroHp + trial.heroMaxHp / 5),
    ticketsAfter: Math.min(maxRestTickets, run.tokens + 1),
    maxTickets: maxRestTickets,
  };
}

export function chooseSurvivalV4Rest(
  run: SurvivalV4Run,
  choice: "HEAL" | "TOKEN" | "PASS",
): SurvivalV4Run {
  if (!run.rest) fail("CONFLICT");
  const rewards = restRewards(run);
  const canHeal = rewards.healedHp > run.heroHp;
  const canTakeToken = rewards.ticketsAfter > run.tokens;
  if (choice === "HEAL" && canHeal) {
    return {
      ...run,
      rest: false,
      heroHp: rewards.healedHp,
    };
  }
  if (choice === "TOKEN" && canTakeToken) {
    return { ...run, rest: false, tokens: rewards.ticketsAfter };
  }
  if (choice === "PASS" && !canHeal && !canTakeToken)
    return { ...run, rest: false };
  return fail("VALIDATION_FAILED");
}

function nextIntent(run: SurvivalV4Run): SurvivalV4Turn["intent"] {
  const encounter = encounterAt(run.wins, run.mode);
  const cycle = Math.floor((encounter.stage - 1) / stages.length);
  const stage = ((encounter.stage - 1) % stages.length) + 1;
  const damage =
    4 +
    stage * 2 +
    Math.min(12, cycle * 2) +
    Number(encounter.tier === "BOSS") * 3;
  const attack = {
    kind: "ATTACK" as const,
    damage,
    guardedDamage: Math.ceil(damage * 0.3),
  };
  const steps = run.encounterTurns;
  if (encounter.tier === "NORMAL")
    return steps % 3 === 1 ? { kind: "REST", healing: 2 } : attack;
  const alternate =
    run.intentOrderVersion === 1 &&
    parseInt(
      hash({
        seed: run.seed,
        enemy: encounter.enemy,
        ...(cycle > 0 && { cycle }),
      }).slice(0, 2),
      16,
    ) %
      2 ===
      1;
  if (encounter.tier === "ELITE") {
    if (steps % 4 === (alternate ? 2 : 1))
      return { kind: "SHIELD", shieldHp: 8 };
    if (steps % 4 === (alternate ? 1 : 2))
      return { kind: "DRAIN", energyLost: 1 };
    return attack;
  }
  if (steps % 6 === 0) return { kind: "CHARGE" };
  if (steps % 6 === 1)
    return {
      ...attack,
      damage: damage * 2,
      guardedDamage: attack.guardedDamage * 2,
    };
  if (steps % 6 === (alternate ? 4 : 2))
    return { kind: "SHIELD", shieldHp: 12 };
  if (steps % 6 === (alternate ? 2 : 4))
    return { kind: "DRAIN", energyLost: 2 };
  if (steps % 6 === 5) return { kind: "REST", healing: 4 };
  return attack;
}

export function beginSurvivalV4Encounter(run: SurvivalV4Run): SurvivalV4Run {
  if (run.status !== "CHECKPOINT" || activeDraft(run) || run.rest)
    fail("CONFLICT");
  const length = survivalV4Encounters.length;
  const cycle = Math.floor(run.wins / length);
  const enemyHp =
    26 + (run.wins % length) * 6 + Math.floor(24 * Math.log2(cycle + 1));
  const progress = { ...run, encounterTurns: 0 };
  const combat = {
    heroHp: run.heroHp,
    heroMaxHp: trial.heroMaxHp,
    energy: run.energy,
    enemyHp,
    enemyMaxHp: enemyHp,
    enemyShieldHp: 0,
  };
  const openingUltimate =
    run.wins > 0 ? castSurvivalV4Ultimate(combat, trial) : undefined;
  return {
    ...progress,
    energy: combat.energy,
    openingUltimate,
    upgradeProgress: {
      ...upgradeProgress(run),
      fortressUsed: false,
      cloneCopies: 0,
      pendingHits: [],
      intentRead: undefined,
      seals: undefined,
      encounterStreak: 0,
    },
    status: "BATTLE",
    feedback: null,
    turn: announceSurvivalV4Intent(combat, trial, nextIntent(progress)),
  };
}

export function isSurvivalV4Review(
  run: SurvivalV4Run,
  question: SurvivalV4Question,
) {
  const key = survivalV4SenseKey(question);
  return (
    question.review === true &&
    (run.misses ?? []).some(
      (miss) =>
        survivalV4SenseKey(miss) === key && miss.eligibleAfter <= run.answers,
    )
  );
}

export function answerSurvivalV4Run(
  run: SurvivalV4Run,
  questionId: string,
  choice: number | string,
): SurvivalV4Run {
  const { question, turn } = run;
  if (
    run.status !== "BATTLE" ||
    turn?.phase !== "AWAIT_ANSWER" ||
    question?.id !== questionId
  )
    fail("CONFLICT");
  const correct = gradeSurvivalV4Question(question, choice);
  const key = survivalV4SenseKey(question);
  const pending = run.misses ?? [];
  const rewardedMemories = run.rewardedMemories ?? [];
  const reviewing = isSurvivalV4Review(run, question);
  const rewardMemory =
    correct &&
    reviewing &&
    !!run.upgraded.C08 &&
    rewardedMemories.length < 12 &&
    !rewardedMemories.includes(key);
  let misses = pending;
  if (!correct) {
    misses = [
      ...pending.filter((miss) => survivalV4SenseKey(miss) !== key),
      {
        wordId: question.wordId,
        senseId: question.senseId,
        kind: question.kind,
        eligibleAfter: run.answers + 4,
      },
    ].slice(-maxPendingReviews);
  } else if (reviewing) {
    misses = pending.filter((miss) => survivalV4SenseKey(miss) !== key);
  }
  const applied = applySurvivalV4Upgrades(
    { ...turn, rules: trial },
    correct,
    run.upgraded,
    upgradeProgress(run),
    run.answers + 1,
    rewardMemory,
  );
  const { result } = applied;
  const { combat, events } = result;
  const progress: SurvivalV4Run = {
    ...run,
    upgradeProgress: applied.progress,
    heroHp: combat.heroHp,
    energy: combat.energy,
    openingUltimate: undefined,
    encounterTurns: run.encounterTurns + 1,
    answers: run.answers + 1,
    correct: run.correct + Number(correct),
    recent: [question.wordId, ...run.recent].slice(0, 5),
    questionBag: recordKind(run.questionBag, question.kind, run.wins),
    misses,
    rewardedMemories: rewardMemory
      ? [...rewardedMemories, key]
      : rewardedMemories,
    question: null,
    feedback: {
      questionId,
      correct,
      solution: question.solution,
      meaning: question.meaning,
      ...(!correct && question.explanation
        ? { explanation: question.explanation }
        : {}),
      events,
    },
    ...(run.mode === "ENDLESS" && question.vocabulary?.length
      ? { lastVocabulary: { questionId, words: question.vocabulary } }
      : {}),
  };
  if (result.outcome === "ONGOING") {
    return {
      ...progress,
      turn: announceSurvivalV4Intent(combat, trial, nextIntent(progress)),
    };
  }
  if (result.outcome === "DEFEAT")
    return {
      ...progress,
      status: "LOST",
      lookupWordIds: undefined,
      lookupPageCount: undefined,
      turn: result,
    };
  const wins = run.wins + 1;
  if (wins === survivalV4Encounters.length && run.mode !== "ENDLESS")
    return {
      ...progress,
      status: "WON",
      wins,
      lookupWordIds: undefined,
      lookupPageCount: undefined,
      turn: result,
    };
  const milestone = {
    ...progress,
    status: "CHECKPOINT" as const,
    wins,
    turn: result,
  };
  return {
    ...milestone,
    draft:
      wins % 2 === 0 && draftPool(milestone).length
        ? draftOptions(milestone, 0)
        : null,
    rest: wins % 3 === 0,
  };
}

function upgradeView(
  id: SurvivalV4UpgradeId,
  level: number,
  owned: SurvivalV4UpgradeLevels,
) {
  const { title, rarity, description } = survivalV4Upgrades[id];
  return {
    id,
    level,
    title,
    rarity,
    description:
      typeof description === "function"
        ? description(level, owned)
        : description,
  };
}

function intentView(intent: SurvivalV4Turn["intent"]) {
  switch (intent.kind) {
    case "ATTACK":
      return {
        intent: intent.kind,
        intentDamage: intent.damage,
        guardedDamage: intent.guardedDamage,
      };
    case "SHIELD":
      return { intent: intent.kind, intentAmount: intent.shieldHp };
    case "DRAIN":
      return { intent: intent.kind, intentAmount: intent.energyLost };
    case "REST":
      return { intent: intent.kind, intentAmount: intent.healing };
    case "CHARGE":
      return { intent: intent.kind };
  }
}

export function survivalV4View(run: SurvivalV4Run) {
  const { turn, question } = run;
  const draft = activeDraft(run);
  const isBattle = run.status === "BATTLE";
  const next =
    isBattle && turn?.intent.kind === "CHARGE"
      ? nextIntent({ ...run, encounterTurns: run.encounterTurns + 1 })
      : null;
  return {
    id: run.id,
    ...(run.mode === "ENDLESS" && { mode: run.mode }),
    ...(run.status === "LOST" &&
      run.endlessResult && { endlessResult: run.endlessResult }),
    version: run.version,
    status: run.status,
    encounter: encounterAt(run.wins, run.mode),
    wins: run.wins,
    heroHp: run.heroHp,
    heroMaxHp: trial.heroMaxHp,
    energy: run.energy,
    maxEnergy: trial.maxEnergy,
    openingUltimate:
      isBattle && turn?.phase === "CHOOSE_ACTION"
        ? (run.openingUltimate ?? null)
        : null,
    tokens: run.tokens,
    answers: run.answers,
    correct: run.correct,
    rest: run.rest,
    restRewards: run.rest ? restRewards(run) : null,
    upgrades: (
      Object.entries(run.upgraded) as [SurvivalV4UpgradeId, number][]
    ).map(([id, level]) => upgradeView(id, level, run.upgraded)),
    draft: draft && {
      quality: draft.quality,
      background: encounterAt(Math.max(0, run.wins - 1), run.mode).background,
      canReroll: freshDraftOptions(run, draft).length > 0,
      options: draft.options.map((id) => ({
        ...upgradeView(id, (run.upgraded[id] ?? 0) + 1, run.upgraded),
        synergies: survivalV4DraftSynergies(id, run.upgraded),
      })),
    },
    combat:
      isBattle && turn
        ? {
            enemyHp: turn.combat.enemyHp,
            enemyMaxHp: turn.combat.enemyMaxHp,
            enemyShieldHp: turn.combat.enemyShieldHp,
            heroShieldHp: turn.combat.heroShieldHp ?? 0,
            burnStacks: turn.combat.burnStacks ?? 0,
            burnTurns: turn.combat.burnTurns ?? 0,
            cloneCopies: run.upgradeProgress?.cloneCopies ?? 0,
            ...(run.upgraded.R07
              ? { intentRead: run.upgradeProgress?.intentRead ?? "WAITING" }
              : {}),
            ...(run.upgraded.E06
              ? {
                  seals: run.upgradeProgress?.seals ?? {
                    war: false,
                    guard: false,
                    wisdom: false,
                    used: false,
                  },
                }
              : {}),
            ...intentView(turn.intent),
            ...(next?.kind === "ATTACK" && {
              chargePreview: {
                damage: next.damage,
                guardedDamage: next.guardedDamage,
              },
            }),
            phase: turn.phase,
            guardAvailable: true,
            guardCost: 0,
            attackEnergyGain: trial.attackEnergyGain,
            guardEnergyGain: trial.guardEnergyGain,
            action: turn.phase === "AWAIT_ANSWER" ? turn.action : null,
          }
        : null,
    question: question && {
      id: question.id,
      kind: question.kind,
      prompt: question.prompt,
      options: question.options,
      letters: question.letters,
      ...(question.clue ? { clue: question.clue } : {}),
      ...(question.review ? { review: true } : {}),
      ...(question.kind === "LISTEN" && question.audioText
        ? { audioText: question.audioText }
        : {}),
    },
    feedback: run.feedback,
  };
}
