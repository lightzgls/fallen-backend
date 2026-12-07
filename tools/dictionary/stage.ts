import { Timestamp, type DocumentReference } from "firebase-admin/firestore";
import {
  db,
  bucket,
} from "../../functions/src/infrastructure/firebase/runtime.js";
import { type Data } from "../../functions/src/shared/types.js";
import { fail } from "../../functions/src/shared/errors.js";
import { hash } from "../../functions/src/shared/values.js";
import { requireDoc } from "../../functions/src/infrastructure/firebase/records.js";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import { type DictionaryManifest } from "./manifest.js";
import { type ValidatedManifest } from "./validate.js";
export async function stageRelease(
  manifest: DictionaryManifest,
  validated: ValidatedManifest,
  contentHash: string,
  releaseRef: DocumentReference,
  previous: Data | undefined,
  writeWords?: (
    ref: DocumentReference,
    manifest: DictionaryManifest,
  ) => Promise<void>,
): Promise<void> {
  const { words, keys, connections } = validated;
  if (!previous)
    await releaseRef.create({
      id: manifest.releaseId,
      state: "STAGING",
      contentHash,
      sources: manifest.sources,
      createdAt: Timestamp.now(),
    });
  if (!previous || previous.state === "STAGING") {
    if (writeWords) await writeWords(releaseRef, manifest);
    else
      for (const word of manifest.words) {
        await db.runTransaction(async (tx) => {
          const release = requireDoc(await tx.get(releaseRef));
          if (release.state !== "STAGING") fail("CONFLICT");
          const ref = db.doc(`words/${word.wordId}/versions/${word.version}`),
            old = await tx.get(ref),
            operational = db.doc(`words/${word.wordId}`),
            current = await tx.get(operational);
          const { active: _active, listenAllowed: _listen, ...lexical } = word;
          const newContent = {
            ...lexical,
            searchKey: normalizeKey(word.spelling),
          };
          if (old.exists && hash(old.data()) !== hash(newContent))
            fail("IMMUTABLE_WORD_VERSION");
          const aliasRefs = [
            ...new Set(
              [word.spelling, ...word.otherSpellings].map(normalizeKey),
            ),
          ].map((key) => ({ key, ref: db.doc(`wordKeys/${hash(key)}`) }));
          const aliases = await tx.getAll(...aliasRefs.map((item) => item.ref));
          for (const alias of aliases)
            if (alias.exists && alias.data()!.wordId !== word.wordId)
              fail("CANONICAL_ID_CONFLICT");
          if (!old.exists) tx.create(ref, newContent);
          if (!current.exists)
            tx.create(operational, {
              speech: {
                provider: "ANDROID_TTS",
                text: word.spelling,
                listenAllowed: word.listenAllowed,
                version: 1,
              },
            });
          tx.set(releaseRef.collection("entries").doc(word.wordId), {
            wordId: word.wordId,
            wordVersion: word.version,
            active: word.active,
            spelling: word.spelling,
            searchKey: normalizeKey(word.spelling),
          });
          for (const [index, alias] of aliasRefs.entries()) {
            if (!aliases[index].exists)
              tx.create(alias.ref, {
                normalizedKey: alias.key,
                wordId: word.wordId,
              });
            tx.set(releaseRef.collection("keys").doc(hash(alias.key)), {
              normalizedKey: alias.key,
              wordId: word.wordId,
              wordVersion: word.version,
            });
          }
        });
      }
    for (const [key, connection] of connections)
      await db.runTransaction(async (tx) => {
        const release = requireDoc(await tx.get(releaseRef));
        if (release.state !== "STAGING") fail("CONFLICT");
        tx.set(releaseRef.collection("connections").doc(key), {
          ...connection,
          id: key,
          releaseId: manifest.releaseId,
          active: true,
        });
      });
    const catalog = manifest.learningCatalog;
    if (catalog) {
      const writer = db.bulkWriter();
      const writes = [
        ...catalog.topics.map((topic, position) =>
          writer.set(releaseRef.collection("learningTopics").doc(topic.id), {
            ...topic,
            position,
          }),
        ),
        ...catalog.candidates.map((candidate) =>
          writer.set(
            releaseRef.collection("learningMeanings").doc(candidate.meaningId),
            candidate,
          ),
        ),
      ];
      await Promise.all([writer.close(), ...writes]);
    }
    const indexBytes = JSON.stringify({
      releaseId: manifest.releaseId,
      entries: [...keys].map(([key, value]) => ({ key, ...value })),
    });
    const searchIndexPath = `dictionary/${manifest.releaseId}/search-index.json`,
      searchIndexHash = hash(indexBytes);
    await bucket
      .file(searchIndexPath)
      .save(indexBytes, { contentType: "application/json", resumable: false });
    const [downloaded] = await bucket.file(searchIndexPath).download();
    if (hash(downloaded.toString()) !== searchIndexHash) fail("INDEX_INVALID");
    const offlineIndex = JSON.stringify(
      manifest.words
        .filter((word) => word.active)
        .map((word) => ({ wordId: word.wordId, version: word.version })),
    );
    const offlineIndexPath = `dictionary/${manifest.releaseId}/offline-index.json`;
    const offlineIndexHash = hash(offlineIndex);
    await bucket.file(offlineIndexPath).save(offlineIndex, {
      contentType: "application/json",
      resumable: false,
    });
    const [downloadedOfflineIndex] = await bucket
      .file(offlineIndexPath)
      .download();
    if (hash(downloadedOfflineIndex.toString()) !== offlineIndexHash)
      fail("INDEX_INVALID");
    const [entries, keyDocs, connectionDocs] = await Promise.all([
      releaseRef.collection("entries").count().get(),
      releaseRef.collection("keys").count().get(),
      releaseRef.collection("connections").count().get(),
    ]);
    await db.runTransaction(async (tx) => {
      const release = requireDoc(await tx.get(releaseRef));
      if (
        release.state !== "STAGING" ||
        release.contentHash !== contentHash ||
        entries.data().count !== words.size ||
        keyDocs.data().count !== keys.size ||
        connectionDocs.data().count !== connections.size
      )
        fail("MANIFEST_MISMATCH");
      tx.update(releaseRef, {
        state: "READY",
        ...(catalog ? { hasLearningCatalog: true } : {}),
        entryCount: entries.data().count,
        connectionCount: connectionDocs.data().count,
        searchIndexPath,
        searchIndexHash,
        offlineIndexPath,
        offlineIndexHash,
      });
    });
  }
}
