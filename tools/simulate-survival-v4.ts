import {
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
} from "../functions/src/domain/survival-v4-combat.js";
import {
  answerSurvivalV4Run,
  beginSurvivalV4Encounter,
  chooseSurvivalV4Rest,
  chooseSurvivalV4Upgrade,
  newSurvivalV4Run,
  survivalV4Encounters,
  type SurvivalV4Run,
} from "../functions/src/domain/survival-v4-journey.js";
import {
  nextSurvivalV4Question,
  type SurvivalV4Question,
  type SurvivalV4Vocabulary,
} from "../functions/src/domain/survival-v4-questions.js";
import type { SurvivalV4UpgradeId } from "../functions/src/domain/survival-v4-upgrades.js";
import { hash } from "../functions/src/shared/values.js";

const builds = {
  fire: ["C01", "R03", "R04", "E01", "R08"],
  clones: ["C02", "R01", "R02", "E02", "R08"],
  fortress: ["C04", "C07", "R05", "E04", "R08"],
  sage: ["C03", "C08", "R06", "E06", "R08"],
  common: ["C05", "C02", "C01", "C04", "C06", "C07", "C03", "C08"],
} satisfies Record<string, SurvivalV4UpgradeId[]>;
const tactics = [
  "attack",
  "guard-danger",
  "alternate-guard",
  "guard-heavy",
  "guard-late",
] as const;
type Tactic = (typeof tactics)[number];

type SimulationStep =
  | { kind: "checkpoint"; before: SurvivalV4Run; after: SurvivalV4Run }
  | {
      kind: "turn";
      before: SurvivalV4Run;
      after: SurvivalV4Run;
      action: "ATTACK" | "GUARD";
    };

const vocabulary: SurvivalV4Vocabulary = {
  words: [
    ["journey", "hành trình", "Our journey took three days."],
    ["station", "nhà ga", "Meet me at the station."],
    ["ticket", "vé", "Keep your ticket until the end of the trip."],
    ["arrival", "sự đến nơi", "We waited for the arrival of the bus."],
    ["luggage", "hành lý", "The luggage is in the back of the car."],
    ["platform", "sân ga", "The train leaves from the second platform."],
    ["book", "đặt chỗ", "We book our seats early."],
    ["request", "yêu cầu", "I received a request for help."],
  ].map(([spelling, text, example]) => ({
    wordId: spelling,
    wordVersion: 1,
    word: { spelling, meanings: [{ id: "sample", text, example }] },
  })),
};

function nextCheckpoint(
  run: SurvivalV4Run,
  build: SurvivalV4UpgradeId[],
  heroMaxHp: number,
) {
  if (run.draft) {
    const options = run.draft.options;
    const pick = build.find((id) => options.includes(id)) ?? options[0];
    if (!pick) throw new Error(`Empty draft in ${run.seed} at win ${run.wins}`);
    return chooseSurvivalV4Upgrade(run, pick);
  }
  if (run.rest) {
    const choice =
      run.heroHp < heroMaxHp ? "HEAL" : run.tokens < 2 ? "TOKEN" : "PASS";
    return chooseSurvivalV4Rest(run, choice);
  }
  return beginSurvivalV4Encounter(run);
}

function actionFor(run: SurvivalV4Run, tactic: Tactic) {
  const turn = run.turn;
  if (!turn || turn.phase !== "CHOOSE_ACTION") throw new Error("Missing turn");
  const { combat, intent, rules } = turn;
  const canFinishWithAttack =
    combat.enemyHp + combat.enemyShieldHp <= rules.attackDamage;
  if (tactic === "attack" || intent.kind !== "ATTACK" || canFinishWithAttack)
    return "ATTACK";
  const dangerous =
    intent.damage >= rules.attackDamage ||
    intent.damage >= combat.heroHp + (combat.heroShieldHp ?? 0);
  const alternate =
    tactic === "alternate-guard" && run.encounterTurns % 2 === 0;
  const shield = combat.heroShieldHp ?? 0;
  const lateJourney = survivalV4Encounters[run.wins].stage >= 3;
  const guardFrequently =
    tactic === "guard-heavy" || (tactic === "guard-late" && lateJourney);
  const savesHp =
    guardFrequently && intent.damage > Math.max(shield, intent.guardedDamage);
  return dangerous || alternate || savesHp ? "GUARD" : "ATTACK";
}

