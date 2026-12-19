import {
  resolveSurvivalV4Answer,
  type SurvivalV4Turn,
  type SurvivalV4TurnEffects,
} from "./survival-v4-combat.js";

const tuning = {
  emberInterval: [3, 2, 1],
  aftershockDamage: [0.25, 0.35, 0.45],
  energyInterval: [4, 3, 2],
  shieldAbsorption: [0.5, 0.75, 1],
  shieldBreakBonus: [0.2, 0.35, 0.5],
  techniqueBonus: [0.15, 0.25, 0.35],
  blockReward: [
    { interval: 2, energy: 1 },
    { interval: 1, energy: 1 },
    { interval: 1, energy: 2 },
  ],
  memoryEnergy: [1, 1, 2],
  memoryBonus: 0.2,
  echoDamage: [0.45, 0.6, 0.75],
  echo: { interval: 3, bonus: 0 },
  perfectEcho: { interval: 2, bonus: 0.15 },
  cloneDamage: [0.3, 0.4, 0.5],
  cloneCopies: 2,
  armyCopies: 3,
  fireSeal: [
    { attacks: 3, stacks: 1 },
    { attacks: 2, stacks: 1 },
    { attacks: 2, stacks: 2 },
  ],
  burningTargetBonus: [0.2, 0.3, 0.4],
  counterDamage: [0.35, 0.5, 0.7],
  burnBurstDamage: 0.8,
  fortressDamage: 0.8,
  stormDamage: 0.7,
  sealBonus: 1,
};

const percent = (value: number) => `${Math.round(value * 100)}%`;

