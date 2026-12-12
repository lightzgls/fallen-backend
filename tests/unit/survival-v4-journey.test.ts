import { expect, it } from "vitest";
import {
  answerSurvivalV4Run,
  beginSurvivalV4Encounter,
  chooseSurvivalV4Rest,
  chooseSurvivalV4Upgrade,
  newSurvivalV4Run,
  rerollSurvivalV4Draft,
  survivalV4Encounters,
  survivalV4View,
  type SurvivalV4Run,
} from "../../functions/src/domain/survival-v4-journey.js";
import {
  survivalV4UpgradeIds,
  survivalV4Upgrades,
  type SurvivalV4UpgradeId,
} from "../../functions/src/domain/survival-v4-upgrades.js";
import {
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
} from "../../functions/src/domain/survival-v4-combat.js";
import {
  gradeSurvivalV4Question,
  nextSurvivalV4Question,
  questionOrder,
  recordKind,
  type QuestionBag,
  survivalV4QuestionKinds,
  survivalV4SenseKey,
  type SurvivalV4VocabularyBand,
} from "../../functions/src/domain/survival-v4-questions.js";
import type { SourceWord } from "../../functions/src/domain/dictionary/source.js";

const bank: SourceWord[] = ["book", "apple", "river", "music", "brave"].map(
  (wordId, index) => ({
    wordId,
    wordVersion: 1,
    word: {
      spelling: wordId,
      meanings: [
        {
          id: "sense",
          text: `Nghĩa ${index}`,
          example: `Sentence ${index} uses the word ${wordId}.`,
        },
      ],
    },
  }),
);

function answerCorrectly(
  run: SurvivalV4Run,
  action: "ATTACK" | "GUARD" = "ATTACK",
) {
  const question = nextSurvivalV4Question(
    { words: bank },
    run.seed,
    run.answers,
    run.wins,
    run.recent,
  );
  const turn = issueSurvivalV4Question(
    chooseSurvivalV4Action(run.turn!, action),
    question.id,
  );
  const choice =
    question.kind === "SPELLING" ? question.solution : question.correctChoice;
  return answerSurvivalV4Run({ ...run, question, turn }, question.id, choice);
}

it("shows the preceding arena behind a draft when the next encounter changes stages", () => {
  const initial = newSurvivalV4Run("draft-backdrop", "seed");
  expect(survivalV4View(initial).draft?.background).toBe("FOREST");
  const crossing = survivalV4View({ ...initial, wins: 6 });
  expect(crossing.encounter.background).toBe("BEACH");
  expect(crossing.draft?.background).toBe("CAVE");
});

it("shows draft interactions only when a compatible upgrade is owned", () => {
  const initial = newSurvivalV4Run("synergies", "seed");
  const run: SurvivalV4Run = {
    ...initial,
    wins: 6,
    upgraded: { C01: 1, R02: 2, C07: 1 },
    draft: { quality: "HIGH", revision: 0, options: ["R02", "R05", "R06"] },
  };
  const { draft } = survivalV4View(run);
  expect(draft?.options).toMatchObject([
    { id: "R02", level: 3, synergies: [] },
    { id: "R05", level: 1, synergies: [{ title: "Phòng Thủ Tỉnh Táo" }] },
    { id: "R06", level: 1, synergies: [] },
  ]);
  const epic = survivalV4View({
    ...run,
    draft: { quality: "HIGH", revision: 0, options: ["E01", "E04", "E05"] },
  });
  expect(epic.draft?.options[0].synergies).toMatchObject([
    { title: "Tàn Lửa" },
  ]);
  const afterPick = survivalV4View(chooseSurvivalV4Upgrade(run, "R02"));
  expect(afterPick.draft).toBeNull();
  expect(afterPick.upgrades).toContainEqual(
    expect.objectContaining({ id: "R02", level: 3 }),
  );
});

