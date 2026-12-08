import { readFile } from "node:fs/promises";
import { z } from "zod";
import { db } from "../../functions/src/infrastructure/firebase/runtime.js";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import { hash } from "../../functions/src/shared/values.js";
import {
  learningCatalogSchema,
  type TopicCandidate,
} from "../../functions/src/contracts/learning/topic-catalog.js";
import {
  cefrLevelSchema,
  vocabularyLevels,
} from "../../functions/src/contracts/learning/topic-recommendations.js";
import type { DictionaryManifest } from "./manifest.js";

const coreSchema = z.array(
  z.tuple([
    z.string(),
    cefrLevelSchema,
    z.array(z.tuple([z.string(), z.string()])).length(10),
  ]),
);

export async function loadKalaTopicCore() {
  const source = await readFile(
    new URL("../personalization/kala-local-topic-core.json", import.meta.url),
    "utf8",
  );
  return {
    edition: hash(source).slice(0, 24),
    groups: coreSchema.parse(JSON.parse(source)),
  };
}

export async function seedLocalKalaTopics(
  releaseId: string,
  manifest: DictionaryManifest,
  core: Awaited<ReturnType<typeof loadKalaTopicCore>>,
) {
  const topicFile = new URL(
    "../personalization/kala-topics.json",
    import.meta.url,
  );
  const topics = (
    JSON.parse(await readFile(topicFile, "utf8")) as [string, string][]
  ).map(([id, title]) => ({ id, title }));
  const expected = new Set(
    topics.flatMap(({ id }) =>
      vocabularyLevels.map((level) => `${id}:${level}`),
    ),
  );
  const selected = new Set(
    core.groups.flatMap(([, , entries]) => entries.map(([, id]) => id)),
  );
  const spellings = new Map<string, string>();
  for (const word of manifest.words) {
    for (const meaning of word.meanings) {
      if (selected.has(meaning.id)) spellings.set(meaning.id, word.spelling);
    }
  }

  const release = db.doc(`dictionaryReleases/${releaseId}`);
  const canonical = new Map<string, string>();
  const headwords = [...new Set(spellings.values())];
  for (let offset = 0; offset < headwords.length; offset += 200) {
    const group = headwords.slice(offset, offset + 200);
    const keys = await db.getAll(
      ...group.map((spelling) =>
        release.collection("keys").doc(hash(normalizeKey(spelling))),
      ),
      { fieldMask: ["wordId"] },
    );
    keys.forEach((key, index) => {
      if (!key.exists)
        throw new Error(`Missing KALA lookup key for ${group[index]}.`);
      canonical.set(group[index], key.get("wordId"));
    });
  }

  const candidates = new Map<string, TopicCandidate>();
  const topicWords = new Map<string, Set<string>>();
  for (const [topic, cefr, entries] of core.groups) {
    if (!expected.delete(`${topic}:${cefr}`))
      throw new Error(`Unexpected KALA topic level: ${topic} ${cefr}.`);
    const seen = topicWords.get(topic) ?? new Set<string>();
    topicWords.set(topic, seen);
    for (const [position, [spelling, meaningId]] of entries.entries()) {
      const wordId = canonical.get(spelling);
      if (spellings.get(meaningId) !== spelling || !wordId || seen.has(wordId))
        throw new Error(
          `Invalid or repeated KALA selection in ${topic}: ${spelling} (${meaningId}).`,
        );
      seen.add(wordId);
      const candidate = candidates.get(meaningId) ?? {
        wordId,
        meaningId,
        cefr,
        topicIds: [],
        scores: {},
      };
      if (candidate.cefr !== cefr)
        throw new Error(`Inconsistent KALA level for ${spelling}.`);
      candidate.topicIds.push(topic);
      candidate.scores[topic] = 1 - position / 20;
      candidates.set(meaningId, candidate);
    }
  }
  if (expected.size)
    throw new Error(`Missing KALA topic levels: ${[...expected].join(", ")}.`);

  const catalog = learningCatalogSchema.parse({
    topics,
    candidates: [...candidates.values()],
  });
  const target = release.collection("localTopicCatalogs").doc(core.edition);
  const writer = db.bulkWriter();
  await Promise.all([
    ...catalog.topics.map((topic, position) =>
      writer.set(target.collection("learningTopics").doc(topic.id), {
        ...topic,
        position,
      }),
    ),
    ...catalog.candidates.map((candidate) =>
      writer.set(
        target.collection("learningMeanings").doc(candidate.meaningId),
        candidate,
      ),
    ),
    writer.close(),
  ]);
  await db.runTransaction(async (transaction) => {
    const config = db.doc("config/dictionary");
    if ((await transaction.get(config)).get("activeReleaseId") !== releaseId)
      throw new Error("KALA dictionary changed during local topic setup.");
    transaction.update(release, {
      hasLearningCatalog: true,
      localKalaTopicEdition: core.edition,
    });
    transaction.update(config, {
      learningCatalogReleaseId: releaseId,
      localKalaTopicEdition: core.edition,
    });
  });
  console.log(
    `KALA local topic catalog is ready (${catalog.topics.length} topics, ${core.groups.length} levels).`,
  );
}
