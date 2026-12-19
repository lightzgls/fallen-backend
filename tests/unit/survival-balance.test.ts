import { describe, expect, it } from "vitest";
import {
  followSurvival,
  newSurvival,
  survivalView,
  type SurvivalSession,
} from "../../functions/src/domain/survival.js";
import {
  sampleAnswer,
  sampleBattle,
  simulateSurvival,
} from "../../tools/simulate-survival.js";

describe("Survival combat balance", () => {
  it("clears 60, 80 and 100 HP in twelve correct basic answers with the minimum source", () => {
    let game = sampleBattle(1);
    const hpByWave: number[] = [];
    for (let answer = 0; answer < 12; answer++) {
      const view = survivalView(game);
      if ([0, 3, 7].includes(answer)) hpByWave.push(view.enemyMaxHealth);
      expect(view.questionsLeft).toBe(18 - answer);
      const result = sampleAnswer(game, true, "ATTACK");
      expect(result.feedback.damage).toBe(20);
      game = result.session;
    }
    expect(hpByWave).toEqual([60, 80, 100]);
    expect(survivalView(game)).toMatchObject({
      status: "WON",
      enemyHealth: 0,
      correct: 12,
      incorrect: 0,
    });
    expect(game.question).toBeNull();
  });

  it("ends an exhausted relaxed battle with its actual enemy HP and review data", () => {
    let game = sampleBattle(2, true);
    for (let i = 0; i < 18; i++)
      game = sampleAnswer(game, false, "ATTACK").session;
    expect(survivalView(game)).toMatchObject({
      status: "LOST",
      health: 1,
      enemyHealth: 60,
      questionsLeft: 0,
      endReason: "QUESTION_LIMIT",
    });
    expect(game.question).toBeNull();
    const review = followSurvival("review", game, true);
    expect(review.questionLimit).toBeUndefined();
    expect(review.endReason).toBeUndefined();
    expect(review.reviewOf?.length).toBeGreaterThan(0);
  });

  it("allows a real win on the final question after all six spare opportunities were used", () => {
    let game = sampleBattle(3, true);
    for (let i = 0; i < 6; i++)
      game = sampleAnswer(game, false, "ATTACK").session;
    for (let i = 0; i < 12; i++)
      game = sampleAnswer(game, true, "ATTACK").session;
    expect(survivalView(game)).toMatchObject({
      status: "WON",
      enemyHealth: 0,
      questionsLeft: 0,
    });
    expect(game.endReason).toBeUndefined();
  });

  it("budgets a retry from the first unit of the Boss wave", () => {
    let game: SurvivalSession = {
      ...sampleBattle(4),
      campaign: { unlocked: 1, missedHearts: 0 },
    };
    for (let i = 0; i < 8; i++)
      game = sampleAnswer(game, true, "ATTACK").session;
    const replay = followSurvival(
      "boss-retry",
      { ...game, status: "STOPPED", question: null },
      false,
      "BASIC",
      "WAVE",
    );
    expect(survivalView(replay)).toMatchObject({
      round: 3,
      enemyHealth: 100,
      questionsLeft: 11,
    });
  });

  it.each([2, 3] as const)(
    "preserves 80 HP per wave and legacy question supply for rules %s",
    (rulesVersion) => {
      const sample = sampleBattle(8);
      let game = newSurvival(
        "legacy",
        sample.source,
        sample.bank,
        sample.eligible,
        {
          combat: { energy: 0, cooldown: 0, rulesVersion },
        },
      );
      for (let i = 0; i < 12; i++) {
        expect(survivalView(game).enemyMaxHealth).toBe(80);
        expect(survivalView(game).questionsLeft).toBeUndefined();
        game = sampleAnswer(game, true, "ATTACK").session;
      }
      expect(game.status).toBe("WON");
    },
  );

  it.each(["basic", "tactical", "wasteful"] as const)(
    "can finish with every legal strategy at 100%% accuracy (%s)",
    (strategy) => {
      const report = simulateSurvival(20, 1, strategy);
      expect(report.winRate).toBe(1);
      expect(report.unwinnableStateCount).toBe(0);
    },
  );
});
