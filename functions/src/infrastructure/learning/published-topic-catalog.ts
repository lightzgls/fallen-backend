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
  const topics = ref.collection("learningTopics");
  const candidates = ref.collection("learningMeanings");
  return {
    releaseId: ref.id,
    async listTopics(): Promise<LearningTopic[]> {
      const snapshot = await topics.orderBy("position").get();
      return snapshot.docs.map((doc) => ({
        id: doc.id,
        title: doc.get("title"),
        ...(typeof doc.get("description") === "string"
          ? { description: doc.get("description") }
          : {}),
        ...(typeof doc.get("image") === "string"
          ? { image: doc.get("image") }
          : {}),
      }));
    },
    async readTopic(topicId: string) {
      const topic = await topics.doc(topicId).get();
      return topic.exists
        ? {
            id: topic.id,
            title: topic.get("title"),
            ...(typeof topic.get("description") === "string"
              ? { description: topic.get("description") }
              : {}),
            ...(typeof topic.get("image") === "string"
              ? { image: topic.get("image") }
              : {}),
          }
        : undefined;
    },
    async listCandidates(topicId: string): Promise<TopicCandidate[]> {
      const snapshot = await candidates
        .where("topicIds", "array-contains", topicId)
        .get();
      return snapshot.docs.map((doc) => doc.data() as TopicCandidate);
    },
    async readCandidates(meaningIds: string[]): Promise<TopicCandidate[]> {
      const snapshots = await db.getAll(
        ...[...new Set(meaningIds)].map((id) => candidates.doc(id)),
      );
      return snapshots.flatMap((doc) =>
        doc.exists ? [doc.data() as TopicCandidate] : [],
      );
    },
  };
}
