import { readFileSync } from "node:fs";
import { z } from "zod";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import { identifier } from "../../functions/src/shared/validation.js";

const nonemptyText = z.string().trim().min(1);
const levels = ["A1", "A2", "B1"] as const;

const seedSchema = z.strictObject({
  schemaVersion: z.literal(1),
  datasetId: identifier,
  source: z.strictObject({
    id: identifier,
    name: nonemptyText,
    difficulty: nonemptyText,
  }),
  topics: z.record(identifier, nonemptyText),
  senses: z
    .array(
      z.strictObject({
        wordId: identifier,
        meaningId: identifier,
        spelling: nonemptyText,
        partOfSpeech: nonemptyText,
        cefr: z.enum(levels),
        topicIds: z.array(identifier).min(1),
        text: nonemptyText,
        example: nonemptyText,
        exampleTranslation: nonemptyText,
      }),
    )
    .min(1),
});

const path = process.argv[2] ?? new URL("./seed.json", import.meta.url);
const seed = seedSchema.parse(JSON.parse(readFileSync(path, "utf8")));
const topicCounts = new Map(
  Object.keys(seed.topics).map((id) => [id, { A1: 0, A2: 0, B1: 0 }]),
);
const spellingByWord = new Map<string, string>();
const meanings = new Set<string>();
let sharedSenses = 0;

for (const sense of seed.senses) {
  if (meanings.has(sense.meaningId)) {
    throw new Error(`Duplicate meaning ID: ${sense.meaningId}`);
  }
  meanings.add(sense.meaningId);

  const spelling = normalizeKey(sense.spelling);
  if (
    !spelling ||
    (spellingByWord.has(sense.wordId) &&
      spellingByWord.get(sense.wordId) !== spelling)
  ) {
    throw new Error(`Invalid or conflicting spelling: ${sense.wordId}`);
  }
  spellingByWord.set(sense.wordId, spelling);

  if (sense.topicIds.length !== new Set(sense.topicIds).size) {
    throw new Error(`Duplicate topic link: ${sense.meaningId}`);
  }
  if (sense.topicIds.length > 1) sharedSenses++;
  for (const topicId of sense.topicIds) {
    const counts = topicCounts.get(topicId);
    if (!counts)
      throw new Error(`Unknown topic: ${topicId} (${sense.meaningId})`);
    counts[sense.cefr]++;
  }
}

console.log(
  JSON.stringify(
    {
      datasetId: seed.datasetId,
      words: spellingByWord.size,
      senses: meanings.size,
      sharedSenses,
      topics: Object.fromEntries(topicCounts),
    },
    null,
    2,
  ),
);