function choiceFor(question: SurvivalV4Question, correct: boolean) {
  if (question.kind !== "SPELLING") {
    return correct
      ? question.correctChoice
      : (question.correctChoice + 1) % question.options.length;
  }
  if (correct) return question.solution;
  const letters = [...question.solution];
  const other = letters.findIndex((letter) => letter !== letters[0]);
  if (other < 0) throw new Error("No distinct spelling answer");
  [letters[0], letters[other]] = [letters[other], letters[0]];
  return letters.join("");
}

function play(
  seed: number,
  build: SurvivalV4UpgradeId[],
  accuracy: number,
  tactic: Tactic,
  record?: (step: SimulationStep) => void,
) {
  let run = newSurvivalV4Run(`sample-${seed}`, `balance-${seed}`);
  const heroMaxHp = run.heroHp;
  for (let step = 0; step < 500; step++) {
    if (run.status === "WON" || run.status === "LOST") break;
    if (run.status === "CHECKPOINT") {
      const after = nextCheckpoint(run, build, heroMaxHp);
      record?.({ kind: "checkpoint", before: run, after });
      run = after;
      continue;
    }
    const question = nextSurvivalV4Question(
      vocabulary,
      run.seed,
      run.answers,
      run.wins,
      run.recent,
      run.misses,
    );
    const action = actionFor(run, tactic);
    const turn = issueSurvivalV4Question(
      chooseSurvivalV4Action(run.turn!, action),
      question.id,
    );
    const roll =
      parseInt(hash({ seed, answer: run.answers }).slice(0, 8), 16) / 2 ** 32;
    const after = answerSurvivalV4Run(
      { ...run, question, turn },
      question.id,
      choiceFor(question, roll < accuracy),
    );
    record?.({ kind: "turn", before: run, after, action });
    run = after;
  }
  return {
    seed,
    tactic,
    status: run.status,
    wins: run.wins,
    questions: run.answers,
    correct: run.correct,
    hp: run.heroHp,
    encounter:
      survivalV4Encounters[Math.min(run.wins, survivalV4Encounters.length - 1)]
        .enemy,
    upgrades: run.upgraded,
  };
}

function traceStep(step: SimulationStep) {
  const { before, after } = step;
  const encounter = survivalV4Encounters[before.wins].enemy;
  const change = {
    encounter,
    heroHp: [before.heroHp, after.heroHp],
    energy: [before.energy, after.energy],
  };
  if (step.kind === "turn") {
    return {
      ...change,
      turn: before.encounterTurns + 1,
      intent: before.turn?.intent,
      action: step.action,
      enemyHp: [before.turn?.combat.enemyHp, after.turn?.combat.enemyHp],
      shieldHp: [
        before.turn?.combat.enemyShieldHp,
        after.turn?.combat.enemyShieldHp,
      ],
      outcome: after.status,
    };
  }
  if (before.draft) {
    const upgrade = before.draft.options.find(
      (option) => before.upgraded[option] !== after.upgraded[option],
    );
    return { ...change, options: before.draft.options, upgrade };
  }
  if (before.rest) return { ...change, tickets: [before.tokens, after.tokens] };
  return { ...change, battleStarted: true };
}

function countWins(results: ReturnType<typeof play>[]) {
  return results.filter(({ status }) => status === "WON").length;
}

