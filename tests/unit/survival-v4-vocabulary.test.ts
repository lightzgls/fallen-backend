import { expect, it } from "vitest";
import {
  answerSurvivalV4Run,
  beginSurvivalV4Encounter,
  chooseSurvivalV4Upgrade,
  newSurvivalV4Run,
  survivalV4View,
} from "../../functions/src/domain/survival-v4-journey.js";
import {
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
} from "../../functions/src/domain/survival-v4-combat.js";
import type { SurvivalV4Question } from "../../functions/src/domain/survival-v4-questions.js";

const question: SurvivalV4Question = {
  id: "question",
  kind: "SYNONYM",
  prompt: "brave",
  options: ["bold", "book", "apple", "train"],
  letters: [],
  wordId: "brave",
  wordVersion: 2,
  senseId: "brave-adj",
  solution: "bold",
  meaning: "can đảm",
  correctChoice: 0,
  vocabulary: [
    { wordId: "brave", wordVersion: 2, senseId: "brave-adj", primary: true },
    { wordId: "bold", wordVersion: 3, senseId: "bold-adj", primary: true },
    { wordId: "book", wordVersion: 1, senseId: "book-noun", primary: false },
  ],
};

it.each(["JOURNEY", "ENDLESS"] as const)(
  "reveals resolved word identities only after answering in %s",
  (mode) => {
    let run = newSurvivalV4Run("run", "seed", [], mode);
    run = chooseSurvivalV4Upgrade(run, run.draft!.options[0]);
    run = beginSurvivalV4Encounter(run);
    run = {
      ...run,
      question,
      turn: issueSurvivalV4Question(
        chooseSurvivalV4Action(run.turn!, "ATTACK"),
        question.id,
      ),
    };
    expect(run.lastVocabulary).toBeUndefined();
    expect(survivalV4View(run).question).not.toHaveProperty("vocabulary");
    const next = answerSurvivalV4Run(run, question.id, 0);
    expect(next.lastVocabulary).toEqual(
      mode === "ENDLESS"
        ? { questionId: question.id, words: question.vocabulary }
        : undefined,
    );
    expect(survivalV4View(next)).not.toHaveProperty("lastVocabulary");
  },
);
