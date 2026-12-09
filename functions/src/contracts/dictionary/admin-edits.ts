import { z } from "zod";
import { commandId, identifier, version } from "../../shared/validation.js";

const text = (max: number) => z.string().trim().min(1).max(max);
const meaning = z
  .strictObject({
    id: identifier,
    partOfSpeech: text(100),
    text: text(1000),
    example: text(1000).optional(),
    exampleTranslation: text(1000).optional(),
    imageAssetId: identifier.optional(),
    imageAlt: text(300).optional(),
  })
  .refine(
    (value) =>
      Boolean(value.example) === Boolean(value.exampleTranslation) &&
      Boolean(value.imageAssetId) === Boolean(value.imageAlt),
    "Ví dụ cần bản dịch và ảnh cần mô tả.",
  );
const entry = z.strictObject({
  spelling: text(200),
  phonetic: text(200).optional(),
  otherSpellings: z.array(text(200)).max(20),
  meanings: z
    .array(meaning)
    .min(1)
    .max(60)
    .refine(
      (items) => new Set(items.map(({ id }) => id)).size === items.length,
    ),
});
const common = {
  wordId: identifier,
  releaseId: identifier,
  baseVersion: version,
};
export const dictionaryEditSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...common,
    operation: z.literal("UPSERT"),
    entry,
    authorizedImageIds: z.array(identifier).max(60),
  }),
  z.strictObject({ ...common, operation: z.literal("RETIRE") }),
  z.strictObject({ ...common, operation: z.literal("DISCARD") }),
]);
export const saveDictionaryEditSchema = z.strictObject({
  change: dictionaryEditSchema,
  expectedVersion: version,
  commandId,
});
export const listDictionaryEditsSchema = z.strictObject({
  after: identifier.optional(),
});
