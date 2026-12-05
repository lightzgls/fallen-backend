import { describe, expect, it } from "vitest";
import {
  answerSurvivalQuestion,
  followSurvival,
  newSurvival,
  survivalView,
  useSurvivalLeaf,
  type SurvivalSession,
  type SurvivalSkill,
} from "../../functions/src/domain/survival.js";
import {
  eligibleSurvivalWords,
  supportsChallenge,
  survivalWords,
} from "../../functions/src/domain/survival-questions.js";
import type { SourceWord } from "../../functions/src/domain/dictionary/source.js";
import { advanceActivity } from "../../functions/src/domain/learning-activity.js";
import type { SurvivalWriter } from "../../functions/src/contracts/survival.js";
import { createSurvivalService } from "../../functions/src/services/survival.js";
import type { SurvivalCommand } from "../../functions/src/domain/survival-combat.js";

const sourceRows: SourceWord[] = Array.from({ length: 12 }, (_, i) => ({
  wordId: `word-${i}`,
  wordVersion: 1,
  word: { spelling: `word ${i}`, meanings: [{ text: `nghĩa ${i}` }] },
}));

function game(skill?: SurvivalSkill) {
  const bank = survivalWords(sourceRows);
  return newSurvival(
    "survival-1",
    { sourceType: "PERSONAL_VOCABULARY" },
    bank,
    eligibleSurvivalWords(bank),
    skill ? { skill } : undefined,
  );
}

function answer(
  session: SurvivalSession,
  correct: boolean,
  action?: SurvivalCommand,
) {
  const question = session.question!;
  const right = question.options.indexOf(question.wordId);
  return answerSurvivalQuestion(
    session,
    question.id,
    correct ? right : (right + 1) % 4,
    action,
  );
}

