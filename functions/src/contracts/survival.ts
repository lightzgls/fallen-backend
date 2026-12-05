import { z } from "zod";
import {
  objectId,
  sourceSchema,
  version,
  type Source,
} from "../domain/values.js";
import type { Actor } from "./callable.js";
import type { SourceRead } from "../domain/dictionary/source.js";
import { survivalSkills, type SurvivalSession } from "../domain/survival.js";
import {
  balancedCombatRules,
  currentCombatRules,
  dragonCombatRules,
  survivalCommands,
  tacticalCombatRules,
} from "../domain/survival-combat.js";
import type { Data } from "../shared/types.js";
import type { LearningContext } from "./learning/store.js";

export const survivalSourceInput = z.object({ source: sourceSchema }).strict();
export const survivalEligibleInput = survivalSourceInput.extend({
  includeLoot: z.boolean().optional(),
  includeJourney: z.boolean().optional(),
});
export const startSurvivalInput = survivalSourceInput.extend({
  commandId: objectId,
  challengeMode: z.enum(["MIXED", "MIXED_WITH_AUDIO"]).optional(),
  skill: z.enum(survivalSkills).optional(),
  tactical: z.boolean().optional(),
  combatRules: z
    .union([
      z.literal(tacticalCombatRules),
      z.literal(dragonCombatRules),
      z.literal(balancedCombatRules),
      z.literal(currentCombatRules),
    ])
    .optional(),
  stage: z.number().int().positive().optional(),
  relaxed: z.boolean().optional(),
});
export const survivalSessionInput = z.object({ sessionId: objectId }).strict();
export const survivalWriteInput = survivalSessionInput.extend({
  commandId: objectId,
  expectedVersion: version,
});
export const survivalAnswerInput = survivalWriteInput
  .extend({
    questionId: objectId,
    action: z.enum(survivalCommands).optional(),
    responseMs: z.number().int().min(0).max(86_400_000).optional(),
    choice: z.number().int().min(0).max(3).optional(),
    typedAnswer: z
      .string()
      .regex(/^[a-zA-Z]{3,12}$/)
      .optional(),
  })
  .refine(
    (input) =>
      (input.choice === undefined) !== (input.typedAnswer === undefined),
  );
export const survivalContinueInput = survivalWriteInput
  .extend({
    review: z.boolean(),
    skill: z.enum(survivalSkills).optional(),
    replay: z.enum(["WAVE", "STAGE"]).optional(),
  })
  .refine(
    (input) =>
      !input.review ||
      (input.skill === undefined && input.replay === undefined),
  );

export interface SurvivalReader {
  source(source: z.output<typeof sourceSchema>): Promise<SourceRead>;
  duePlans?: LearningContext["duePlans"];
  rememberedMemories?: LearningContext["rememberedMemories"];
  unlockedStage?(source: Source): Promise<number>;
  latestSession?(): Promise<string | undefined>;
  synonyms?(words: SourceRead["words"]): Promise<Map<string, string[]>>;
  listenable?(wordIds: string[]): Promise<Set<string>>;
  session(id: string): Promise<SurvivalSession | undefined>;
  leaves(): Promise<number>;
}

export interface SurvivalWriter
  extends
    SurvivalReader,
    Pick<LearningContext, "day" | "summary" | "saveDay" | "saveSummary"> {
  save(session: SurvivalSession): void;
  saveEncounter(
    word: { wordId: string; senseId: string },
    correct?: boolean,
  ): void;
  saveLeaves(leaves: number): void;
  saveUnlockedStage?(source: Source, stage: number): void;
  saveLatestSession?(id: string): void;
}

export interface SurvivalStore {
  read<T>(
    actor: Actor,
    run: (reader: SurvivalReader) => Promise<T>,
  ): Promise<T>;
  command(
    actor: Actor,
    name: string,
    input: Data,
    run: (writer: SurvivalWriter, now: Date) => Promise<Data>,
  ): Promise<Data>;
}