it("describes the current and proposed levels using active epic combinations", () => {
  const run: SurvivalV4Run = {
    ...newSurvivalV4Run("draft-level-description", "seed"),
    upgraded: { C07: 1, R01: 1, E03: 1, R02: 2, E02: 1 },
    draft: { quality: "HIGH", revision: 0, options: ["R01", "R02", "R03"] },
  };
  const { upgrades, draft } = survivalV4View(run);
  expect(upgrades.find(({ id }) => id === "C07")?.description).toContain(
    "mỗi 2 hành động quái",
  );
  const common = survivalV4View({
    ...run,
    draft: { quality: "HIGH", revision: 0, options: ["C07", "C01", "C02"] },
  });
  expect(common.draft?.options[0]).toMatchObject({
    id: "C07",
    level: 2,
    description: expect.stringContaining("mỗi hành động quái"),
  });
  expect(draft?.options).toMatchObject([
    {
      id: "R01",
      level: 2,
      description: expect.stringContaining(
        "Mỗi 2 đòn Tấn Công chính tạo một đòn Vọng Âm bằng 75%",
      ),
    },
    {
      id: "R02",
      level: 3,
      description: expect.stringContaining(
        "sao chép 3 đòn Tấn Công chính kế tiếp. Mỗi bản sao gây 50%",
      ),
    },
    { id: "R03", level: 1 },
  ]);
});

it.each([
  { seed: "seed", legacy: true, alternate: false },
  { seed: "intent-b", legacy: false, alternate: false },
  { seed: "seed", legacy: false, alternate: true },
])(
  "preserves the charged strike and previews the Boss intents: %j",
  ({ seed, legacy, alternate }) => {
    const initial = newSurvivalV4Run("boss-intents", seed);
    if (legacy) delete initial.intentOrderVersion;
    let run = beginSurvivalV4Encounter({ ...initial, wins: 11, draft: null });
    const shield = { intent: "SHIELD", intentAmount: 12 };
    const drain = { intent: "DRAIN", intentAmount: 2 };
    const previews = [
      { intent: "CHARGE", chargePreview: { damage: 30, guardedDamage: 10 } },
      { intent: "ATTACK", intentDamage: 30, guardedDamage: 10 },
      alternate ? drain : shield,
      { intent: "ATTACK", intentDamage: 15, guardedDamage: 5 },
      alternate ? shield : drain,
      { intent: "REST", intentAmount: 4 },
    ];
    for (const [step, expected] of previews.entries()) {
      const combat = survivalV4View(run).combat;
      expect(combat).toMatchObject(expected);
      if (expected.intent !== "CHARGE")
        expect(combat).not.toHaveProperty("chargePreview");
      if (step < previews.length - 1) {
        run = answerCorrectly(
          run,
          step === 1 || step === 3 ? "GUARD" : "ATTACK",
        );
      }
    }
  },
);

it.each([
  ["intent-b", "SHIELD", "DRAIN"],
  ["intent-a", "DRAIN", "SHIELD"],
])(
  "uses the same Elite sequence after restoring seed %s",
  (seed, first, second) => {
    const initial = newSurvivalV4Run("elite-intents", seed);
    const battle = beginSurvivalV4Encounter({
      ...initial,
      wins: 2,
      draft: null,
    });
    expect(battle.turn?.intent).toMatchObject({ kind: "ATTACK" });
    const inProgress = answerCorrectly(battle, "GUARD");
    expect(inProgress.turn?.intent).toMatchObject({ kind: first });
    const restored = structuredClone(inProgress);
    const next = answerCorrectly(restored);
    expect(next.turn?.intent).toMatchObject({ kind: second });
    expect(next).toEqual(answerCorrectly(inProgress));
  },
);

it("can finish the narrow sage build by guarding the announced attacks", () => {
  const priorities: SurvivalV4UpgradeId[] = ["C03", "C08", "R06", "E06", "R08"];
  const guards = new Set(["10/3", "11/1", "12/2", "12/4"]);
  let run = newSurvivalV4Run("sample-75", "balance-75");
  for (let step = 0; step < 160 && run.status !== "WON"; step++) {
    if (run.status === "CHECKPOINT") {
      const options = run.draft?.options;
      if (options) {
        const pick =
          priorities.find((id) => options.includes(id)) ?? options[0];
        run = chooseSurvivalV4Upgrade(run, pick);
      }
      if (run.rest) {
        run = chooseSurvivalV4Rest(
          run,
          run.heroHp < 100 ? "HEAL" : run.tokens < 2 ? "TOKEN" : "PASS",
        );
      }
      run = beginSurvivalV4Encounter(run);
    } else {
      expect(run.status).toBe("BATTLE");
      const guard = guards.delete(`${run.wins + 1}/${run.encounterTurns + 1}`);
      if (guard) expect(run.turn?.intent.kind).toBe("ATTACK");
      run = answerCorrectly(run, guard ? "GUARD" : "ATTACK");
    }
  }
  expect(guards.size).toBe(0);
  expect(run).toMatchObject({
    status: "WON",
    wins: 12,
    heroHp: 41,
    answers: 35,
    correct: 35,
    upgraded: { C05: 1, C03: 3 },
  });
  expect(
    Object.values(run.upgraded).reduce((sum, level) => sum + level, 0),
  ).toBe(6);
});

