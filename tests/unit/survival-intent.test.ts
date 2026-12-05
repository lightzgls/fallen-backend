import { describe, expect, it } from "vitest";
import { currentCombatRules } from "../../functions/src/domain/survival-combat.js";
import { survivalView } from "../../functions/src/domain/survival.js";
import { sampleAnswer, sampleBattle } from "../../tools/simulate-survival.js";

function battle() {
  return sampleBattle(2, false, "FIRE", currentCombatRules);
}

describe("Survival intent counterplay", () => {
  it("forecasts the elite shield, reduces normal damage and lets Fire break it", () => {
    let game = battle();
    for (let turn = 0; turn < 3; turn++)
      game = sampleAnswer(game, true, "ATTACK").session;
    const elite = survivalView(game);
    expect(elite).toMatchObject({
      round: 2,
      enemyHealth: 80,
      combat: { intent: "WARD" },
    });
    const attack = elite.combat?.forecasts?.find(
      ({ action }) => action === "ATTACK",
    );
    const fire = elite.combat?.forecasts?.find(
      ({ action }) => action === "SKILL",
    );
    expect(attack).toMatchObject({
      cost: 0,
      hit: { damage: 10, energyGained: 1 },
    });
    expect(fire).toMatchObject({
      cost: 3,
      hit: { damage: 40, shieldBroken: true },
      miss: { healthLost: 0, energyLost: 0 },
    });
    const hit = sampleAnswer(game, true, "SKILL");
    const miss = sampleAnswer(game, false, "SKILL");
    expect(hit.feedback).toMatchObject({ damage: 40, shieldBroken: true });
    expect(miss.feedback).toMatchObject({ damage: 0, healthLost: 0 });
    expect(miss.feedback.shieldBroken).toBeUndefined();
    expect(survivalView(miss.session).combat).toMatchObject({
      energy: 1,
      cooldown: 2,
    });
    expect(
      survivalView(hit.session).combat?.forecasts?.map(({ action }) => action),
    ).toEqual(["ATTACK", "GUARD"]);
    expect(() => sampleAnswer(hit.session, true, "SKILL")).toThrow(
      "VALIDATION_FAILED",
    );
    expect(sampleAnswer(game, true, "ATTACK").feedback).toMatchObject({
      enemyShield: true,
      damage: 10,
    });
  });

  it("spends one energy to block a Charge and deals less damage against Leaf", () => {
    const first = battle();
    expect(() => sampleAnswer(first, true, "GUARD")).toThrow(
      "VALIDATION_FAILED",
    );
    const charge = sampleAnswer(first, true, "ATTACK").session;
    expect(survivalView(charge).combat?.intent).toBe("CHARGE");
    const forecast = survivalView(charge).combat?.forecasts?.find(
      ({ action }) => action === "GUARD",
    );
    expect(forecast).toMatchObject({
      cost: 1,
      hit: { damage: 20 },
      miss: { blocked: true, healthLost: 0 },
    });
    const guarded = sampleAnswer(charge, false, "GUARD");
    expect(guarded.feedback).toMatchObject({ blocked: true, healthLost: 0 });
    expect(guarded.session.combat?.energy).toBe(0);
    expect(sampleAnswer(charge, false, "ATTACK").feedback.healthLost).toBe(1);
    const leaf = sampleAnswer(charge, true, "ATTACK").session;
    expect(survivalView(leaf).combat?.intent).toBe("LEAF");
    expect(sampleAnswer(leaf, true, "GUARD").feedback.damage).toBe(10);
  });

  it("telegraphs drain with energy at risk, protects it with Guard and rotates to Leaf", () => {
    let game = battle();
    while (survivalView(game).combat?.intent !== "FRENZY") {
      expect(game.question).not.toBeNull();
      game = sampleAnswer(game, true, "ATTACK").session;
    }
    const view = survivalView(game);
    expect(view).toMatchObject({
      bossPhase: "ENRAGED",
      combat: { energyLoss: 2 },
    });
    const guard = view.combat?.forecasts?.find(
      ({ action }) => action === "GUARD",
    );
    const attack = view.combat?.forecasts?.find(
      ({ action }) => action === "ATTACK",
    );
    expect(guard?.miss).toMatchObject({
      healthLost: 0,
      energyLost: 0,
      blocked: true,
    });
    expect(attack?.miss).toMatchObject({ healthLost: 1, energyLost: 2 });
    const missed = sampleAnswer(game, false, "ATTACK");
    expect(missed.feedback).toMatchObject({ healthLost: 1, energyLost: 2 });
    expect(sampleAnswer(game, false, "GUARD").feedback).toMatchObject({
      energyLost: 0,
      blocked: true,
    });
    expect(survivalView(missed.session).combat?.intent).toBe("LEAF");
    expect(
      survivalView({ ...game, combat: { ...game.combat!, energy: 0 } }).combat
        ?.intent,
    ).toBe("BREATH");
  });
});
