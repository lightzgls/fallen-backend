import type { DocumentReference } from "firebase-admin/firestore";
import { db } from "../../functions/src/infrastructure/firebase/runtime.js";
import { hash } from "../../functions/src/shared/values.js";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import type { DictionaryManifest } from "./manifest.js";

type Word = DictionaryManifest["words"][number];

export function lexicalContent(word: Word) {
  const { active: _active, listenAllowed: _listen, ...lexical } = word;
  return { ...lexical, searchKey: normalizeKey(word.spelling) };
}

export async function writeLocalDictionaryWords(
  release: DocumentReference,
  manifest: DictionaryManifest,
) {
  const writer = db.bulkWriter({
    throttling: { initialOpsPerSecond: 2000, maxOpsPerSecond: 6000 },
  });
  const immutable = (
    ref: DocumentReference,
    content: Record<string, unknown>,
    preserve = false,
  ) =>
    writer.create(ref, content).catch(async (error: { code?: number }) => {
      if (error.code !== 6) throw error;
      if (!preserve && hash((await ref.get()).data()) !== hash(content)) {
        throw new Error(
          `An existing dictionary document disagrees with KALA at ${ref.path}.`,
        );
      }
    });

  try {
    for (let offset = 0; offset < manifest.words.length; offset += 1000) {
      const group = manifest.words.slice(offset, offset + 1000);
      const groupWrites = group.flatMap((word) => {
        const { wordId, version, spelling, active, listenAllowed } = word;
        const wordRef = db.collection("words").doc(wordId);
        const writes = [
          immutable(
            wordRef.collection("versions").doc(String(version)),
            lexicalContent(word),
          ),
          immutable(
            wordRef,
            {
              speech: {
                provider: "ANDROID_TTS",
                text: spelling,
                listenAllowed,
                version: 1,
              },
            },
            true,
          ),
          writer.set(release.collection("entries").doc(wordId), {
            wordId,
            wordVersion: version,
            active,
            spelling,
            searchKey: normalizeKey(spelling),
          }),
        ];
        for (const key of new Set(
          [spelling, ...word.otherSpellings].map(normalizeKey),
        )) {
          const id = hash(key);
          writes.push(
            immutable(db.collection("wordKeys").doc(id), {
              normalizedKey: key,
              wordId,
            }),
            writer.set(release.collection("keys").doc(id), {
              normalizedKey: key,
              wordId,
              wordVersion: version,
            }),
          );
        }
        return writes;
      });
      await Promise.all([writer.flush(), ...groupWrites]);
      if ((offset + group.length) % 10000 === 0)
        console.log(`Staged ${offset + group.length} dictionary words...`);
    }
  } finally {
    await writer.close();
  }
}