it("follows all confirmed models, six drafts and three rests through the Boss", () => {
  let run = newSurvivalV4Run("run", "seed");
  const encounters = [];
  const drafts = [];
  const rests = [];
  let bonusHits = 0;
  for (let command = 0; command < 200 && run.status !== "WON"; command++) {
    expect(run.status).not.toBe("LOST");
    if (run.status === "CHECKPOINT") {
      if (run.draft) {
        drafts.push([run.wins, run.draft.quality]);
        expect(run.draft.options).toHaveLength(3);
        expect(
          new Set(run.draft.options.map((id) => survivalV4Upgrades[id].rarity))
            .size,
        ).toBe(1);
        const option = [
          "R08",
          "C04",
          "E03",
          "R01",
          "C02",
          "E05",
          "C06",
          "R05",
          "E04",
          "C03",
          "C07",
          "C05",
          "R06",
        ].find((id) => run.draft?.options.some((item) => item === id));
        run = chooseSurvivalV4Upgrade(
          run,
          survivalV4UpgradeIds.find((id) => id === option) ??
            run.draft.options[0],
        );
      }
      if (run.rest) {
        rests.push(run.wins);
        run = chooseSurvivalV4Rest(run, run.heroHp < 100 ? "HEAL" : "TOKEN");
      }
      const { heroHp, energy, upgraded } = run;
      encounters.push(survivalV4View(run).encounter.enemy);
      run = beginSurvivalV4Encounter(run);
      expect(run.turn?.combat).toMatchObject({
        heroHp,
        energy,
        enemyShieldHp: 0,
      });
      expect(run.upgraded).toEqual(upgraded);
    } else {
      run = answerCorrectly(run);
      bonusHits += run.feedback!.events.filter(
        (event) => event.type === "BonusHit",
      ).length;
    }
  }

  expect(run).toMatchObject({
    status: "WON",
    wins: 12,
    draft: null,
    rest: false,
  });
  expect(run.answers).toBe(run.correct);
  expect(bonusHits).toBeGreaterThan(0);
  expect(encounters).toEqual(survivalV4Encounters.map(({ enemy }) => enemy));
  expect(encounters.at(-1)).toBe("FIRE_WORM");
  expect(drafts).toEqual([
    [0, "STANDARD"],
    [2, "STANDARD"],
    [4, "STANDARD"],
    [6, "HIGH"],
    [8, "STANDARD"],
    [10, "STANDARD"],
  ]);
  expect(rests).toEqual([3, 6, 9]);
});

it("requires the opening upgrade and rejects unrelated vocabulary when history is empty", () => {
  const run = newSurvivalV4Run("run", "seed");
  expect(() => beginSurvivalV4Encounter(run)).toThrow("CONFLICT");
  expect(() =>
    nextSurvivalV4Question({ words: [] }, run.seed, 0, 0, []),
  ).toThrow("Hãy học thêm từ");
});

it("replaces the entire affordable draft while preserving the chosen build", () => {
  const initial = newSurvivalV4Run("draft", "reroll");
  const run = { ...initial, tokens: 1, heroHp: 78 };
  expect(() => rerollSurvivalV4Draft(initial)).toThrow("CONFLICT");
  const rerolled = rerollSurvivalV4Draft(run);
  expect(rerolled).toMatchObject({
    tokens: 0,
    heroHp: 78,
    upgraded: run.upgraded,
  });
  expect(rerolled.draft?.revision).toBe(run.draft!.revision + 1);
  expect(new Set(rerolled.draft?.options).size).toBe(3);
  expect(
    rerolled.draft?.options.map((id) => survivalV4Upgrades[id].rarity),
  ).toEqual(run.draft!.options.map((id) => survivalV4Upgrades[id].rarity));
  expect(
    rerolled.draft?.options.some((id) => run.draft!.options.includes(id)),
  ).toBe(false);
  expect(() => rerollSurvivalV4Draft(rerolled)).toThrow("CONFLICT");
});