export const survivalV4Upgrades = {
  C01: {
    title: "Tàn Lửa",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) =>
      `Gây 1 tầng Thiêu Đốt sau ${tuning.emberInterval[level - 1]} đòn Tấn Công chính thành công.`,
  },
  C02: {
    title: "Dư Chấn",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) =>
      `Mỗi 3 đòn Tấn Công chính thành công tạo một đòn phụ bằng ${percent(tuning.aftershockDamage[level - 1])} sát thương gốc.`,
  },
  C03: {
    title: "Tích Năng",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) =>
      `Mỗi ${tuning.energyInterval[level - 1]} câu đúng hồi 1 năng lượng.`,
  },
  C04: {
    title: "Khiên Chữ",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) =>
      `Mỗi 4 câu đúng tạo khiên hấp thụ sát thương bằng ${percent(tuning.shieldAbsorption[level - 1])} sát thương gốc.`,
  },
  C05: {
    title: "Bẻ Giáp",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) =>
      `Đòn Tấn Công chính gây thêm ${percent(tuning.shieldBreakBonus[level - 1])} sát thương lên khiên quái.`,
  },
  C06: {
    title: "Bút Pháp",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) =>
      `Sau mỗi chuỗi 3 câu đúng liên tiếp, đòn Tấn Công chính kế tiếp thêm ${percent(tuning.techniqueBonus[level - 1])} sát thương.`,
  },
  C07: {
    title: "Phòng Thủ Tỉnh Táo",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) => {
      const { interval, energy } = tuning.blockReward[level - 1];
      const frequency =
        interval === 1
          ? "mỗi hành động quái"
          : `mỗi ${interval} hành động quái`;
      return `Chặn thành công hồi ${energy} năng lượng, tối đa một lần ${frequency}.`;
    },
  },
  C08: {
    title: "Ký Ức Chuộc Lỗi",
    rarity: "COMMON",
    maxLevel: 3,
    description: (level: number) => {
      const reward = `Ôn đúng từ từng trả lời sai hồi ${tuning.memoryEnergy[level - 1]} năng lượng.`;
      return level === 1
        ? reward
        : `${reward} Đòn Tấn Công chính kế tiếp thêm ${percent(tuning.memoryBonus)} sát thương gốc.`;
    },
  },
  R01: {
    title: "Vọng Âm",
    rarity: "RARE",
    maxLevel: 3,
    description: (level: number, owned: { E03?: number }) => {
      const echo = owned.E03 ? tuning.perfectEcho : tuning.echo;
      return `Mỗi ${echo.interval} đòn Tấn Công chính tạo một đòn Vọng Âm bằng ${percent(tuning.echoDamage[level - 1] + echo.bonus)} sát thương gốc.`;
    },
  },
  R02: {
    title: "Phân Thân Ma Thuật",
    rarity: "RARE",
    maxLevel: 3,
    description: (level: number, owned: { E02?: number }) => {
      const copies = owned.E02 ? tuning.armyCopies : tuning.cloneCopies;
      return `Mỗi 3 câu đúng triệu hồi một phân thân sao chép ${copies} đòn Tấn Công chính kế tiếp. Mỗi bản sao gây ${percent(tuning.cloneDamage[level - 1])} sát thương gốc.`;
    },
  },
  R03: {
    title: "Hỏa Ấn",
    rarity: "RARE",
    maxLevel: 3,
    description: (level: number) => {
      const { attacks, stacks } = tuning.fireSeal[level - 1];
      return `Mỗi ${attacks} đòn Tấn Công chính thành công gây ${stacks} tầng Thiêu Đốt.`;
    },
  },
  R04: {
    title: "Thiêu Đốt Sâu",
    rarity: "RARE",
    maxLevel: 3,
    description: (level: number) =>
      `Đòn Tấn Công chính lên quái đang cháy gây thêm ${percent(tuning.burningTargetBonus[level - 1])} sát thương gốc.`,
  },
  R05: {
    title: "Phản Văn",
    rarity: "RARE",
    maxLevel: 3,
    description: (level: number) =>
      `Chặn được đòn quái thì phản kích bằng ${percent(tuning.counterDamage[level - 1])} sát thương gốc.`,
  },
  R06: {
    title: "Đổi Nhịp",
    rarity: "RARE",
    maxLevel: 1,
    description:
      "Thi triển Tấn Công và Đỡ Đòn ở hai lượt đúng liên tiếp để hồi 1 năng lượng. Hồi chiêu 3 lượt.",
  },
  R07: {
    title: "Bắt Bài",
    rarity: "RARE",
    maxLevel: 1,
    description:
      "Lần đầu mỗi trận Đỡ Đòn đúng và chặn sát thương từ đòn tấn công để hồi 1 năng lượng. Đòn Tấn Công chính kế tiếp mạnh thêm 20%.",
  },
  R08: {
    title: "Hồi Sinh Ký Tự",
    rarity: "RARE",
    maxLevel: 1,
    description: "Hồi 20% HP tối đa sau mỗi 3 trận thắng kể từ khi nhận.",
  },
  E01: {
    title: "Hỏa Kiếp",
    rarity: "EPIC",
    maxLevel: 1,
    description: `Kích nổ 3 tầng Thiêu Đốt, gây ${percent(tuning.burnBurstDamage)} sát thương gốc và tiêu thụ các tầng. Tối đa một lần mỗi đòn Tấn Công chính.`,
  },
  E02: {
    title: "Ảnh Quân",
    rarity: "EPIC",
    maxLevel: 1,
    description: `Phân thân sao chép ${tuning.armyCopies} đòn Tấn Công chính. Nếu đòn chính gây Thiêu Đốt, bản sao thêm 1 tầng.`,
  },
  E03: {
    title: "Vọng Âm Hoàn Hảo",
    rarity: "EPIC",
    maxLevel: 1,
    description: `Vọng Âm kích hoạt mỗi ${tuning.perfectEcho.interval} đòn Tấn Công chính và gây thêm ${percent(tuning.perfectEcho.bonus)} sát thương gốc.`,
  },
  E04: {
    title: "Pháo Đài Phản Kích",
    rarity: "EPIC",
    maxLevel: 1,
    description: `Lần chặn đòn đầu trong mỗi trận phản kích bằng ${percent(tuning.fortressDamage)} sát thương gốc và hồi 1 năng lượng.`,
  },
  E05: {
    title: "Bão Ký Tự",
    rarity: "EPIC",
    maxLevel: 1,
    description: `Mỗi 4 câu đúng chuẩn bị một đòn phụ bằng ${percent(tuning.stormDamage)} sát thương gốc cho đòn Tấn Công chính kế tiếp.`,
  },
  E06: {
    title: "Tam Ấn Khai Phóng",
    rarity: "EPIC",
    maxLevel: 1,
    description: `Đủ Chiến Ấn, Hộ Ấn và Tuệ Ấn sẽ cộng ${percent(tuning.sealBonus)} sát thương gốc và hồi 1 năng lượng ở đòn Tấn Công chính kế tiếp, một lần mỗi trận.`,
  },
} as const;

