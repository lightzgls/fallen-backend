import { z } from "zod";
import { objectId, version } from "../../domain/values.js";

export const getSpeechSchema = z.object({ wordId: objectId }).strict();
export type GetSpeechInput = z.output<typeof getSpeechSchema>;
export const saveSpeechSchema = z
  .object({
    wordId: objectId,
    listenAllowed: z.boolean(),
    expectedVersion: version,
    commandId: objectId,
  })
  .strict();
export type SaveSpeechInput = z.output<typeof saveSpeechSchema>;