it("restores older mixed drafts as stable single-tier choices and validates the displayed options", () => {
  const legacy: SurvivalV4Run = {
    ...newSurvivalV4Run("mixed-draft", "seed"),
    wins: 6,
    upgraded: { E04: 1, E05: 1 },
    draft: { quality: "HIGH", revision: 1, options: ["C01", "R01", "E06"] },
  };
  const options = survivalV4View(legacy).draft!.options;
  expect(options).toHaveLength(3);
  expect(new Set(options.map(({ rarity }) => rarity)).size).toBe(1);
  expect(options.every(({ rarity }) => rarity !== "EPIC")).toBe(true);
  expect(survivalV4View(structuredClone(legacy)).draft?.options).toEqual(
    options,
  );
  expect(() => chooseSurvivalV4Upgrade(legacy, "E06")).toThrow("CONFLICT");
  expect(
    chooseSurvivalV4Upgrade(legacy, options[0].id).upgraded[options[0].id],
  ).toBe(1);
});

it("retains the tier when only one new card is available and protects tickets when it is exhausted", () => {
  const run: SurvivalV4Run = {
    ...newSurvivalV4Run("limited-reroll", "seed"),
    wins: 6,
    tokens: 2,
    upgraded: { C01: 1 },
    draft: { quality: "HIGH", revision: 0, options: ["E01", "E04", "E05"] },
  };
  const result = rerollSurvivalV4Draft(run);
  expect(result.tokens).toBe(1);
  expect(result.draft?.options[0]).toBe("E06");
  expect(result.draft?.options).toHaveLength(3);
  expect(
    result.draft?.options.every(
      (id) => survivalV4Upgrades[id].rarity === "EPIC",
    ),
  ).toBe(true);

  const allEpic: SurvivalV4Run = {
    ...run,
    upgraded: {},
    draft: { quality: "HIGH", revision: 0, options: ["E04", "E05", "E06"] },
  };
  expect(survivalV4View(allEpic).draft?.canReroll).toBe(false);
  expect(() => rerollSurvivalV4Draft(allEpic)).toThrow(
    "Đã xem hết nâng cấp cùng độ hiếm.",
  );
  expect(allEpic.tokens).toBe(2);
});

it("allows one rest choice, caps HP and tickets, and lets a fully stocked player continue", () => {
  const initial = newSurvivalV4Run("rest", "fixture");
  const run = { ...initial, draft: null, rest: true, heroHp: 67, tokens: 1 };
  expect(survivalV4View(run).restRewards).toEqual({
    healedHp: 87,
    ticketsAfter: 2,
    maxTickets: 2,
  });
  expect(chooseSurvivalV4Rest(run, "HEAL")).toMatchObject({
    heroHp: 87,
    tokens: 1,
    rest: false,
  });
  expect(chooseSurvivalV4Rest({ ...run, heroHp: 94 }, "HEAL").heroHp).toBe(100);
  const earned = chooseSurvivalV4Rest(run, "TOKEN");
  expect(earned).toMatchObject({ heroHp: 67, tokens: 2, rest: false });
  expect(survivalV4View(earned).restRewards).toBeNull();
  expect(() => chooseSurvivalV4Rest(earned, "TOKEN")).toThrow("CONFLICT");
  expect(() => chooseSurvivalV4Rest(run, "PASS")).toThrow("VALIDATION_FAILED");
  const full = { ...run, heroHp: 100, tokens: 2 };
  expect(() => chooseSurvivalV4Rest(full, "HEAL")).toThrow("VALIDATION_FAILED");
  expect(() => chooseSurvivalV4Rest(full, "TOKEN")).toThrow(
    "VALIDATION_FAILED",
  );
  const passed = chooseSurvivalV4Rest(full, "PASS");
  expect(passed).toEqual({ ...full, rest: false });
  expect(beginSurvivalV4Encounter(passed).status).toBe("BATTLE");
});