export type SurvivalV4UpgradeId = keyof typeof survivalV4Upgrades;
export type SurvivalV4UpgradeLevels = Partial<
  Record<SurvivalV4UpgradeId, number>
>;
export const survivalV4UpgradeIds = Object.keys(
  survivalV4Upgrades,
) as SurvivalV4UpgradeId[];

const draftSynergies: readonly [
  SurvivalV4UpgradeId,
  SurvivalV4UpgradeId,
  string,
][] = [
  ["C01", "R03", "Tích tầng Thiêu Đốt nhanh hơn"],
  ["C01", "R04", "Tấn Công mạnh hơn khi quái đang cháy"],
  ["R03", "R04", "Tấn Công mạnh hơn khi quái đang cháy"],
  ["C01", "E01", "Kích nổ khi đủ 3 tầng Thiêu Đốt"],
  ["R03", "E01", "Kích nổ khi đủ 3 tầng Thiêu Đốt"],
  ["R01", "R02", "Vọng Âm và phân thân có thể theo sau cùng một đòn chính"],
  [
    "R02",
    "E02",
    "Phân thân sao chép thêm một đòn chính và hiệu ứng Thiêu Đốt nếu đòn đó có gây cháy",
  ],
  ["R01", "E03", "Vọng Âm kích hoạt mỗi 2 đòn Tấn Công chính"],
  ["C04", "R05", "Khiên hấp thụ sát thương có thể kích hoạt phản kích"],
  ["C07", "R05", "Chặn đòn có thể vừa hồi năng lượng vừa phản kích"],
  ["C03", "R06", "Hồi năng lượng từ câu đúng và khi đổi kỹ năng đúng nhịp"],
  ["C06", "E05", "Câu đúng giúp cường hóa đòn chính và chuẩn bị đòn phụ"],
  [
    "R07",
    "E06",
    "Một lần đỡ đúng đòn quái có thể vừa kích hoạt Bắt Bài vừa tích Tuệ Ấn",
  ],
];

export function survivalV4DraftSynergies(
  candidate: SurvivalV4UpgradeId,
  owned: SurvivalV4UpgradeLevels,
) {
  return draftSynergies.flatMap(([first, second, effect]) => {
    const partner =
      candidate === first ? second : candidate === second ? first : null;
    if (!partner || !owned[partner]) return [];
    return [{ title: survivalV4Upgrades[partner].title, effect }];
  });
}

type AnswerTurn = Extract<SurvivalV4Turn, { phase: "AWAIT_ANSWER" }>;
type Counter = "C01" | "C02" | "C03" | "C04" | "R01" | "R02" | "R03" | "E05";
type QueuedHit = "C02" | "R01" | "R02" | "E05";

