import { readFile } from "node:fs/promises";
import { db } from "../../functions/src/infrastructure/firebase/runtime.js";
import { hash } from "../../functions/src/shared/values.js";
import { learningCatalogSchema } from "../../functions/src/contracts/learning/topic-catalog.js";

export async function loadKalaTopics() {
  const source = await readFile(
    new URL("../../.local/kala-topics-v3/kala-topics.json", import.meta.url),
    "utf8",
  );
  const topics = (JSON.parse(source) as [string, string][]).map(
    ([id, title]) => ({ id, title }),
  );
  const validated = learningCatalogSchema.parse({ topics, candidates: [] });
  if (!validated.topics.length)
    throw new Error("KALA topic taxonomy is empty.");
  return {
    edition: `full-${hash(source).slice(0, 19)}`,
    topics: validated.topics,
  };
}

export async function seedLocalKalaTopics(
  releaseId: string,
  catalog: Awaited<ReturnType<typeof loadKalaTopics>>,
) {
  const release = db.doc(`dictionaryReleases/${releaseId}`);
  const target = release.collection("localTopicCatalogs").doc(catalog.edition);
  const writer = db.bulkWriter();
  await Promise.all([
    ...catalog.topics.map((topic, position) =>
      writer.set(target.collection("learningTopics").doc(topic.id), {
        ...topic,
        position,
      }),
    ),
    writer.close(),
  ]);
  await db.runTransaction(async (transaction) => {
    const config = db.doc("config/dictionary");
    const [current, saved] = await transaction.getAll(config, release);
    if (current.get("activeReleaseId") !== releaseId)
      throw new Error("KALA dictionary changed during local topic setup.");
    const oldEdition = saved.get("localKalaTopicEdition");
    const prior =
      typeof oldEdition === "string" && !oldEdition.startsWith("full-")
        ? { previousLocalKalaTopicEdition: oldEdition }
        : {};
    transaction.update(release, {
      hasLearningCatalog: true,
      localKalaTopicEdition: catalog.edition,
      ...prior,
    });
    transaction.update(config, {
      learningCatalogReleaseId: releaseId,
      localKalaTopicEdition: catalog.edition,
    });
  });
  console.log(
    `KALA local topics ready (${catalog.topics.length} topics, full meaning index).`,
  );
}