it("keeps the full solution, lexical identity and answer index server-side", () => {
  const initial = newSurvivalV4Run("run", "seed");
  const run = beginSurvivalV4Encounter(
    chooseSurvivalV4Upgrade(initial, initial.draft!.options[0]),
  );
  const question = nextSurvivalV4Question({ words: bank }, run.seed, 0, 0, []);
  const state = survivalV4View({
    ...run,
    question,
    turn: issueSurvivalV4Question(
      chooseSurvivalV4Action(run.turn!, "ATTACK"),
      question.id,
    ),
  });
  expect(state.question).toEqual({
    id: question.id,
    kind: question.kind,
    prompt: question.prompt,
    options: question.options,
    letters: [],
  });
  expect(state.feedback).toBeNull();
  expect(state).not.toHaveProperty("seed");
});

it("falls back to spelling a known word when there are too few distinct choices", () => {
  const question = nextSurvivalV4Question(
    { words: [bank[0]] },
    "run",
    0,
    0,
    [],
  );
  expect(question).toMatchObject({
    kind: "SPELLING",
    wordId: bank[0].wordId,
    options: [],
  });
  expect(question.letters.sort().join("")).toBe(
    [...bank[0].wordId].sort().join(""),
  );
});

it("offers a spaced review only for a matching recorded sense and uses a different question kind", () => {
  const past = {
    wordId: bank[0].wordId,
    senseId: "sense",
    kind: "MEANING" as const,
    eligibleAfter: 4,
  };
  const vocabulary = {
    words: bank,
    speech: new Map([[past.wordId, past.wordId]]),
  };
  expect(
    nextSurvivalV4Question(vocabulary, "seed", 1, 0, [], [past]).review,
  ).toBeUndefined();
  expect(
    nextSurvivalV4Question(vocabulary, "seed", 5, 0, [], [past]),
  ).toMatchObject({
    wordId: past.wordId,
    senseId: past.senseId,
    review: true,
  });
  expect(
    nextSurvivalV4Question(vocabulary, "seed", 5, 0, [], [past]).kind,
  ).not.toBe(past.kind);
  expect(
    nextSurvivalV4Question(
      vocabulary,
      "seed",
      5,
      0,
      [],
      [{ ...past, senseId: "unrelated" }],
    ).review,
  ).toBeUndefined();
});

it("can revisit the same spelling format after a longer gap when the bank has one word", () => {
  const past = {
    wordId: bank[0].wordId,
    senseId: "sense",
    kind: "SPELLING" as const,
    eligibleAfter: 4,
  };
  const vocabulary = { words: [bank[0]] };
  expect(
    nextSurvivalV4Question(vocabulary, "seed", 4, 0, [], [past]).review,
  ).toBeUndefined();
  expect(
    nextSurvivalV4Question(vocabulary, "seed", 7, 0, [], [past]),
  ).toMatchObject({ review: true, kind: "SPELLING" });
});

it("keeps both modes playable without speech or synonym data and resumes the same schedule", () => {
  for (const endless of [true, false]) {
    let bag: QuestionBag | undefined;
    const kinds = new Set<string>();
    for (let n = 0; n < 12; n++) {
      const order = questionOrder("offline", n, 0, bag);
      expect(questionOrder("offline", n, 0, structuredClone(bag))).toEqual(
        order,
      );
      const q = nextSurvivalV4Question(
        { words: bank },
        "offline",
        n,
        0,
        [],
        [],
        endless,
        order,
      );
      kinds.add(q.kind);
      bag = recordKind(bag, q.kind, 0);
    }
    expect(kinds).toEqual(new Set(["MEANING", "WORD", "SPELLING", "BLANK"]));
    expect(bag?.answered).toEqual([]);
  }
});