export interface SurvivalV4UpgradeProgress {
  counts: Partial<Record<Counter, number>>;
  streak: number;
  techniqueReady: boolean;
  stormReady: boolean;
  previousAction: AnswerTurn["action"] | null;
  nextSwapTurn: number;
  enemyActions: number;
  lastBlockReward: number;
  fortressUsed: boolean;
  recoveryWins: number;
  cloneCopies?: number;
  pendingHits?: QueuedHit[];
  memoryReady?: boolean;
  encounterStreak?: number;
  intentRead?: "READY" | "SPENT";
  seals?: { war: boolean; guard: boolean; wisdom: boolean; used: boolean };
}

export function newSurvivalV4UpgradeProgress(): SurvivalV4UpgradeProgress {
  return {
    counts: {},
    streak: 0,
    techniqueReady: false,
    stormReady: false,
    previousAction: null,
    nextSwapTurn: 0,
    enemyActions: 0,
    lastBlockReward: -1,
    fortressUsed: false,
    recoveryWins: 0,
  };
}

export function eligibleSurvivalV4Upgrades(
  levels: SurvivalV4UpgradeLevels,
  hasReview = false,
) {
  const hasBurn = Boolean(levels.C01 || levels.R03);
  const unlocked: Partial<Record<SurvivalV4UpgradeId, boolean>> = {
    C08: hasReview,
    R04: hasBurn,
    E01: hasBurn,
    E02: Boolean(levels.R02),
    E03: Boolean(levels.R01),
  };
  return survivalV4UpgradeIds.filter(
    (id) =>
      (levels[id] ?? 0) < survivalV4Upgrades[id].maxLevel &&
      (unlocked[id] ?? true),
  );
}

