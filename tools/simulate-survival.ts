import { pathToFileURL } from "node:url";
import {
  answerSurvivalQuestion,
  newSurvival,
  survivalView,
  type SurvivalSession,
  type SurvivalSkill,
} from "../functions/src/domain/survival.js";
import {
  balancedCombatRules,
  currentCombatRules,
  minimumSurvivalWords,
  type SurvivalCombatRules,
  type SurvivalCommand,
} from "../functions/src/domain/survival-combat.js";
import {
  eligibleSurvivalWords,
  survivalWords,
} from "../functions/src/domain/survival-questions.js";

const travelWords = [
  ["journey", "hành trình"],
  ["reservation", "sự đặt trước"],
  ["available", "có sẵn"],
  ["station", "nhà ga"],
  ["ticket", "vé"],
  ["arrival", "sự đến nơi"],
  ["depart", "khởi hành"],
  ["return", "trở về"],
  ["luggage", "hành lý"],
  ["platform", "sân ga"],
  ["book", "đặt chỗ"],
  ["request", "yêu cầu"],
] as const;

const bank = survivalWords(
  travelWords.map(([spelling, text]) => ({
    wordId: spelling,
    wordVersion: 1,
    word: { spelling, meanings: [{ text }] },
  })),
);
const eligible = eligibleSurvivalWords(bank);

export function sampleBattle(
  seed: number,
  relaxed = false,
  skill: SurvivalSkill = "BASIC",
  rulesVersion: SurvivalCombatRules = balancedCombatRules,
) {
  if (eligible.length !== minimumSurvivalWords)
    throw new Error("Unexpected simulation bank size");
  return newSurvival(
    `sample-${seed}`,
    { sourceType: "PERSONAL_VOCABULARY" },
    bank,
    eligible,
    {
      skill,
      combat: { energy: 0, cooldown: 0, rulesVersion },
      relaxed,
    },
  );
}

export function sampleAnswer(
  session: SurvivalSession,
  correct: boolean,
  action: SurvivalCommand,
) {
  const question = session.question;
  if (!question) throw new Error("The battle has no next question");
  const answer = question.options.indexOf(question.solution ?? question.wordId);
  if (answer < 0) throw new Error("The answer is missing from the choices");
  const choice = correct ? answer : (answer + 1) % question.options.length;
  return answerSurvivalQuestion(session, question.id, choice, action);
}

function randomFrom(seed: number) {
  let value = seed;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 2 ** 32;
  };
}

type Strategy = "basic" | "tactical" | "wasteful";

function chooseAction(
  game: SurvivalSession,
  strategy: Strategy,
): SurvivalCommand {
  if (strategy === "basic") return "ATTACK";
  const view = survivalView(game);
  const combat = view.combat;
  if (!combat) return "ATTACK";
  const canFire = combat.energy >= combat.skillCost && combat.cooldown === 0;
  if (strategy === "wasteful") {
    if (canFire) return "SKILL";
    return combat.energy >= combat.guardCost ? "GUARD" : "ATTACK";
  }
  if (
    canFire &&
    (combat.absorbsBonus || view.enemyHealth >= view.baseDamage * 2)
  )
    return "SKILL";
  if (
    combat.energy >= combat.guardCost &&
    !combat.shieldTurns &&
    combat.heartLoss > 0 &&
    (game.health === 1 ||
      combat.energyLoss > 0 ||
      (combat.intent === "CHARGE" && combat.energy >= 2))
  )
    return "GUARD";
  return "ATTACK";
}

export function simulateSurvival(
  runs: number,
  accuracy: number,
  strategy: Strategy,
  relaxed = false,
) {
  let wins = 0;
  let turns = 0;
  let damage = 0;
  let energy = 0;
  let uses = 0;
  let bossEntries = 0;
  let limits = 0;
  let invalid = 0;
  for (let seed = 1; seed <= runs; seed++) {
    const random = randomFrom(seed);
    let game = sampleBattle(
      seed,
      relaxed,
      strategy === "basic" ? "BASIC" : "FIRE",
      currentCombatRules,
    );
    while (
      game.status === "ACTIVE" &&
      game.attempts.length < (game.questionLimit ?? 0)
    ) {
      const result = sampleAnswer(
        game,
        random() < accuracy,
        chooseAction(game, strategy),
      );
      game = result.session;
      damage += result.feedback.damage;
      energy += game.combat?.energy ?? 0;
    }
    const finished = survivalView(game);
    wins += Number(game.status === "WON");
    turns += game.attempts.length;
    uses += game.combat?.skillUses ?? 0;
    bossEntries += Number(finished.round === 3);
    limits += Number(game.endReason === "QUESTION_LIMIT");
    invalid += Number(
      game.status === "ACTIVE" ||
        game.question != null ||
        (game.status === "WON") !== (finished.enemyHealth === 0) ||
        (accuracy === 1 && game.status !== "WON"),
    );
  }
  return {
    accuracy,
    strategy,
    relaxed,
    runs,
    wins,
    winRate: wins / runs,
    meanTurns: turns / runs,
    meanQuestions: turns / runs,
    meanDamage: damage / runs,
    meanEnergy: energy / turns,
    meanSkillUses: uses / runs,
    bossCompletionRate: bossEntries ? wins / bossEntries : 0,
    questionLimitCount: limits,
    unwinnableStateCount: invalid,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const runs = Number(process.argv[2] ?? 1000);
  if (!Number.isSafeInteger(runs) || runs < 1)
    throw new Error("Specify a positive run count");
  const report = [0.6, 0.7, 0.85, 1].flatMap((accuracy) =>
    (["basic", "tactical", "wasteful"] as const).map((strategy) =>
      simulateSurvival(runs, accuracy, strategy),
    ),
  );
  report.push(simulateSurvival(runs, 0.6, "basic", true));
  console.table(report);
  if (report.some((result) => result.unwinnableStateCount > 0))
    process.exitCode = 1;
}