function summarize(results: ReturnType<typeof play>[]) {
  const questionCounts = results
    .map(({ questions }) => questions)
    .sort((a, b) => a - b);
  const winningQuestions = results
    .filter(({ status }) => status === "WON")
    .map(({ questions }) => questions)
    .sort((a, b) => a - b);
  const totalAnswers = results.reduce(
    (sum, { questions }) => sum + questions,
    0,
  );
  const totalCorrect = results.reduce((sum, { correct }) => sum + correct, 0);
  return {
    victories: winningQuestions.length,
    defeats: results.filter(({ status }) => status === "LOST").length,
    unfinished: results.filter(
      ({ status }) => status === "CHECKPOINT" || status === "BATTLE",
    ).length,
    reachedBoss: results.filter(({ encounter }) => encounter === "FIRE_WORM")
      .length,
    observedAccuracy: totalCorrect / totalAnswers,
    medianQuestions: questionCounts[Math.ceil(questionCounts.length / 2) - 1],
    p90Questions: questionCounts[Math.ceil(questionCounts.length * 0.9) - 1],
    medianWinningQuestions:
      winningQuestions[Math.ceil(winningQuestions.length / 2) - 1] ?? null,
  };
}

const [mode, seedArgument, buildArgument] = process.argv.slice(2);
if (mode === "--trace") {
  const seed = Number(seedArgument);
  const build = Object.entries(builds).find(([name]) => name === buildArgument);
  if (!Number.isSafeInteger(seed) || seed < 1 || !build) {
    throw new Error(
      `Use: tsx tools/simulate-survival-v4.ts --trace <seed> <${Object.keys(builds).join("|")}>`,
    );
  }
  const [name, priorities] = build;
  const traces = tactics.map((tactic) => {
    const steps: ReturnType<typeof traceStep>[] = [];
    const result = play(seed, priorities, 1, tactic, (step) =>
      steps.push(traceStep(step)),
    );
    return { result, steps };
  });
  console.log(JSON.stringify({ seed, build: name, traces }, null, 2));
  if (
    traces.some(
      ({ result }) =>
        result.status === "BATTLE" || result.status === "CHECKPOINT",
    )
  )
    process.exitCode = 1;
} else {
  simulateMatrix();
}

function simulateMatrix() {
  const runs = Number(mode ?? 64);
  const firstSeed = Number(seedArgument ?? 1);
  if (
    !Number.isSafeInteger(runs) ||
    runs < 1 ||
    !Number.isSafeInteger(firstSeed) ||
    firstSeed < 1 ||
    !Number.isSafeInteger(firstSeed + runs - 1)
  ) {
    throw new Error(
      "Use: tsx tools/simulate-survival-v4.ts [runs] [firstSeed]",
    );
  }

  const seeds = Array.from({ length: runs }, (_, index) => firstSeed + index);
  const matrix = [];
  const perfectAccuracy = [];
  for (const [build, priorities] of Object.entries(builds)) {
    for (const accuracy of [0.5, 0.7, 0.85, 1]) {
      const outcomes = tactics.map((tactic) =>
        seeds.map((seed) => play(seed, priorities, accuracy, tactic)),
      );
      for (const [index, tactic] of tactics.entries()) {
        matrix.push({
          build,
          accuracy,
          tactic,
          runs,
          ...summarize(outcomes[index]),
        });
      }
      if (accuracy !== 1) continue;
      const attackDefeatRetries = outcomes[0].flatMap((baseline, index) =>
        baseline.status === "LOST"
          ? [
              {
                seed: baseline.seed,
                encounter: baseline.encounter,
                winningTactics: outcomes
                  .slice(1)
                  .map((results) => results[index])
                  .filter(({ status }) => status === "WON")
                  .map(({ tactic }) => tactic),
              },
            ]
          : [],
      );
      perfectAccuracy.push({
        build,
        attackLosses: attackDefeatRetries.length,
        rescuedByGuard: attackDefeatRetries.filter(
          ({ winningTactics }) => winningTactics.length > 0,
        ).length,
        attackDefeatRetries,
        noVictoryInSample: seeds.flatMap((seed, index) => {
          const attempts = outcomes.map((results) => results[index]);
          return countWins(attempts) === 0 ? [{ seed, attempts }] : [];
        }),
      });
    }
  }
  console.log(
    JSON.stringify(
      { firstSeed, runsPerCombination: runs, matrix, perfectAccuracy },
      null,
      2,
    ),
  );
  if (matrix.some(({ unfinished }) => unfinished !== 0)) process.exitCode = 1;
}