export function applySurvivalV4Upgrades(
  turn: AnswerTurn,
  correct: boolean,
  levels: SurvivalV4UpgradeLevels,
  previous: SurvivalV4UpgradeProgress,
  turnNumber: number,
  rewardMemory = false,
) {
  const progress = { ...previous, counts: { ...previous.counts } };
  const pending = [...(previous.pendingHits ?? [])];
  let cloneCopies = previous.cloneCopies ?? 0;
  const level = (id: SurvivalV4UpgradeId) => levels[id] ?? 0;
  const attack = correct && turn.action === "ATTACK";
  const parry =
    correct &&
    turn.action === "GUARD" &&
    turn.intent.kind === "ATTACK" &&
    turn.intent.guardedDamage < turn.intent.damage;
  const canReadIntent = !!level("R07") && parry && progress.intentRead == null;
  const useIntentRead =
    !!level("R07") && attack && progress.intentRead === "READY";
  const base = turn.rules.attackDamage;
  const seals = {
    war: false,
    guard: false,
    wisdom: false,
    used: false,
    ...previous.seals,
  };
  const releaseSeals =
    attack &&
    !!level("E06") &&
    !seals.used &&
    seals.war &&
    seals.guard &&
    seals.wisdom;
  const energy: NonNullable<SurvivalV4TurnEffects["energy"]> = [];
  const bonusHits: NonNullable<SurvivalV4TurnEffects["bonusHits"]> = [];
  const counters: NonNullable<SurvivalV4TurnEffects["bonusHits"]> = [];
  const blockEnergy: NonNullable<SurvivalV4TurnEffects["energy"]> = [];
  const effects: SurvivalV4TurnEffects = {
    energy,
    bonusHits,
    onBlock: { counters, energy: blockEnergy },
  };

  function ready(id: Counter, interval: number) {
    const count = (progress.counts[id] ?? 0) + 1;
    progress.counts[id] = count >= interval ? 0 : count;
    return count >= interval;
  }

  if (attack) {
    let multiplier = 1;
    if (progress.techniqueReady && level("C06")) {
      multiplier += tuning.techniqueBonus[level("C06") - 1];
      progress.techniqueReady = false;
    }
    if (progress.memoryReady && level("C08") >= 2) {
      multiplier += tuning.memoryBonus;
      progress.memoryReady = false;
    }
    if (useIntentRead) {
      multiplier += 0.2;
      progress.intentRead = "SPENT";
    }
    if (releaseSeals) {
      multiplier += tuning.sealBonus;
      energy.push({ upgradeId: "E06", amount: 1 });
      seals.used = true;
    }
    if (level("R04") && turn.combat.burnStacks) {
      multiplier += tuning.burningTargetBonus[level("R04") - 1];
    }
    effects.attackMultiplier = multiplier;
    const burn: NonNullable<SurvivalV4TurnEffects["burn"]> = [];
    if (level("C01") && ready("C01", tuning.emberInterval[level("C01") - 1])) {
      burn.push({ upgradeId: "C01", stacks: 1 });
    }
    const fireSeal = tuning.fireSeal[level("R03") - 1];
    if (fireSeal && ready("R03", fireSeal.attacks)) {
      burn.push({ upgradeId: "R03", stacks: fireSeal.stacks });
    }
    effects.burn = burn;
    if (level("E01")) effects.burstDamage = base * tuning.burnBurstDamage;
    if (level("C05"))
      effects.shieldMultiplier = 1 + tuning.shieldBreakBonus[level("C05") - 1];
    if (level("C02") && ready("C02", 3) && !pending.includes("C02"))
      pending.push("C02");
    const echo = level("E03") ? tuning.perfectEcho : tuning.echo;
    if (level("R01") && ready("R01", echo.interval) && !pending.includes("R01"))
      pending.push("R01");
    if (level("R02") && cloneCopies && !pending.includes("R02"))
      pending.push("R02");
    if (progress.stormReady && level("E05")) {
      if (!pending.includes("E05")) pending.push("E05");
      progress.stormReady = false;
    }
    for (const id of pending.slice(0, 3)) {
      switch (id) {
        case "C02":
          bonusHits.push({
            upgradeId: id,
            amount: base * tuning.aftershockDamage[level(id) - 1],
          });
          break;
        case "R01":
          bonusHits.push({
            upgradeId: level("E03") ? "E03" : id,
            amount: base * (tuning.echoDamage[level(id) - 1] + echo.bonus),
          });
          break;
        case "R02":
          bonusHits.push({
            upgradeId: level("E02") ? "E02" : id,
            amount: base * tuning.cloneDamage[level(id) - 1],
            copiedBurn: level("E02") && burn.length ? 1 : 0,
          });
          break;
        case "E05":
          bonusHits.push({ upgradeId: id, amount: base * tuning.stormDamage });
          break;
      }
    }
  }

  if (correct) {
    if (rewardMemory && level("C08")) {
      energy.push({
        upgradeId: "C08",
        amount: tuning.memoryEnergy[level("C08") - 1],
      });
      if (level("C08") >= 2) progress.memoryReady = true;
    }
    if (level("C03") && ready("C03", tuning.energyInterval[level("C03") - 1])) {
      energy.push({ upgradeId: "C03", amount: 1 });
    }
    if (level("C04") && ready("C04", 4)) {
      effects.shield = {
        upgradeId: "C04",
        amount: base * tuning.shieldAbsorption[level("C04") - 1],
      };
    }
    if (
      level("R06") &&
      progress.previousAction &&
      progress.previousAction !== turn.action &&
      turnNumber >= progress.nextSwapTurn
    ) {
      energy.push({ upgradeId: "R06", amount: 1 });
      progress.nextSwapTurn = turnNumber + 3;
    }
    if (level("E05") && ready("E05", 4)) progress.stormReady = true;
    if (level("R02"))
      progress.counts.R02 = Math.min(3, (progress.counts.R02 ?? 0) + 1);
  }

  progress.previousAction = correct ? turn.action : null;
  progress.streak = correct ? progress.streak + 1 : 0;
  if (correct && level("C06") && progress.streak % 3 === 0)
    progress.techniqueReady = true;

  const enemyAction = progress.enemyActions + 1;
  const blockReward = tuning.blockReward[level("C07") - 1];
  const canRewardBlock =
    blockReward &&
    (progress.lastBlockReward < 0 ||
      enemyAction - progress.lastBlockReward >= blockReward.interval);
  const canUseFortress = level("E04") && !progress.fortressUsed;
  if (canRewardBlock)
    blockEnergy.push({ upgradeId: "C07", amount: blockReward.energy });
  if (level("R05"))
    counters.push({
      upgradeId: "R05",
      amount: base * tuning.counterDamage[level("R05") - 1],
    });
  if (canUseFortress) {
    blockEnergy.push({ upgradeId: "E04", amount: 1 });
    counters.push({ upgradeId: "E04", amount: base * tuning.fortressDamage });
  }
  if (canReadIntent) blockEnergy.push({ upgradeId: "R07", amount: 1 });

  const result = resolveSurvivalV4Answer(
    turn,
    turn.questionId,
    correct,
    effects,
  );
  const block = result.events.findIndex(
    (event) => event.type === "BlockSuccess",
  );
  if (canReadIntent && block >= 0 && result.combat.heroHp > 0) {
    progress.intentRead = "READY";
    result.events.splice(block + 1, 0, {
      type: "IntentRead",
      upgradeId: "R07",
    });
  }
  if (useIntentRead) {
    const strike = result.events.findIndex(
      (event) => event.type === "MainAttackSuccess",
    );
    result.events.splice(strike + 1, 0, {
      type: "IntentReadAttack",
      upgradeId: "R07",
    });
  }
  if (level("E06")) {
    progress.encounterStreak = correct
      ? (previous.encounterStreak ?? 0) + 1
      : 0;
    seals.war ||= result.events.some(
      (event) => event.type === "MainAttackSuccess",
    );
    seals.guard ||= result.events.some(
      (event) => event.type === "GuardCastSuccess",
    );
    seals.wisdom ||= (parry && block >= 0) || progress.encounterStreak >= 3;
    progress.seals = seals;
    if (releaseSeals) {
      const strike = result.events.findIndex(
        (event) => event.type === "MainAttackSuccess",
      );
      result.events.splice(strike + 1, 0, {
        type: "SealReleased",
        upgradeId: "E06",
      });
    }
  }
  const emitted = result.events.flatMap((event) =>
    event.type === "BonusHit" ? [event.upgradeId] : [],
  );
  if (emitted.includes("R02") || emitted.includes("E02")) cloneCopies--;
  if (
    correct &&
    level("R02") &&
    result.outcome === "ONGOING" &&
    !cloneCopies &&
    progress.counts.R02 === 3
  ) {
    cloneCopies = level("E02") ? tuning.armyCopies : tuning.cloneCopies;
    progress.counts.R02 = 0;
    result.events.splice(result.events.length - 1, 0, {
      type: "CloneSummoned",
      upgradeId: level("E02") ? "E02" : "R02",
      copies: cloneCopies,
    });
  }
  progress.cloneCopies = result.outcome === "ONGOING" ? cloneCopies : 0;
  progress.pendingHits =
    result.outcome === "ONGOING" ? pending.slice(emitted.length) : [];
  if (result.events.some((event) => event.type === "EnemyIntentResolve"))
    progress.enemyActions = enemyAction;
  if (result.combat.heroHp > 0 && block >= 0) {
    if (canRewardBlock) progress.lastBlockReward = enemyAction;
    if (canUseFortress) progress.fortressUsed = true;
  }
  if (
    result.outcome === "VICTORY" &&
    level("R08") &&
    ++progress.recoveryWins >= 3
  ) {
    progress.recoveryWins = 0;
    const { heroMaxHp, heroHp } = result.combat;
    const amount = Math.min(heroMaxHp - heroHp, heroMaxHp * 0.2);
    if (amount > 0) {
      result.combat.heroHp += amount;
      result.events.push({ type: "HpRestored", upgradeId: "R08", amount });
    }
  }
  return { result, progress };
}
