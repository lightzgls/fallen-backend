import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { db } from "../../functions/src/infrastructure/firebase/runtime.js";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import { hash } from "../../functions/src/shared/values.js";
import {
  learningCatalogSchema,
  type TopicCandidate,
} from "../../functions/src/contracts/learning/topic-catalog.js";
import { cefrLevelSchema } from "../../functions/src/contracts/learning/topic-recommendations.js";
import type { DictionaryManifest } from "./manifest.js";

type Label = {
  wordId: string;
  meaningId: string;
  cefr: TopicCandidate["cefr"];
  topicIds: string[];
  topicSource: string;
  topicCandidates: { id: string; score: number }[];
};

// The offline API returns a whole pack. Keep each local pack small enough for Android.
const perLevelLimit = 40;

export async function seedLocalKalaTopics(
  releaseId: string,
  manifest: DictionaryManifest,
) {
  const topicFile = new URL(
    "../personalization/kala-topics.json",
    import.meta.url,
  );
  const labelFile = new URL(
    "../personalization/data/kala-tu-dien-day-du-v2/goi-y.jsonl",
    import.meta.url,
  );
  const topics = (
    JSON.parse(await readFile(topicFile, "utf8")) as [string, string][]
  ).map(([id, title]) => ({ id, title }));
  const topicIds = new Set(topics.map(({ id }) => id));
  const buckets = new Map<
    string,
    { label: Label; topicId: string; score: number; rank: number }[]
  >();
  const lines = createInterface({
    input: createReadStream(labelFile),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (!line) continue;
    const label = JSON.parse(line) as Label;
    if (!cefrLevelSchema.safeParse(label.cefr).success) continue;
    for (const topicId of label.topicIds) {
      if (!topicIds.has(topicId)) continue;
      const score =
        label.topicCandidates.find(({ id }) => id === topicId)?.score ?? 0;
      const rank =
        score +
        (label.topicSource === "e5_pilot"
          ? 2
          : label.topicSource === "lexical_draft"
            ? 1
            : 0);
      const key = `${topicId}:${label.cefr}`;
      const bucket = buckets.get(key) ?? [];
      if (bucket.length === perLevelLimit && rank <= bucket[0].rank) continue;
      bucket.push({ label, topicId, score, rank });
      bucket.sort((a, b) => a.rank - b.rank);
      if (bucket.length > perLevelLimit) bucket.shift();
      buckets.set(key, bucket);
    }
  }

  const selected = [...buckets.values()].flat();
  const spellings = new Map(
    manifest.words.map(({ wordId, spelling }) => [wordId, spelling]),
  );
  const release = db.doc(`dictionaryReleases/${releaseId}`);
  const ids = [...new Set(selected.map(({ label }) => label.wordId))];
  const canonical = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 200) {
    const group = ids.slice(offset, offset + 200);
    const refs = group.map((id) => {
      const spelling = spellings.get(id);
      if (!spelling) throw new Error(`Missing KALA headword ${id}.`);
      return release.collection("keys").doc(hash(normalizeKey(spelling)));
    });
    const keys = await db.getAll(...refs, { fieldMask: ["wordId"] });
    keys.forEach((key, index) => {
      if (!key.exists) throw new Error(`Missing KALA lookup key ${key.id}.`);
      canonical.set(group[index], key.get("wordId"));
    });
  }
  const candidates = new Map<string, TopicCandidate>();
  for (const { label, topicId, score } of selected) {
    const candidate = candidates.get(label.meaningId) ?? {
      wordId: canonical.get(label.wordId)!,
      meaningId: label.meaningId,
      cefr: label.cefr,
      topicIds: [],
      scores: {},
    };
    candidate.topicIds.push(topicId);
    candidate.scores[topicId] = score;
    candidates.set(label.meaningId, candidate);
  }
  const catalog = learningCatalogSchema.parse({
    topics,
    candidates: [...candidates.values()],
  });
  const writer = db.bulkWriter();
  await Promise.all([
    ...catalog.topics.map((topic, position) =>
      writer.set(release.collection("learningTopics").doc(topic.id), {
        ...topic,
        position,
      }),
    ),
    ...catalog.candidates.map((candidate) =>
      writer.set(
        release.collection("learningMeanings").doc(candidate.meaningId),
        candidate,
      ),
    ),
    writer.close(),
  ]);
  await db.runTransaction(async (transaction) => {
    const config = db.doc("config/dictionary");
    if ((await transaction.get(config)).get("activeReleaseId") !== releaseId)
      throw new Error("KALA dictionary changed during local topic setup.");
    transaction.update(release, { hasLearningCatalog: true });
    transaction.update(config, { learningCatalogReleaseId: releaseId });
  });
  console.log(
    `KALA local topic catalog is ready (${catalog.topics.length} topics, ${catalog.candidates.length} meanings).`,
  );
}