it("builds six question kinds with published relationships and playable speech", () => {
  const words = [
    ...bank,
    {
      wordId: "bold",
      wordVersion: 1,
      word: {
        spelling: "bold",
        meanings: [{ id: "sense-bold", text: "Mạnh dạn" }],
      },
    },
    {
      wordId: "courageous",
      wordVersion: 1,
      word: {
        spelling: "courageous",
        meanings: [{ id: "sense-courageous", text: "Có dũng khí" }],
      },
    },
  ];
  const vocabulary = {
    words,
    synonyms: new Map([
      [
        survivalV4SenseKey({ wordId: "brave", senseId: "sense" }),
        [
          survivalV4SenseKey({ wordId: "bold", senseId: "sense-bold" }),
          survivalV4SenseKey({
            wordId: "courageous",
            senseId: "sense-courageous",
          }),
        ],
      ],
    ]),
    speech: new Map([["book", "book"]]),
  };
  for (const endless of [true, false]) {
    let bag: QuestionBag | undefined;
    for (const [stage, wins] of [0, 4, 10].entries()) {
      const counts = {
        MEANING: 0,
        WORD: 0,
        SYNONYM: 0,
        BLANK: 0,
        LISTEN: 0,
        SPELLING: 0,
      };
      let recent: string[] = [];
      for (let n = 0; n < 12; n++) {
        const seq = 12 * stage + n;
        const order = questionOrder("fixed", seq, wins + n, bag);
        const q = nextSurvivalV4Question(
          vocabulary,
          "fixed",
          seq,
          wins + n,
          recent,
          [],
          endless,
          order,
        );
        expect(q.kind).not.toBe(bag?.last);
        counts[q.kind]++;
        recent = [q.wordId, ...recent].slice(0, 5);
        bag = recordKind(bag, q.kind, wins + n);
      }
      expect(Object.values(counts)).toEqual(
        [
          [3, 2, 1, 2, 2, 2],
          [2, 2, 2, 2, 2, 2],
          [1, 1, 3, 3, 2, 2],
        ][stage],
      );
      expect(bag?.answered).toEqual([]);
    }
  }
  const questions = Array.from({ length: 256 }, (_, index) =>
    nextSurvivalV4Question(vocabulary, "fixed", index, 0, []),
  );
  expect(new Set(questions.map(({ kind }) => kind))).toEqual(
    new Set(["MEANING", "WORD", "BLANK", "SPELLING", "SYNONYM", "LISTEN"]),
  );
  const near = questions.find(({ kind }) => kind === "SYNONYM")!;
  expect(near).toMatchObject({
    wordId: "brave",
    kind: "SYNONYM",
    solution: "bold",
  });
  expect(near.prompt).toContain("brave");
  expect(near.options).not.toContain("brave");
  expect(near.options).not.toContain("courageous");
  expect(gradeSurvivalV4Question(near, near.correctChoice)).toBe(true);
  expect(gradeSurvivalV4Question(near, (near.correctChoice + 1) % 4)).toBe(
    false,
  );
  expect(questions.find(({ kind }) => kind === "LISTEN")).toMatchObject({
    kind: "LISTEN",
    prompt: "",
    audioText: "book",
  });
  const listeningIndex = questions.findIndex(({ kind }) => kind === "LISTEN");
  expect(
    nextSurvivalV4Question({ words }, "fixed", listeningIndex, 0, []).kind,
  ).not.toBe("LISTEN");
  const synonymIndex = questions.findIndex(({ kind }) => kind === "SYNONYM");
  expect(
    nextSurvivalV4Question({ words }, "fixed", synonymIndex, 0, []).kind,
  ).not.toBe("SYNONYM");
});

it("excludes other senses of the prompt and known synonyms from synonym options", () => {
  const bright = {
    wordId: "bright",
    wordVersion: 1,
    word: {
      spelling: "bright",
      meanings: [
        { id: "smart", text: "sáng dạ" },
        { id: "light", text: "rực sáng" },
      ],
    },
  };
  const clever = {
    wordId: "clever",
    wordVersion: 1,
    word: {
      spelling: "clever",
      meanings: [
        { id: "smart", text: "lanh lợi" },
        { id: "design", text: "khéo léo" },
      ],
    },
  };
  const intelligent = {
    wordId: "intelligent",
    wordVersion: 1,
    word: {
      spelling: "intelligent",
      meanings: [{ id: "smart", text: "thông minh" }],
    },
  };
  const key = (wordId: string) =>
    survivalV4SenseKey({ wordId, senseId: "smart" });
  const vocabulary = {
    words: [
      { ...bright, entry: { focusMeaningId: "smart" } },
      { ...bright, entry: { focusMeaningId: "light" } },
      intelligent,
      { ...clever, entry: { focusMeaningId: "design" } },
      { ...clever, entry: { focusMeaningId: "smart" } },
      ...bank.slice(0, 3),
    ],
    synonyms: new Map([[key("bright"), [key("intelligent"), key("clever")]]]),
  };
  const seed = Array.from(
    { length: 100 },
    (_, index) => `synonym-${index}`,
  ).find(
    (candidate) => survivalV4QuestionKinds(candidate, 0, 0)[0] === "SYNONYM",
  )!;
  const question = nextSurvivalV4Question(vocabulary, seed, 0, 0, []);
  expect(question).toMatchObject({
    kind: "SYNONYM",
    prompt: "bright · sáng dạ",
    solution: "intelligent",
  });
  expect(new Set(question.options)).toEqual(
    new Set(["intelligent", "book", "apple", "river"]),
  );
  expect(gradeSurvivalV4Question(question, question.correctChoice)).toBe(true);
  const fewerWords = { ...vocabulary, words: vocabulary.words.slice(0, -1) };
  expect(nextSurvivalV4Question(fewerWords, seed, 0, 0, []).kind).not.toBe(
    "SYNONYM",
  );
});

