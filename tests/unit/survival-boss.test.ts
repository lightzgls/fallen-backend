import { describe, expect, it } from "vitest";
import {
  answerSurvivalQuestion,
  survivalView,
  type SurvivalSession,
} from "../../functions/src/domain/survival.js";
import { sampleAnswer, sampleBattle } from "../../tools/simulate-survival.js";

function enterBoss() {
  let battle = sampleBattle(70);
  for (let turn = 0; turn < 7; turn++)
    battle = sampleAnswer(battle, true, "ATTACK").session;
  return battle;
}

describe("Survival Boss bonus", () => {
  it("earns the optional reward across the phase change and keeps it after a miss", () => {
    let battle = enterBoss();
    expect(battle.streak).toBe(7);
    expect(survivalView(battle).bossChallenge).toEqual({
      progress: 0,
      target: 3,
      earned: false,
      rewardXp: 75,
      rewardLeaves: 1,
    });
    for (const progress of [1, 2]) {
      const result = sampleAnswer(battle, true, "ATTACK");
      expect(result.feedback.bossBonus).toBeUndefined();
      battle = result.session;
      expect(survivalView(battle).bossChallenge).toMatchObject({
        progress,
        earned: false,
      });
    }
    const enrage = sampleAnswer(battle, true, "ATTACK");
    expect(enrage.feedback).toMatchObject({ bossEnraged: true, bossBonus: 75 });
    battle = enrage.session;
    expect(survivalView(battle)).toMatchObject({
      bossPhase: "ENRAGED",
      bossChallenge: { progress: 3, earned: true },
    });
    battle = sampleAnswer(battle, false, "GUARD").session;
    expect(survivalView(battle).bossChallenge).toMatchObject({
      progress: 0,
      earned: true,
    });
    for (let hit = 0; hit < 2; hit++) {
      const result = sampleAnswer(battle, true, "ATTACK");
      expect(result.feedback.bossBonus).toBeUndefined();
      battle = result.session;
    }
    expect(survivalView(battle)).toMatchObject({
      status: "WON",
      bossChallenge: { progress: 2, earned: true },
      kit: { earnedLeaves: 2 },
    });
  });

  it.each([2, 3])("wins at zero HP with a final Boss chain of %s", (chain) => {
    let battle = enterBoss();
    for (let hit = 0; hit < 5 - chain; hit++) {
      battle = sampleAnswer(battle, true, "ATTACK").session;
      if (chain === 2) battle = sampleAnswer(battle, false, "GUARD").session;
    }
    if (chain === 3) battle = sampleAnswer(battle, false, "GUARD").session;
    for (let hit = 1; hit < chain; hit++)
      battle = sampleAnswer(battle, true, "ATTACK").session;
    const finalQuestion = battle.question!.id;
    const final = sampleAnswer(battle, true, "ATTACK");
    const view = survivalView(final.session);
    expect(view).toMatchObject({
      status: "WON",
      enemyHealth: 0,
      question: null,
      bossChallenge: { progress: chain, earned: chain === 3 },
      kit: { earnedLeaves: chain === 3 ? 2 : 1 },
      combat: { heartLoss: 0, energyLoss: 0 },
    });
    expect(view.bossPhase).toBeUndefined();
    expect(final.feedback.bossEnraged).toBeUndefined();
    expect(final.feedback.bossBonus ?? 0).toBe(chain === 3 ? 75 : 0);
    expect(() =>
      answerSurvivalQuestion(final.session, finalQuestion, 0),
    ).toThrow("CONFLICT");
  });

  it("does not grant the XP twice when an already rewarded fight reaches three again", () => {
    let battle: SurvivalSession = { ...enterBoss(), bossMastered: true };
    for (let hit = 0; hit < 3; hit++) {
      const result = sampleAnswer(battle, true, "ATTACK");
      expect(result.feedback.bossBonus).toBeUndefined();
      battle = result.session;
    }
    expect(survivalView(battle).bossChallenge).toMatchObject({
      progress: 3,
      earned: true,
    });
  });
});
