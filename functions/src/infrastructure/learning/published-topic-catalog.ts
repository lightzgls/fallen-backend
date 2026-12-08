import type {
  LearningTopic,
  TopicCandidate,
} from "../../contracts/learning/topic-catalog.js";
import { read, resolveRelease } from "../dictionary/word-reader.js";
import { db } from "../firebase/runtime.js";

export async function readPublishedTopicCatalog(releaseId?: string) {
  const id =
    releaseId ??
    (await read("config/dictionary")).get("learningCatalogReleaseId");
  if (!id) return undefined;
  const release = await resolveRelease(id);
  if (release.hasLearningCatalog !== true) return undefined;

  const ref = db.collection("dictionaryReleases").doc(release.id);
  const edition = release.localKalaTopicEdition;
  const catalog = edition
    ? ref.collection("localTopicCatalogs").doc(edition)
    : ref;
  const topics = catalog.collection("learningTopics");
  const candidates = catalog.collection("learningMeanings");
  return {
    releaseId: ref.id,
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
      const query = topicId
        ? candidates.where("topicIds", "array-contains", topicId)
        : candidates;
      const snapshot = await query.get();
      return snapshot.docs.map((doc) => doc.data() as TopicCandidate);
    },
    async readCandidates(meaningIds: string[]): Promise<TopicCandidate[]> {
      if (!meaningIds.length) return [];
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
