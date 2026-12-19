import { z } from "zod";
import type { Actor } from "./callable.js";
import type { LearningContext } from "./learning/store.js";
import type {
  SurvivalV4Miss,
  SurvivalV4Question,
  SurvivalV4Vocabulary,
} from "../domain/survival-v4-questions.js";
import { survivalV4Actions } from "../domain/survival-v4-combat.js";
import type {
  SurvivalV4Mode,
  SurvivalV4Run,
} from "../domain/survival-v4-journey.js";
import { survivalV4UpgradeIds } from "../domain/survival-v4-upgrades.js";
import type { Data } from "../shared/types.js";
import { commandId, identifier, version } from "../shared/validation.js";

const mode = z.enum(["JOURNEY", "ENDLESS"]).optional();
export const getSurvivalV4Input = z
  .object({ runId: identifier.optional(), mode })
  .strict();
export const getSurvivalV4SummaryInput = z
  .object({ runId: identifier })
  .strict();
export const survivalV4Write = z
  .object({ runId: identifier, commandId, expectedVersion: version })
  .strict();
export const startSurvivalV4Input = z.union([
  z.object({ commandId, mode }).strict(),
  survivalV4Write.extend({ mode }),
]);
export const chooseSurvivalV4ActionInput = survivalV4Write.extend({
  action: z.enum(survivalV4Actions),
  canListen: z.boolean().optional(),
  lookedUpWordIds: z.array(identifier).optional(),
});
export const fallbackSurvivalV4ListeningInput = survivalV4Write.extend({
  questionId: identifier,
});
export const chooseSurvivalV4UpgradeInput = survivalV4Write.extend({
  upgradeId: z.enum(survivalV4UpgradeIds),
});
export const chooseSurvivalV4RestInput = survivalV4Write.extend({
  choice: z.enum(["HEAL", "TOKEN", "PASS"]),
});
export const answerSurvivalV4Input = survivalV4Write.extend({
  questionId: identifier,
  choice: z.union([
    z.number().int().min(0).max(3),
    z.string().regex(/^[a-zA-Z]{3,12}$/),
  ]),
  responseMs: z.number().int().min(0).max(86_400_000).optional(),
});

export interface SurvivalV4Reader {
  run(id: string): Promise<SurvivalV4Run | undefined>;
  latest(mode?: SurvivalV4Mode): Promise<string | undefined>;
  endlessRecord(): Promise<number>;
  firstBossRunId(): Promise<string | undefined>;
  practicedWords(id: string): Promise<SurvivalV4Practice[]>;
  vocabulary(
    words: NonNullable<SurvivalV4Question["vocabulary"]>,
  ): Promise<Data[]>;
}

export interface SurvivalV4WordCopy {
  spelling: string;
  meaning: string;
  example?: string;
}

export interface SurvivalV4Practice extends SurvivalV4WordCopy {
  wordId: string;
  senseId: string;
  correct: number;
  incorrect: number;
  needsReview?: boolean;
}

export interface SurvivalV4LookupHistory {
  saved: string[];
  legacy: string[];
}

export interface SurvivalV4Writer
  extends
    SurvivalV4Reader,
    Pick<LearningContext, "day" | "summary" | "saveDay" | "saveSummary"> {
  history(
    canListen: boolean,
    lookedUpWordIds: string[],
    misses: SurvivalV4Miss[],
    run?: SurvivalV4Run,
  ): Promise<SurvivalV4Vocabulary>;
  consumeDiscovery(question: SurvivalV4Question): void;
  pendingReviews(): Promise<{
    misses: SurvivalV4Miss[];
    saveBackfill?: () => void;
  }>;
  lookupHistory(run: SurvivalV4Run): Promise<SurvivalV4LookupHistory>;
  saveLookupHistory(
    run: SurvivalV4Run,
    history: SurvivalV4LookupHistory,
    validated?: string[],
  ): void;
  saveRun(run: SurvivalV4Run): void;
  saveLatest(id: string, mode?: SurvivalV4Mode): void;
  saveEndlessRecord(wins: number): void;
  saveFirstBossRun(id: string): void;
  saveAnswer(
    runId: string,
    questionId: string,
    answer: Data & {
      wordId: string;
      senseId: string;
      kind: SurvivalV4Question["kind"];
      correct: boolean;
      reviewState?: "PENDING" | "RESOLVED";
      wordCopy?: SurvivalV4WordCopy;
    },
  ): void;
}

export interface SurvivalV4Store {
  read<T>(
    actor: Actor,
    read: (ctx: SurvivalV4Reader) => Promise<T>,
  ): Promise<T>;
  command(
    actor: Actor,
    name: string,
    input: Data,
    write: (ctx: SurvivalV4Writer, now: Date) => Promise<Data>,
  ): Promise<Data>;
}