it("drops homophones from listening and uses another format when fewer than four choices remain", () => {
  const homophones = [
    ["night", "ban đêm", "/naɪt/"],
    ["knight", "hiệp sĩ", "[ naɪt ]"],
  ].map(([spelling, text, phonetic]) => ({
    wordId: spelling,
    wordVersion: 1,
    word: { spelling, phonetic, meanings: [{ id: "sense", text }] },
  }));
  const speech = new Map([["night", "night"]]);
  const seed = Array.from(
    { length: 100 },
    (_, index) => `listen-${index}`,
  ).find(
    (candidate) => survivalV4QuestionKinds(candidate, 0, 0)[0] === "LISTEN",
  )!;
  const withOptions = nextSurvivalV4Question(
    { words: [...homophones, ...bank.slice(0, 3)], speech },
    seed,
    0,
    0,
    [],
  );
  expect(withOptions).toMatchObject({ kind: "LISTEN", audioText: "night" });
  expect(new Set(withOptions.options)).toEqual(
    new Set(["night", "book", "apple", "river"]),
  );
  expect(gradeSurvivalV4Question(withOptions, withOptions.correctChoice)).toBe(
    true,
  );

  const withFewOptions = nextSurvivalV4Question(
    { words: [...homophones, ...bank.slice(0, 2)], speech },
    seed,
    0,
    0,
    [],
  );
  expect(withFewOptions.kind).not.toBe("LISTEN");
  expect(withFewOptions.audioText).toBeUndefined();
});

it("drops a word-selection prompt that contains the exact answer", () => {
  const book = {
    ...bank[0],
    word: {
      spelling: "book",
      meanings: [{ id: "sense", text: "đặt chỗ (book)" }],
    },
  };
  const seed = Array.from({ length: 100 }, (_, index) => `word-${index}`).find(
    (candidate) => survivalV4QuestionKinds(candidate, 0, 0)[0] === "WORD",
  )!;
  const question = nextSurvivalV4Question(
    { words: [book, ...bank.slice(1)] },
    seed,
    0,
    0,
    [],
  );
  expect(question.kind).toBe("WORD");
  expect(question.wordId).not.toBe("book");
  expect(question.prompt).not.toContain("book");
});

it("uses only one answer per word and displays context for each known meaning", () => {
  const meanings = [
    { id: "volume", text: "cuốn sách", example: "The book is on the desk." },
    { id: "reserve", text: "đặt chỗ", example: "We book our seats early." },
  ];
  const book = { ...bank[0], word: { ...bank[0].word, meanings } };
  const vocabulary = {
    words: [
      ...meanings.map(({ id }) => ({ ...book, entry: { focusMeaningId: id } })),
      ...bank.slice(1),
    ],
  };
  const seen = new Set<string>();
  for (let sequence = 0; sequence < 120; sequence++) {
    const question = nextSurvivalV4Question(
      vocabulary,
      "book-fixture",
      sequence,
      0,
      [],
    );
    if (question.wordId !== "book" || question.kind !== "MEANING") continue;
    const meaning = meanings.find(({ id }) => id === question.senseId)!;
    const other = meanings.find(({ id }) => id !== question.senseId)!;
    expect(question.clue).toBe(meaning.example);
    expect(question.options[question.correctChoice]).toBe(meaning.text);
    expect(question.options).not.toContain(other.text);
    seen.add(question.senseId);
  }
  expect(seen).toEqual(new Set(["volume", "reserve"]));
});

