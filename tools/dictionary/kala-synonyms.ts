import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import { hash } from "../../functions/src/shared/values.js";
import { reviewManifestSchema, type DictionaryManifest } from "./manifest.js";

type Connection = DictionaryManifest["connections"][number];
type Word = DictionaryManifest["words"][number];
const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const synonymsSchema = z
  .object({
    schemaVersion: z.literal(1),
    sourceSha256: checksum,
    manifestSha256: checksum,
    policy: z.literal("reciprocal-section-3-unique-part-of-speech-sense-v1"),
    stats: z.record(z.string(), z.number().int().nonnegative()),
    connections: reviewManifestSchema.shape.connections,
  })
  .strict();

export function parseKalaSynonyms(raw: unknown, manifest: string) {
  const data = synonymsSchema.parse(raw);
  const expected = createHash("sha256").update(manifest).digest("hex");
  if (
    data.manifestSha256 !== expected ||
    data.stats.connections !== data.connections.length
  ) {
    throw new Error("KALA synonyms do not match the lexical manifest.");
  }
  if (data.connections.some((connection) => connection.type !== "SYNONYM")) {
    throw new Error("KALA synonyms cannot contain other relation types.");
  }
  return data;
}

export async function loadKalaSynonyms(
  manifest: string,
  dataset: string | URL,
) {
  const location = dataset instanceof URL ? dataset : pathToFileURL(dataset);
  let content: string;
  try {
    content = await readFile(
      new URL("connections.review.json", location),
      "utf8",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return parseKalaSynonyms(JSON.parse(content), manifest);
}

export function mergeKalaConnections(
  existing: Connection[],
  incoming: Connection[],
  sourceWords: Word[],
  words: Map<string, Word>,
  owners: Map<string, string>,
) {
  const canonical = new Map(
    sourceWords.map((word) => [
      word.wordId,
      owners.get(normalizeKey(word.spelling)),
    ]),
  );
  const merged = new Map<string, Connection>();
  for (const [connections, imported] of [
    [existing, false],
    [incoming, true],
  ] as const) {
    for (const connection of connections) {
      const sourceWordId = imported
        ? canonical.get(connection.sourceWordId)
        : connection.sourceWordId;
      const targetWordId = imported
        ? canonical.get(connection.targetWordId)
        : connection.targetWordId;
      const source = sourceWordId ? words.get(sourceWordId) : undefined;
      const target = targetWordId ? words.get(targetWordId) : undefined;
      if (!source || !target)
        throw new Error("KALA synonym endpoint is missing.");
      if (source.wordId === target.wordId) continue;
      const value = {
        ...connection,
        sourceWordId: source.wordId,
        sourceWordVersion: source.version,
        targetWordId: target.wordId,
        targetWordVersion: target.version,
      };
      const { dictionaryRefs, ...identity } = value;
      const key = hash(identity);
      const prior = merged.get(key);
      const refs = new Map(
        [...(prior?.dictionaryRefs ?? []), ...dictionaryRefs].map((ref) => [
          hash(ref),
          ref,
        ]),
      );
      merged.set(key, { ...value, dictionaryRefs: [...refs.values()] });
    }
  }
  return [...merged.values()];
}
