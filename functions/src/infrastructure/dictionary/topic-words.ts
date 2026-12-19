import { lexicalVersion } from "../../domain/dictionary/policy.js";
import type { Data } from "../../shared/types.js";
import { db } from "../firebase/runtime.js";
import { resolveRelease } from "./word-reader.js";

export async function readTopicWords(releaseId: string, wordIds: string[]) {
  const release = await resolveRelease(releaseId);
  const words = new Map<string, Data>();
  if (!wordIds.length) return words;

  const entries = await db.getAll(
    ...wordIds.map((id) =>
      db.doc(`dictionaryReleases/${release.id}/entries/${id}`),
    ),
  );
  const activeEntries = entries.flatMap((snapshot) => {
    const entry = snapshot.data();
    return entry?.active === true
      ? [{ wordId: snapshot.id, version: entry.wordVersion }]
      : [];
  });
  if (!activeEntries.length) return words;

  const versions = await db.getAll(
    ...activeEntries.map(({ wordId, version }) =>
      db.doc(`words/${wordId}/versions/${version}`),
    ),
  );
  for (const [index, { wordId, version }] of activeEntries.entries()) {
    words.set(wordId, lexicalVersion(wordId, version, versions[index].data()));
  }
  return words;
}