it.each(["MEANING", "LISTEN"] as const)(
  "requires context or a distinct gloss for a review drawn as %s",
  (preferred) => {
    const example = "The book is on the desk.";
    const book = {
      ...bank[0],
      word: {
        ...bank[0].word,
        meanings: [
          { id: "volume", text: "cuốn sách", example },
          { id: "reserve", text: "đặt chỗ", example: example.toUpperCase() },
        ],
      },
    };
    const seed = Array.from(
      { length: 100 },
      (_, index) => `ambiguous-${index}`,
    ).find(
      (candidate) => survivalV4QuestionKinds(candidate, 4, 0)[0] === preferred,
    )!;
    const question = nextSurvivalV4Question(
      {
        words: [
          { ...book, entry: { focusMeaningId: "volume" } },
          { ...book, entry: { focusMeaningId: "reserve" } },
          ...bank.slice(1),
        ],
        speech: new Map([["book", "book"]]),
      },
      seed,
      4,
      0,
      ["book"],
      [{ wordId: "book", senseId: "reserve", eligibleAfter: 4, kind: "WORD" }],
    );
    expect(question).toMatchObject({
      wordId: "book",
      senseId: "reserve",
      kind: "SPELLING",
      review: true,
    });
    expect(question.clue).toBeUndefined();
  },
);

it.each([
  [0, [55, 15, 20, 10]],
  [3, [35, 25, 25, 15]],
  [9, [25, 30, 30, 15]],
] as const)("balances question groups after %i wins", (wins, weights) => {
  const groups = {
    MEANING: 0,
    WORD: 1,
    SPELLING: 1,
    BLANK: 2,
    SYNONYM: 2,
    LISTEN: 3,
  };
  const sampleSize = 4096;
  const counts = [0, 0, 0, 0];
  for (let sequence = 0; sequence < sampleSize; sequence++) {
    const [kind] = survivalV4QuestionKinds("distribution", sequence, wins);
    counts[groups[kind]]++;
  }
  counts.forEach((count, group) => {
    expect(Math.abs((count / sampleSize) * 100 - weights[group])).toBeLessThan(
      2,
    );
  });
});

it("drops cloze prompts shared by several answers even when cloze is preferred", () => {
  const words = bank.map((entry) => ({
    ...entry,
    word: {
      ...entry.word,
      meanings: [
        { ...entry.word.meanings[0], example: `A ${entry.word.spelling}.` },
      ],
    },
  }));
  const seed = Array.from({ length: 100 }, (_, index) => `blank-${index}`).find(
    (candidate) => survivalV4QuestionKinds(candidate, 0, 9)[0] === "BLANK",
  )!;
  const question = nextSurvivalV4Question({ words }, seed, 0, 9, []);
  expect(question.kind).not.toBe("BLANK");
});

it("prefers a fresh known word over repeating a recent word in the preferred format", () => {
  const vocabulary = { words: bank, speech: new Map([["book", "book"]]) };
  const seed = Array.from({ length: 100 }, (_, index) => `fresh-${index}`).find(
    (candidate) => survivalV4QuestionKinds(candidate, 5, 0)[0] === "LISTEN",
  )!;
  const question = nextSurvivalV4Question(vocabulary, seed, 5, 0, ["book"]);
  expect(question.wordId).not.toBe("book");
  expect(question.kind).not.toBe("LISTEN");
});

it.each([
  [true, [50, 30, 20]],
  [false, [0, 60, 40]],
] as const)(
  "weights the eligible vocabulary groups when review presence is %s",
  (hasReview, weights) => {
    const bands = new Map<string, SurvivalV4VocabularyBand>([
      [
        survivalV4SenseKey({ wordId: "book", senseId: "sense" }),
        hasReview ? "REVIEW" : "NEW",
      ],
      [survivalV4SenseKey({ wordId: "river", senseId: "sense" }), "REINFORCE"],
    ]);
    const sampleSize = 4096;
    const counts = { REVIEW: 0, NEW: 0, REINFORCE: 0 };
    for (let sequence = 0; sequence < sampleSize; sequence++) {
      const question = nextSurvivalV4Question(
        { words: bank, bands },
        "vocabulary",
        sequence,
        0,
        [],
      );
      counts[bands.get(survivalV4SenseKey(question)) ?? "NEW"]++;
    }
    Object.values(counts).forEach((count, index) => {
      expect(
        Math.abs((100 * count) / sampleSize - weights[index]),
      ).toBeLessThan(2);
    });
    if (!hasReview) expect(counts.REVIEW).toBe(0);
  },
);
