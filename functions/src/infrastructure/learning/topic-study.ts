import type { DocumentSnapshot } from "firebase-admin/firestore";
import type { Actor } from "../../contracts/callable.js";
import type { TopicStudyStore } from "../../contracts/learning/topic-study.js";
import type {
  MeaningProgress,
  TopicProgress,
} from "../../domain/topic-adaptation.js";
import { assertActive } from "../firebase/access.js";
import { command } from "../firebase/commands.js";
import { db } from "../firebase/runtime.js";
import { resolveRelease } from "../dictionary/word-reader.js";

const meaningPath = (uid: string, id: string) =>
  `users/${uid}/topicMeanings/${id}`;
const topicPath = (uid: string, id: string) =>
  `users/${uid}/topicProgress/${id}`;

function records<T>(snapshots: DocumentSnapshot[]): Map<string, T> {
  const items = new Map<string, T>();
  for (const snapshot of snapshots) {
    if (snapshot.exists) items.set(snapshot.id, snapshot.data() as T);
  }
  return items;
}

export const topicStudyStore = {
  async learnedMeaningIds(actor: Actor) {
    await assertActive(actor);
    const snapshot = await db
      .collection(`users/${actor.uid}/topicMeanings`)
      .select()
      .get();
    return snapshot.docs.map((doc) => doc.id);
  },
  record(actor, input, meaningIds, topicIds, apply) {
    return command(actor, "recordTopicStudy", input, async (tx, now) => {
      await resolveRelease(input.releaseId, tx);
      const snapshots = await tx.getAll(
        ...meaningIds.map((id) => db.doc(meaningPath(actor.uid, id))),
        ...topicIds.map((id) => db.doc(topicPath(actor.uid, id))),
      );
      const updates = apply(now.toDate(), {
        meanings: records<MeaningProgress>(
          snapshots.slice(0, meaningIds.length),
        ),
        topics: records<TopicProgress>(snapshots.slice(meaningIds.length)),
      });
      for (const [id, value] of updates.meanings)
        tx.set(db.doc(meaningPath(actor.uid, id)), value);
      for (const [id, value] of updates.topics)
        tx.set(db.doc(topicPath(actor.uid, id)), value);
      return updates.receipt;
    });
  },

  async read(actor, meaningIds, topicIds) {
    await assertActive(actor);
    const snapshots = await db.getAll(
      ...meaningIds.map((id) => db.doc(meaningPath(actor.uid, id))),
      ...topicIds.map((id) => db.doc(topicPath(actor.uid, id))),
    );
    return {
      meanings: records<MeaningProgress>(snapshots.slice(0, meaningIds.length)),
      topics: records<TopicProgress>(snapshots.slice(meaningIds.length)),
    };
  },
} satisfies TopicStudyStore & {
  learnedMeaningIds(actor: Actor): Promise<string[]>;
};
