import type { Actor } from "../../contracts/callable.js";
import type { Data } from "../../shared/types.js";
import { serialize } from "../../shared/values.js";
import { assertActive } from "../firebase/access.js";
import { db } from "../firebase/runtime.js";

const pageSize = 30;
const stack = (uid: string, topicId: string) =>
  db.doc(`users/${uid}/topicStacks/${topicId}`);

export async function collectedTopicMeaningIds(
  actor: Actor,
  topicId: string,
  meaningIds: string[],
) {
  if (!meaningIds.length) return new Set<string>();
  const entries = stack(actor.uid, topicId).collection("meanings");
  const snapshots = await db.getAll(
    ...meaningIds.map((id) => entries.doc(id)),
    { fieldMask: ["position"] },
  );
  return new Set(snapshots.filter((doc) => doc.exists).map((doc) => doc.id));
}

export async function collectTopicWords(
  actor: Actor,
  topicId: string,
  releaseId: string,
  items: (Data & { meaningId: string })[],
  previouslyShown: (Data & { meaningId: string })[] = [],
) {
  if (!items.length && !previouslyShown.length) return;
  const root = stack(actor.uid, topicId);
  await db.runTransaction(async (tx) => {
    await assertActive(actor, tx);
    const current = await tx.get(root);
    let count = (current.get("count") as number | undefined) ?? 0;
    const batch = new Map<string, Data & { meaningId: string }>();
    for (const item of [...(count ? [] : previouslyShown), ...items])
      if (!batch.has(item.meaningId)) batch.set(item.meaningId, item);
    const entries = root.collection("meanings");
    const existing = await tx.getAll(
      ...[...batch.keys()].map((id) => entries.doc(id)),
    );
    for (const doc of existing) {
      if (doc.exists) continue;
      const item = batch.get(doc.id)!;
      tx.create(doc.ref, {
        position: ++count,
        item: serialize({ ...item, releaseId }),
      });
    }
    if (count !== current.get("count")) tx.set(root, { count });
  });
}

export async function listCollectedTopicWords(
  actor: Actor,
  topicId: string,
  after: number,
) {
  await assertActive(actor);
  const root = stack(actor.uid, topicId);
  const [summary, progress, page] = await Promise.all([
    root.get(),
    after === 0
      ? db.doc(`users/${actor.uid}/topicProgress/${topicId}`).get()
      : undefined,
    root
      .collection("meanings")
      .orderBy("position")
      .startAfter(after)
      .limit(pageSize + 1)
      .get(),
  ]);
  const visible = page.docs.slice(0, pageSize);
  const latestPosition =
    (visible.at(-1)?.get("position") as number | undefined) ?? after;
  const learned = visible.length
    ? await db.getAll(
        ...visible.map((doc) =>
          db.doc(`users/${actor.uid}/topicMeanings/${doc.id}`),
        ),
      )
    : [];
  return {
    items: visible.map((doc) => doc.get("item") as Data),
    learnedMeaningIds: learned.filter((doc) => doc.exists).map((doc) => doc.id),
    studiedMeanings: learned
      .filter((doc) => doc.exists)
      .map((doc) => ({
        meaningId: doc.id,
        learnedAt: doc.get("learnedAt") as string,
        lastReviewDay: doc.get("lastReviewDay") as string | undefined,
      })),
    ...(progress ? { reviewEvidence: progress.get("reviews") ?? [] } : {}),
    nextPosition: page.size > pageSize ? latestPosition : null,
    total: Math.max(
      latestPosition,
      (summary.get("count") as number | undefined) ?? 0,
    ),
  };
}
