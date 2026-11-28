import { z } from "zod";
import { objectId, sourceSchema, version } from "../domain/values.js";
import type { Actor } from "./callable.js";
import type { SourceRead } from "../domain/dictionary/source.js";
import type { SurvivalSession } from "../domain/survival.js";
import type { Data } from "../shared/types.js";
import type { LearningContext } from "./learning/store.js";

export const survivalSourceInput = z.object({ source: sourceSchema }).strict();
export const startSurvivalInput = survivalSourceInput.extend({
  commandId: objectId,
  challengeMode: z.enum(["MIXED", "MIXED_WITH_AUDIO"]).optional(),
});
export const survivalSessionInput = z.object({ sessionId: objectId }).strict();
export const survivalWriteInput = survivalSessionInput.extend({
  commandId: objectId,
  expectedVersion: version,
});
export const survivalAnswerInput = survivalWriteInput
  .extend({
    questionId: objectId,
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
export const survivalContinueInput = survivalWriteInput.extend({
  review: z.boolean(),
});

export interface SurvivalReader {
  source(source: z.output<typeof sourceSchema>): Promise<SourceRead>;
  synonyms?(words: SourceRead["words"]): Promise<Map<string, string[]>>;
  listenable?(wordIds: string[]): Promise<Set<string>>;
  session(id: string): Promise<SurvivalSession | undefined>;
}

export interface SurvivalWriter
  extends
    SurvivalReader,
    Pick<LearningContext, "day" | "summary" | "saveDay" | "saveSummary"> {
  save(session: SurvivalSession): void;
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