describe("Vocabulary Survival", () => {
  it("records vocabulary evidence and returns the exact English casting word", () => {
    const session = game("BASIC");
    const question = session.question!;
    const target = session.bank.find((word) => word.id === question.wordId)!;
    const choice = question.options.indexOf(target.id);
    const correct = answerSurvivalQuestion(
      session,
      question.id,
      choice,
      "ATTACK",
      1250,
    );
    expect(correct.feedback.castWord).toBe(target.spelling);
    expect(correct.session.attempts[0]).toMatchObject({
      wordId: target.id,
      correct: true,
      questionType: question.direction,
      responseMs: 1250,
    });
    const incorrect = answer(session, false);
    expect(incorrect.feedback.castWord).toBeUndefined();
    expect(incorrect.session.attempts[0].responseMs).toBeUndefined();
    expect(incorrect.session.pendingReview?.[0].wordId).toBe(target.id);
  });

  it("keeps one heart in relaxed mode while retaining each incorrect answer for practice", () => {
    let session: SurvivalSession = {
      ...game("BASIC"),
      relaxed: true,
      combat: { energy: 0, cooldown: 0 },
    };
    for (let turn = 0; turn < 5; turn++) {
      const outcome = answer(session, false);
      if (turn >= 2)
        expect(outcome.feedback).toMatchObject({
          relaxedSave: true,
          healthLost: 0,
        });
      session = outcome.session;
    }
    expect(session).toMatchObject({
      status: "ACTIVE",
      health: 1,
      correct: 0,
      xp: 0,
    });
    expect(session.attempts).toHaveLength(5);
    expect(new Set(session.pendingReview?.map((item) => item.wordId))).toEqual(
      new Set(session.attempts.map((item) => item.wordId)),
    );
  });

  it("retries the defeated wave with fresh combat stats and opens the next stage after winning", async () => {
    const actor = { uid: "learner", contentAdmin: false, authTime: 0 };
    const now = new Date("2026-11-27T17:00:00.000Z");
    const sessions = new Map<string, SurvivalSession>();
    let unlocked = 1;
    let latest: string | undefined;
    const source = game().source;
    const writer: SurvivalWriter = {
      source: async () => ({ source, words: sourceRows }),
      unlockedStage: async () => unlocked,
      latestSession: async () => latest,
      saveLatestSession: (id) => {
        latest = id;
      },
      saveUnlockedStage: (_source, stage) => {
        unlocked = stage;
      },
      session: async (id) => sessions.get(id),
      leaves: async () => 0,
      day: async () => undefined,
      summary: async () => undefined,
      saveDay: () => {},
      saveSummary: () => {},
      saveEncounter: () => {},
      saveLeaves: () => {},
      save: (value) => {
        sessions.set(value.id, value);
      },
    };
    const service = createSurvivalService({
      read: async (_actor, run) => run(writer),
      command: async (_actor, _name, _input, run) => run(writer, now),
    });
    await expect(service.latest(actor)).resolves.toEqual({ game: null });
    await expect(
      service.start(actor, { source, commandId: "locked", stage: 2 }),
    ).rejects.toThrow("CONFLICT");
    const started = await service.start(actor, {
      source,
      commandId: "first",
      stage: 1,
      tactical: true,
    });
    await expect(service.latest(actor)).resolves.toMatchObject({
      game: { id: started.id, status: "ACTIVE" },
    });
    let session = sessions.get(started.id as string)!;
    let index = 0;
    const submit = async (correct: boolean) => {
      const question = session.question!;
      const right = question.options.indexOf(question.wordId);
      await service.answer(actor, {
        sessionId: session.id,
        commandId: `answer-${index++}`,
        expectedVersion: session.version,
        questionId: question.id,
        choice: correct ? right : (right + 1) % 4,
      });
      session = sessions.get(session.id)!;
    };
    for (let turn = 0; turn < 4; turn++) await submit(true);
    while (session.status === "ACTIVE") await submit(false);
    expect(survivalView(session).journey?.retryWave).toBe(2);
    const tried = await service.continue(actor, {
      sessionId: session.id,
      commandId: "retry",
      expectedVersion: session.version,
      review: false,
      replay: "WAVE",
    });
    expect(tried).toMatchObject({
      round: 2,
      correct: 0,
      health: 3,
      xp: 0,
      enemyHealth: 80,
    });
    session = sessions.get(tried.id as string)!;
    while (session.status === "ACTIVE") await submit(true);
    expect(survivalView(session).journey).toMatchObject({
      unlocked: 2,
      goalMet: true,
    });
    await expect(service.latest(actor)).resolves.toMatchObject({
      game: { id: tried.id, status: "WON" },
    });
    await expect(
      service.start(actor, { source, commandId: "opened", stage: 2 }),
    ).resolves.toMatchObject({ stage: 2 });
  });

  it("starts with words due today and records answer explanations independently from SRS", async () => {
    const now = new Date("2026-11-27T17:00:00.000Z");
    const actor = { uid: "learner", contentAdmin: false, authTime: 0 };
    const writer: SurvivalWriter = {
      source: async () => ({ source: game().source, words: sourceRows }),
      duePlans: async (date) => {
        expect(date).toBe("2026-11-28");
        return [
          {
            wordId: "word-9",
            dueDate: date,
            level: 1,
            cycleId: "cycle",
            version: 1,
          },
        ];
      },
      rememberedMemories: async () => [
        { wordId: "word-7", everRemembered: true, version: 1 },
      ],
      session: async () => undefined,
      leaves: async () => 0,
      day: async () => undefined,
      summary: async () => undefined,
      saveDay: () => {},
      saveSummary: () => {},
      saveEncounter: () => {},
      saveLeaves: () => {},
      save: (value) => {
        session = value;
      },
    };
    let session = game();
    const service = createSurvivalService({
      read: async (_actor, run) => run(writer),
      command: async (_actor, _name, _input, run) => run(writer, now),
    });
    await service.start(actor, {
      source: session.source,
      commandId: "start",
      tactical: true,
    });
    expect(session.question?.wordId).toBe("word-9");
    const miss = answer(session, false);
    expect(miss.feedback.explanation).toMatchObject({
      spelling: "word 9",
      meaning: "nghĩa 9",
    });
    expect(miss.session.question?.wordId).toBe("word-7");
    session = {
      ...answer(miss.session, true).session,
      status: "STOPPED",
      question: null,
    };
    expect(survivalView(session)).toMatchObject({
      missed: [{ id: "word-9" }],
      correctWords: [{ id: "word-7" }],
    });
  });

  it("spends energy on defense and a skill and waits two answered turns before casting again", () => {
    let session: SurvivalSession = {
      ...game("FIRE"),
      combat: { energy: 0, cooldown: 0 },
    };
    expect(() => answer(session, false, "GUARD")).toThrow("VALIDATION_FAILED");
    session = answer(session, true).session;
    const block = answer(session, false, "GUARD");
    expect(block.feedback).toMatchObject({ blocked: true, healthLost: 0 });
    expect(block.session).toMatchObject({
      health: 3,
      combat: { energy: 0, cooldown: 0 },
    });
    session = { ...block.session, combat: { energy: 5, cooldown: 0 } };
    const cast = answer(session, true, "SKILL");
    expect(cast.feedback).toMatchObject({ damage: 40, skillTriggered: "FIRE" });
    expect(cast.session.combat).toEqual({
      energy: 2,
      cooldown: 2,
      skillUses: 1,
    });
    session = answer(cast.session, true).session;
    expect(session.combat?.energy).toBe(3);
    expect(() => answer(session, true, "SKILL")).toThrow("VALIDATION_FAILED");
    session = answer(session, true).session;
    expect(session.combat).toMatchObject({ energy: 5, cooldown: 0 });
    expect(answer(session, true, "SKILL").session.combat?.skillUses).toBe(2);
  });

  it("carries a successful guard into exactly one subsequent turn", () => {
    let session: SurvivalSession = {
      ...game("BASIC"),
      combat: { energy: 0, cooldown: 0, rulesVersion: 2 },
    };
    session = answer(session, true).session;
    const defended = answer(session, true, "GUARD");
    expect(defended.feedback).toMatchObject({
      damage: 20,
      shieldRaised: true,
      comboShield: false,
    });
    expect(defended.session.combat).toMatchObject({
      energy: 0,
      shieldTurns: 1,
    });
    const blocked = answer(defended.session, false);
    expect(blocked.feedback).toMatchObject({ blocked: true, healthLost: 0 });
    expect(blocked.session.combat?.shieldTurns).toBe(0);
  });

  it("forecasts an elite charge and deducts the same amount of energy when it lands", () => {
    let session: SurvivalSession = {
      ...game("BASIC"),
      combat: { energy: 0, cooldown: 0, rulesVersion: 2 },
    };
    for (let count = 0; count < 4; count++)
      session = answer(session, true).session;
    session = answer(session, false).session;
    expect(survivalView(session).combat).toMatchObject({
      intent: "CHARGE",
      energyLoss: 1,
      heartLoss: 1,
    });
    const charge = answer(session, false);
    expect(charge.feedback).toMatchObject({
      intent: "CHARGE",
      healthLost: 1,
      energyLost: 1,
    });
    expect(charge.session.combat?.energy).toBe(
      (session.combat?.energy ?? 0) - 1,
    );
  });

  it("absorbs only the Fire bonus when the moss is warding and grants a shield at combo five", () => {
    let guarded: SurvivalSession = {
      ...game("FIRE"),
      combat: { energy: 1, cooldown: 0, rulesVersion: 2 },
    };
    for (const correct of [true, true, false])
      guarded = answer(guarded, correct).session;
    expect(survivalView(guarded).combat).toMatchObject({
      intent: "WARD",
      absorbsBonus: true,
    });
    const fire = answer(guarded, true, "SKILL");
    expect(fire.feedback).toMatchObject({
      damage: 20,
      enemyShield: true,
      skillTriggered: "FIRE",
    });

    let session: SurvivalSession = {
      ...game("BASIC"),
      combat: { energy: 0, cooldown: 0, rulesVersion: 2 },
    };
    for (let count = 0; count < 4; count++)
      session = answer(session, true).session;
    const combo = answer(session, true);
    expect(combo.feedback).toMatchObject({
      shieldRaised: true,
      comboShield: true,
    });
    expect(combo.session.combat?.shieldTurns).toBe(1);
  });

  it("telegraphs elite defense and reveals the Boss energy drain at half health", () => {
    let session: SurvivalSession = {
      ...game("BASIC"),
      combat: { energy: 0, cooldown: 0 },
    };
    for (let count = 0; count < 4; count++)
      session = answer(session, true).session;
    expect(survivalView(session).combat?.intent).toBe("LEAF");
    session = answer(session, true).session;
    session = answer(session, true).session;
    expect(survivalView(session).combat?.intent).toBe("WARD");
    const ward = answer(session, false);
    expect(ward.feedback).toMatchObject({ intent: "WARD", healthLost: 0 });
    session = ward.session;
    for (let count = 0; count < 2; count++)
      session = answer(session, true).session;
    expect(survivalView(session)).toMatchObject({
      bossPhase: "NORMAL",
      combat: { intent: "BREATH" },
    });
    const firstHit = answer(session, true);
    expect(firstHit.feedback.bossEnraged).toBeUndefined();
    const enrage = answer(firstHit.session, true);
    expect(enrage.feedback.bossEnraged).toBe(true);
    session = enrage.session;
    expect(survivalView(session)).toMatchObject({
      bossPhase: "ENRAGED",
      combat: { intent: "FRENZY" },
    });
    expect(answer(session, true).feedback.bossEnraged).toBeUndefined();
    const charged = session.combat!.energy;
    const frenzy = answer(session, false);
    expect(frenzy.feedback).toMatchObject({ intent: "FRENZY", healthLost: 1 });
    expect(frenzy.session.combat?.energy).toBe(charged - 2);
    const guarded = answer(session, false, "GUARD");
    expect(guarded.feedback).toMatchObject({
      intent: "FRENZY",
      blocked: true,
      healthLost: 0,
      energyLost: 0,
    });
    expect(guarded.session.health).toBe(session.health);
    expect(guarded.session.combat?.energy).toBe(charged - 1);
    const noEnergy = { ...session, combat: { ...session.combat!, energy: 0 } };
    expect(() => answer(noEnergy, false, "GUARD")).toThrow("VALIDATION_FAILED");
  });

  it("cycles three normal Boss moves and only enrages once with combat rules 3", () => {
    let session: SurvivalSession = {
      ...game("BASIC"),
      combat: { energy: 0, cooldown: 0, rulesVersion: 3 },
    };
    for (let count = 0; count < 8; count++)
      session = answer(session, true).session;

    expect(survivalView(session).combat?.intent).toBe("BREATH");
    const breath = answer(session, false);
    expect(breath.feedback).toMatchObject({ intent: "BREATH", healthLost: 1 });
    expect(survivalView(breath.session).combat?.intent).toBe("LEAF");
    const leaf = answer(breath.session, false, "GUARD");
    expect(leaf.feedback).toMatchObject({
      intent: "LEAF",
      blocked: true,
      healthLost: 0,
    });
    expect(survivalView(leaf.session).combat).toMatchObject({
      intent: "WARD",
      absorbsBonus: true,
    });
    const ward = answer({ ...leaf.session, skill: "FIRE" }, true, "SKILL");
    expect(ward.feedback).toMatchObject({
      intent: "WARD",
      damage: 20,
      enemyShield: true,
    });
    expect(ward.feedback.bossEnraged).toBeUndefined();

    const enrage = answer(ward.session, true);
    expect(enrage.feedback.bossEnraged).toBe(true);
    expect(survivalView(enrage.session).combat).toMatchObject({
      intent: "FRENZY",
      rulesVersion: 3,
    });
    expect(answer(enrage.session, true).feedback.bossEnraged).toBeUndefined();
  });

  it("keeps tactical combat available after a review without giving the review combat effects", () => {
    const start: SurvivalSession = {
      ...game("BASIC"),
      combat: { energy: 0, cooldown: 0 },
    };
    const stopped = {
      ...answer(start, false).session,
      status: "STOPPED" as const,
      question: null,
    };
    const review = followSurvival("review", stopped, true);
    expect(survivalView(review).combat).toBeUndefined();
    const reviewed = answer(review, true).session;
    expect(
      survivalView(followSurvival("next", reviewed, false)).combat,
    ).toMatchObject({ energy: 0, intent: "CHARGE" });
  });

  it("uses Fire once and advances the fight by damage without adding a correct answer", () => {
    let session = game("FIRE");
    for (let index = 0; index < 2; index++) {
      const hit = answer(session, true);
      expect(hit.feedback.damage).toBe(20);
      expect(hit.feedback.skillTriggered).toBeUndefined();
      session = hit.session;
    }
    const fire = answer(session, true);
    expect(fire.feedback).toMatchObject({ damage: 40, skillTriggered: "FIRE" });
    expect(survivalView(fire.session)).toMatchObject({
      correct: 3,
      round: 2,
      enemyHealth: 80,
      kit: { skillUsed: true },
    });
    const next = answer(fire.session, true);
    expect(next.feedback.damage).toBe(20);
    expect(next.feedback.skillTriggered).toBeUndefined();
    session = next.session;
    while (session.question) session = answer(session, true).session;
    expect(survivalView(session)).toMatchObject({
      status: "WON",
      correct: 11,
      enemyHealth: 0,
      kit: { earnedLeaves: 2 },
    });
  });

  it("limits a finishing skill to the current opponent before starting the next wave at full health", () => {
    let session: SurvivalSession = {
      ...game("FIRE"),
      combat: { energy: 0, cooldown: 0 },
    };
    for (const correct of [true, true, false, true])
      session = answer(session, correct).session;
    expect(survivalView(session)).toMatchObject({ round: 1, enemyHealth: 20 });

    const finishingBlow = answer(session, true, "SKILL");
    expect(finishingBlow.feedback).toMatchObject({
      damage: 20,
      skillTriggered: "FIRE",
    });
    expect(survivalView(finishingBlow.session)).toMatchObject({
      round: 2,
      enemyHealth: 80,
    });
  });

  it("shields one mistake and permits one healing leaf per stage without grading a word", () => {
    const ready = game("GUARD");
    expect(() => useSurvivalLeaf(ready)).toThrow("LEAF_UNAVAILABLE");
    const blocked = answer(ready, false);
    expect(blocked.feedback).toMatchObject({
      correct: false,
      skillTriggered: "GUARD",
    });
    expect(blocked.session.health).toBe(3);
    const hurt = answer(blocked.session, false).session;
    expect(hurt.health).toBe(2);
    const restored = useSurvivalLeaf(hurt);
    expect(restored).toMatchObject({
      health: 3,
      version: hurt.version + 1,
      leafUsed: true,
    });
    expect(restored.question).toEqual(hurt.question);
    expect(restored.attempts).toEqual(hurt.attempts);
    const injuredAgain = answer(restored, false).session;
    expect(injuredAgain.health).toBe(2);
    expect(() => useSurvivalLeaf(injuredAgain)).toThrow("LEAF_UNAVAILABLE");
    const stopped = {
      ...injuredAgain,
      status: "STOPPED" as const,
      question: null,
    };
    const next = followSurvival("next", stopped, false, "MEND");
    expect(survivalView(next)).toMatchObject({
      stage: 2,
      kit: {
        skill: "MEND",
        skillUsed: false,
        leafUsed: false,
        earnedLeaves: 0,
      },
    });
    const review = followSurvival("review", stopped, true);
    expect(() => useSurvivalLeaf(review)).toThrow("LEAF_UNAVAILABLE");
  });

  it("heals once on an eligible streak and awards a single leaf without a Boss streak", () => {
    let session = game("MEND");
    for (let index = 0; index < 3; index++)
      session = answer(session, true).session;
    expect(session.skillUsed).toBeUndefined();
    session = answer(session, false).session;
    for (let index = 0; index < 2; index++)
      session = answer(session, true).session;
    const restored = answer(session, true);
    expect(restored.feedback.skillTriggered).toBe("MEND");
    expect(restored.session.health).toBe(3);
    session = restored.session;
    for (let index = 0; index < 2; index++)
      session = answer(session, true).session;
    for (const correct of [true, false, true, false, true, true]) {
      const outcome = answer(session, correct);
      expect(outcome.feedback.skillTriggered).toBeUndefined();
      session = outcome.session;
    }
    expect(survivalView(session)).toMatchObject({
      status: "WON",
      health: 1,
      kit: { earnedLeaves: 1 },
    });
  });

  it("mixes six question types, grades spelling permutations, and awards a Boss streak", () => {
    const terms = [
      "journey",
      "station",
      "passport",
      "brave",
      "ticket",
      "suitcase",
      "travel case",
    ];
    const words = sourceRows.map((row, index) => ({
      ...row,
      word: {
        ...row.word,
        spelling: terms[index] ?? row.word.spelling,
        meanings: [
          {
            text: `nghĩa ${index}`,
            ...(index === 2 ? { example: "Keep your passport nearby." } : {}),
          },
        ],
      },
    }));
    const bank = survivalWords(
      words,
      new Map([["word-5", ["word-6"]]]),
      new Set(["word-4"]),
    );
    let session = newSurvival(
      "mixed",
      { sourceType: "PERSONAL_VOCABULARY" },
      bank,
      eligibleSurvivalWords(bank),
      { challengeMode: "MIXED_WITH_AUDIO" },
    );
    const challenges = [];
    let bonus = 0;
    while (session.question) {
      const question = session.question;
      const view = survivalView(session).question!;
      challenges.push(view.challenge ?? view.direction);
      const target = bank.find((word) => word.id === question.wordId)!;
      let input: number | string = question.options.indexOf(
        question.solution ?? question.wordId,
      );
      switch (view.challenge) {
        case "BLANK":
          expect(view.prompt).toBe("Keep your ___ nearby.");
          expect(view.clue).toBe("nghĩa 2");
          break;
        case "LISTEN":
          expect(view.prompt).toBe("");
          expect(view.audioText).toBe("ticket");
          expect(view.clue).toBe("nghĩa 4");
          break;
        case "SPELLING":
          expect(view.options).toEqual([]);
          expect(view.letters?.join("")).not.toBe(target.spelling);
          expect(view.prompt).toBeTypeOf("string");
          expect(view.prompt?.toLowerCase()).not.toContain(target.spelling);
          expect(() =>
            answerSurvivalQuestion(session, question.id, ""),
          ).toThrow("VALIDATION_FAILED");
          expect(() => answerSurvivalQuestion(session, question.id, 0)).toThrow(
            "VALIDATION_FAILED",
          );
          expect(() =>
            answerSurvivalQuestion(session, question.id, "zzzzz"),
          ).toThrow("VALIDATION_FAILED");
          expect(
            answerSurvivalQuestion(session, question.id, "vebar").feedback
              .correct,
          ).toBe(false);
          input = target.spelling;
          break;
        case "SYNONYM":
          expect(view.prompt).toBe("suitcase");
          expect(view.options).toContain("travel case");
          expect(view.options).not.toContain("suitcase");
          expect(view).not.toHaveProperty("solution");
          break;
      }
      const answer = answerSurvivalQuestion(session, question.id, input);
      expect(answer.feedback.correct).toBe(true);
      bonus += answer.feedback.bossBonus ?? 0;
      session = answer.session;
    }
    expect(challenges.slice(0, 6)).toEqual([
      "MEANING",
      "WORD",
      "BLANK",
      "SPELLING",
      "LISTEN",
      "SYNONYM",
    ]);
    expect(session.status).toBe("WON");
    expect(bonus).toBe(75);
  });

  it("keeps answers out of spelling hints and listening fallback text in old sessions", () => {
    const session = game();
    const question = session.question!;
    const target = session.bank.find((word) => word.id === question.wordId)!;
    const unsafe = {
      ...target,
      spelling: "depart",
      meaning: "khởi hành (DEPART)",
      listen: true,
    };
    expect(supportsChallenge(unsafe, "SPELLING")).toBe(false);
    expect(supportsChallenge(unsafe, "LISTEN")).toBe(false);
    const bank = session.bank.map((word) =>
      word.id === unsafe.id ? unsafe : word,
    );
    const spelling = survivalView({
      ...session,
      bank,
      question: {
        ...question,
        challenge: "SPELLING",
        letters: ["a", "d", "e", "p", "r", "t"],
      },
    }).question!;
    expect(spelling.prompt).toBe("Ghép theo các ký tự cho sẵn");
    expect(spelling).not.toHaveProperty("audioText");
    expect(spelling.options).toEqual([]);
    const listening = survivalView({
      ...session,
      bank,
      question: { ...question, challenge: "LISTEN" },
    }).question!;
    expect(listening.prompt).toBe("");
    expect(listening).not.toHaveProperty("clue");
    expect(listening.audioText).toBe("depart");
  });

  it("counts activity on UTC+7 days without increasing remembered words", () => {
    const before = new Date("2026-11-27T16:59:59.000Z");
    const midnight = new Date("2026-11-27T17:00:00.000Z");
    const legacy = advanceActivity(
      before,
      undefined,
      undefined,
      "MATCH_MEANINGS",
      2,
      0,
      2,
    );
    const sameDay = advanceActivity(
      before,
      legacy.day,
      legacy.summary,
      "SURVIVAL",
      1,
    );
    expect(sameDay.day).toMatchObject({
      dayKey: "2026-11-27",
      totalCount: 3,
      matchCount: 2,
      survivalCount: 1,
    });
    const nextDay = advanceActivity(
      midnight,
      undefined,
      sameDay.summary,
      "SURVIVAL",
      1,
    );
    expect(nextDay.day).toMatchObject({
      dayKey: "2026-11-28",
      totalCount: 1,
      matchCount: 0,
      survivalCount: 1,
    });
    expect(nextDay.summary).toMatchObject({
      matchBest: 2,
      listenBest: 0,
      learnedCount: 0,
      streakAtLastStudyDay: 2,
    });
  });
  it("can win on the fifteenth answer with one heart", () => {
    let state = game();
    let heals = 0;
    const directions: string[] = [];
    for (let index = 0; index < 15; index++) {
      expect(state.status).toBe("ACTIVE");
      const question = state.question!;
      directions.push(question.direction);
      const correct = question.options.indexOf(question.wordId);
      const choice = [0, 5, 10].includes(index) ? (correct + 1) % 4 : correct;
      const result = answerSurvivalQuestion(state, question.id, choice);
      heals += Number(result.feedback.healed);
      state = result.session;
    }
    expect(heals).toBe(1);
    expect(directions.slice(0, 4)).toEqual(Array(4).fill("MEANING"));
    expect(directions[4]).toBe("WORD");
    expect(directions.slice(5, 10)).toEqual(Array(5).fill("WORD"));
    expect(directions.slice(10)).toContain("MEANING");
    expect(directions.slice(10)).toContain("WORD");
    expect(survivalView(state)).toMatchObject({
      status: "WON",
      health: 1,
      correct: 12,
      incorrect: 3,
      enemyHealth: 0,
      question: null,
    });
  });

  it("keeps the last graded UTC+7 date when stopping after midnight", async () => {
    const actor = { uid: "learner", contentAdmin: false, authTime: 0 };
    let session = game();
    let now = new Date("2026-11-27T16:59:59Z");
    let savedDay: string | undefined;
    const writer: SurvivalWriter = {
      source: async () => ({ source: session.source, words: sourceRows }),
      session: async () => session,
      day: async () => undefined,
      summary: async () => undefined,
      leaves: async () => 0,
      saveDay: (day) => {
        savedDay = day.dayKey;
      },
      saveSummary: () => {},
      saveEncounter: () => {},
      saveLeaves: () => {},
      save: (value) => {
        session = value;
      },
    };
    const service = createSurvivalService({
      read: async (_actor, run) => run(writer),
      command: async (_actor, _name, _input, run) => run(writer, now),
    });
    expect(await service.get(actor, { sessionId: session.id })).toHaveProperty(
      "activityDay",
      null,
    );
    const answer = await service.answer(actor, {
      sessionId: session.id,
      expectedVersion: session.version,
      commandId: "answer",
      questionId: session.question!.id,
      choice: 0,
    });
    expect(answer.game.activityDay).toBe("2026-11-27");
    expect(savedDay).toBe(answer.game.activityDay);
    now = new Date("2026-11-27T17:00:00Z");
    const result = await service.stop(actor, {
      sessionId: session.id,
      expectedVersion: session.version,
      commandId: "stop",
    });
    expect(result.activityDay).toBe("2026-11-27");
    expect(await service.get(actor, { sessionId: session.id })).toEqual(result);
    const nextStage = await service.continue(actor, {
      sessionId: session.id,
      expectedVersion: session.version,
      commandId: "continue",
      review: false,
    });
    expect(nextStage.activityDay).toBeNull();
  });

  it("carries new words between stages and provides a short review after a loss", () => {
    const bank = survivalWords([
      ...sourceRows,
      ...sourceRows.map(({ wordId, word, wordVersion }) => ({
        wordId: `${wordId}-new`,
        wordVersion,
        word: {
          spelling: `${word.spelling} new`,
          meanings: [{ text: `${word.meanings[0].text} mới` }],
        },
      })),
    ]);
    let state = newSurvival(
      "stage-1",
      { sourceType: "PERSONAL_VOCABULARY" },
      bank,
      eligibleSurvivalWords(bank),
    );
    for (let i = 0; i < 3; i++) {
      const q = state.question!;
      state = answerSurvivalQuestion(
        state,
        q.id,
        (q.options.indexOf(q.wordId) + 1) % 4,
      ).session;
    }
    const continued = followSurvival("stage-2", state, false);
    expect(continued.question?.wordId).toBe("word-3");
    expect(survivalView(continued)).toMatchObject({
      stage: 2,
      seenCount: 3,
      sourceSize: 24,
    });
    let review = followSurvival("review-1", state, true);
    expect(review.question?.direction).toBe("WORD");
    expect(survivalView(review).reviewSize).toBe(3);
    while (review.question) {
      const q = review.question;
      review = answerSurvivalQuestion(
        review,
        q.id,
        (q.options.indexOf(q.wordId) + 1) % 4,
      ).session;
    }
    expect(survivalView(review)).toMatchObject({
      status: "REVIEWED",
      health: 3,
      incorrect: 3,
    });
  });

  it("retains misses across stages and only reruns the still-missed word after review", () => {
    let first = game();
    const missed = first.question!;
    first = answerSurvivalQuestion(
      first,
      missed.id,
      (missed.options.indexOf(missed.wordId) + 1) % 4,
    ).session;
    const next = followSurvival(
      "second-stage",
      { ...first, status: "STOPPED", question: null },
      false,
    );
    expect(next.question?.wordId).toBe("word-1");
    const second = next.question!;
    const lost = answerSurvivalQuestion(
      next,
      second.id,
      (second.options.indexOf(second.wordId) + 1) % 4,
    ).session;
    const stopped = { ...lost, status: "STOPPED" as const, question: null };
    const review = followSurvival("review", stopped, true);
    expect(survivalView(review)).toMatchObject({
      stage: 2,
      reviewSize: 2,
      seenCount: 2,
    });
    expect(review.question).toMatchObject({
      wordId: missed.wordId,
      direction: "WORD",
    });
    const question = review.question!;
    const correct = answerSurvivalQuestion(
      review,
      question.id,
      question.options.indexOf(question.wordId),
    ).session;
    const remaining = correct.question!;
    const done = answerSurvivalQuestion(
      correct,
      remaining.id,
      (remaining.options.indexOf(remaining.wordId) + 1) % 4,
    ).session;
    expect(survivalView(done).missed.map((word) => word.id)).toEqual([
      second.wordId,
    ]);
    const retry = followSurvival("review-retry", done, true);
    expect(retry.question).toMatchObject({
      wordId: second.wordId,
      direction: "MEANING",
    });
    expect(retry.reviewOf).toHaveLength(1);
    expect(followSurvival("third-stage", done, false).stage).toBe(3);
  });

  it("loses after three wrong answers and keeps the words to practice", () => {
    let state = game();
    for (let index = 0; index < 3; index++) {
      const question = state.question!;
      const choice = (question.options.indexOf(question.wordId) + 1) % 4;
      state = answerSurvivalQuestion(state, question.id, choice).session;
    }
    const result = survivalView(state);
    expect(result).toMatchObject({
      status: "LOST",
      health: 0,
      correct: 0,
      practiced: 3,
      question: null,
    });
    expect(result.missed).toHaveLength(3);
    expect(() => answerSurvivalQuestion(state, "q3", 0)).toThrow("CONFLICT");
  });

  it("filters ambiguous labels and omits the solution from the question view", () => {
    const ambiguous: SourceWord = {
      wordId: "alias",
      wordVersion: 1,
      word: {
        spelling: "alternate",
        otherSpellings: ["WORD 0"],
        meanings: [{ text: "  NGHĨA 0 " }],
      },
    };
    const bank = survivalWords([ambiguous, ...sourceRows]);
    const state = newSurvival(
      "survival-2",
      { sourceType: "PERSONAL_VOCABULARY" },
      bank,
      eligibleSurvivalWords(bank),
    );
    const view = survivalView(state);
    expect(view.question?.options).toHaveLength(4);
    expect(new Set(view.question?.options)).toHaveProperty("size", 4);
    expect(view.question).not.toHaveProperty("wordId");
    expect(state.question?.options).not.toContain("word-0");
  });
});
