import {
  bucket,
  db,
} from "../../functions/src/infrastructure/firebase/runtime.js";
import { hash } from "../../functions/src/shared/values.js";
import { searchIndex } from "../../functions/src/infrastructure/dictionary/search-index.js";
import { resolveRelease } from "../../functions/src/infrastructure/dictionary/word-reader.js";

export async function seedLocalKalaSearchIndex(releaseId: string) {
  const release = await resolveRelease(releaseId);
  if (release.fastSearchIndexHash) return;

  // The published lexical entries and their keys are immutable for this release.
  // Store the verified active spelling alongside each key so search can page before hydrating words.
  const original = await searchIndex(release);
  const ref = db.doc(`dictionaryReleases/${releaseId}`);
  const active = new Map<string, { wordVersion: number; spelling: string }>();
  const documents = ref
    .collection("entries")
    .where("active", "==", true)
    .select("wordVersion", "spelling")
    .stream();
  // Firestore's object-mode stream emits query snapshots; Node's Readable type uses byte chunks.
  for await (const snapshot of documents as unknown as AsyncIterable<QueryDocumentSnapshot>) {
    const doc = snapshot.data();
    active.set(snapshot.id, {
      wordVersion: doc.wordVersion,
      spelling: doc.spelling,
    });
  }
  const covered = new Set<string>();
  const entries = original.flatMap((key) => {
    const entry = active.get(key.wordId);
    if (!entry || key.wordVersion !== entry.wordVersion) return [];
    covered.add(key.wordId);
    return [{ ...key, spelling: entry.spelling }];
  });
  if (covered.size !== active.size || !entries.length)
    throw new Error("KALA search index does not cover all active words.");

  const bytes = JSON.stringify({ releaseId, entries });
  const checksum = hash(bytes);
  if (Buffer.byteLength(bytes) > 64 * 1024 * 1024)
    throw new Error("KALA search index is too large.");
  const path = `dictionary/${releaseId}/ranked-search-${checksum.slice(0, 16)}.json`;
  const file = bucket.file(path);
  await file.save(bytes, { contentType: "application/json", resumable: false });
  const [downloaded] = await file.download();
  if (hash(downloaded.toString()) !== checksum)
    throw new Error("KALA search index checksum differs after upload.");
  await ref.update({
    fastSearchIndexPath: path,
    fastSearchIndexHash: checksum,
  });
  console.log(
    `KALA search index ready (${active.size} words, ${entries.length} lookup keys).`,
  );
}
import type { QueryDocumentSnapshot } from "firebase-admin/firestore";
