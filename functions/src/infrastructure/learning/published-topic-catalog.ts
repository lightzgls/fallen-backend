import type {
  LearningTopic,
  TopicCandidate,
} from "../../contracts/learning/topic-catalog.js";
import { read, resolveRelease } from "../dictionary/word-reader.js";
import { db } from "../firebase/runtime.js";
import { readFullKalaCandidates } from "./full-kala-candidates.js";

export async function readPublishedTopicCatalog(releaseId?: string) {
  const id =
    releaseId ??
    (await read("config/dictionary")).get("learningCatalogReleaseId");
  if (!id) return undefined;
  const release = await resolveRelease(id);
  if (release.hasLearningCatalog !== true) return undefined;

  const ref = db.collection("dictionaryReleases").doc(release.id);
  const edition = release.localKalaTopicEdition;
  const fullKala = typeof edition === "string" && edition.startsWith("full-");
  const catalog = edition
    ? ref.collection("localTopicCatalogs").doc(edition)
    : ref;
  const topics = catalog.collection("learningTopics");
  const candidates = catalog.collection("learningMeanings");
  return {
    releaseId: ref.id,
    fullKala,
    readRankedCandidates(meaningIds: string[]) {
      return readFullKalaCandidates(ref.id, meaningIds);
    },
    async listTopics(): Promise<LearningTopic[]> {
      const snapshot = await topics.orderBy("position").get();
      return snapshot.docs.map((doc) => ({
        id: doc.id,
        title: doc.get("title"),
      }));
    },
    async readTopic(topicId: string) {
      const topic = await topics.doc(topicId).get();
      return topic.exists
        ? { id: topic.id, title: topic.get("title") }
        : undefined;
    },
    async listCandidates(topicId?: string): Promise<TopicCandidate[]> {
      if (fullKala)
        throw new Error("Full KALA candidates must be retrieved with FAISS.");
      const query = topicId
        ? candidates.where("topicIds", "array-contains", topicId)
        : candidates;
      const snapshot = await query.get();
      return snapshot.docs.map((doc) => doc.data() as TopicCandidate);
    },
    async readCandidates(
      meaningIds: string[],
      topicId?: string,
    ): Promise<TopicCandidate[]> {
      if (!meaningIds.length) return [];
      if (fullKala) {
        const resolved = await readFullKalaCandidates(ref.id, meaningIds);
        const old = release.previousLocalKalaTopicEdition;
        if (typeof old !== "string") return resolved;
        const byId = new Map(resolved.map((item) => [item.meaningId, item]));
        const missing = [...new Set(meaningIds)].filter((id) => {
          const candidate = byId.get(id);
          return (
            !candidate || (topicId && !candidate.topicIds.includes(topicId))
          );
        });
        if (missing.length) {
          const prior = ref
            .collection("localTopicCatalogs")
            .doc(old)
            .collection("learningMeanings");
          for (const doc of await db.getAll(
            ...missing.map((id) => prior.doc(id)),
          )) {
            if (!doc.exists) continue;
            const legacy = doc.data() as TopicCandidate;
            const current = byId.get(legacy.meaningId);
            byId.set(
              legacy.meaningId,
              current
                ? {
                    ...legacy,
                    topicIds: [
                      ...new Set([...current.topicIds, ...legacy.topicIds]),
                    ],
                  }
                : legacy,
            );
          }
        }
        return [...byId.values()];
      }
      const snapshots = await db.getAll(
        ...[...new Set(meaningIds)].map((id) => candidates.doc(id)),
      );
      const resolved = snapshots.flatMap((doc) =>
        doc.exists ? [doc.data() as TopicCandidate] : [],
      );
      const missing = snapshots.filter((doc) => !doc.exists);
      if (edition && missing.length) {
        // Previously downloaded local packs may still have queued progress.
        const prior = await db.getAll(
          ...missing.map(({ id }) =>
            ref.collection("learningMeanings").doc(id),
          ),
        );
        resolved.push(
          ...prior.flatMap((doc) =>
            doc.exists ? [doc.data() as TopicCandidate] : [],
          ),
        );
      }
      return resolved;
    },
  };
}
