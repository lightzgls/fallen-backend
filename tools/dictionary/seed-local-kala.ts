import { readFile } from "node:fs/promises";
import { db } from "../../functions/src/infrastructure/firebase/runtime.js";
import { hash } from "../../functions/src/shared/values.js";
import { normalizeKey } from "../../functions/src/domain/dictionary/search-key.js";
import { reviewManifestSchema, type DictionaryManifest } from "./manifest.js";
import { validateManifest } from "./validate.js";
import { stageRelease } from "./stage.js";
import { commitRelease } from "./commit.js";
import {
  loadKalaTopics,
  seedLocalKalaTopics,
} from "./seed-local-kala-topics.js";
import { seedLocalKalaSearchIndex } from "./seed-local-kala-search-index.js";
import { loadKalaSynonyms, mergeKalaConnections } from "./kala-synonyms.js";
import {
  writeLocalDictionaryWords,
  lexicalContent,
} from "./write-local-words.js";

type Word = DictionaryManifest["words"][number];

function assertLocalEmulators() {
  const loopback = /^(?:http:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/;
  if (
    process.env.GCLOUD_PROJECT !== "demo-fallen" ||
    process.env.GOOGLE_CLOUD_PROJECT !== "demo-fallen" ||
    ![
      process.env.FIRESTORE_EMULATOR_HOST,
      process.env.FIREBASE_AUTH_EMULATOR_HOST,
      process.env.STORAGE_EMULATOR_HOST ||
        process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    ].every((host) => host !== undefined && loopback.test(host))
  ) {
    throw new Error(
      "The KALA review dataset can only seed the demo-fallen loopback emulators.",
    );
  }
}

async function readActiveWords(releaseId: string) {
  const release = db.collection("dictionaryReleases").doc(releaseId);
  const entries = await release
    .collection("entries")
    .where("active", "==", true)
    .get();
  const refs = entries.docs.map((entry) =>
    db.doc(`words/${entry.id}/versions/${entry.get("wordVersion")}`),
  );
  const words: Word[] = [];
  for (let offset = 0; offset < refs.length; offset += 200) {
    for (const snapshot of await db.getAll(
      ...refs.slice(offset, offset + 200),
    )) {
      const data = snapshot.data();
      if (!data)
        throw new Error(`Missing lexical version ${snapshot.ref.path}`);
      const { searchKey: _searchKey, ...word } = data;
      words.push({ ...word, active: true, listenAllowed: false } as Word);
    }
  }
  return { release, words };
}

export function mergeKalaWords(
  existing: Word[],
  kala: Word[],
  owners: Map<string, string>,
) {
  const words = new Map(existing.map((word) => [word.wordId, word]));
  const inherited = new Set(words.keys());
  const assigned = kala.map((word) => {
    const key = normalizeKey(word.spelling);
    const wordId = owners.get(key) ?? word.wordId;
    owners.set(key, wordId);
    return { word, wordId };
  });
  const reconciled = new Set<string>();
  for (const { word, wordId } of assigned) {
    const current = words.get(wordId);
    const spelling = current?.spelling ?? word.spelling;
    const aliases = new Map<string, string>();
    for (const candidate of [
      ...(current?.otherSpellings ?? []),
      word.spelling,
      ...word.otherSpellings,
    ]) {
      const key = normalizeKey(candidate);
      const owner = owners.get(key);
      if (key !== normalizeKey(spelling) && (!owner || owner === wordId)) {
        owners.set(key, wordId);
        aliases.set(key, aliases.get(key) ?? candidate);
      }
    }
    const meanings = new Map(current?.meanings.map((item) => [item.id, item]));
    for (const item of word.meanings)
      if (!meanings.has(item.id)) meanings.set(item.id, item);
    const refs = new Map(
      [...(current?.dictionaryRefs ?? []), ...word.dictionaryRefs].map(
        (ref) => [
          JSON.stringify([ref.sourceId, ref.sourceEntryId, ref.sourceVersion]),
          ref,
        ],
      ),
    );
    words.set(wordId, {
      ...(current ?? word),
      wordId,
      spelling,
      otherSpellings: [...aliases.values()],
      meanings: [...meanings.values()],
      dictionaryRefs: [...refs.values()],
    });
    if (inherited.has(wordId) || wordId !== word.wordId) reconciled.add(wordId);
  }
  return { words, reconciled };
}

const defaultDataset = new URL(
  "../personalization/data/kala-tu-dien-day-du-v2/manifest.review.json",
  import.meta.url,
);

export async function seedLocalKala(dataset: string | URL = defaultDataset) {
  assertLocalEmulators();
  const data = await readFile(dataset, "utf8");
  const synonyms = await loadKalaSynonyms(data, dataset);
  const edition = synonyms
    ? hash({ dictionary: hash(data), synonyms })
    : hash(data);
  const prefix = `kala-local-${edition.slice(0, 16)}-`;
  const config = (await db.doc("config/dictionary").get()).data();
  const baseId = config?.activeReleaseId as string | undefined;
  const topics = await loadKalaTopics();
  if (baseId?.startsWith(prefix)) {
    await seedLocalKalaSearchIndex(baseId);
    if (
      config?.learningCatalogReleaseId !== baseId ||
      config.localKalaTopicEdition !== topics.edition
    ) {
      await seedLocalKalaTopics(baseId, topics);
    }
    console.log(`KALA is already active (${baseId}).`);
    return;
  }
  if (!baseId)
    throw new Error("Seed the demo Firebase release before importing KALA.");
  const kala = reviewManifestSchema.parse(JSON.parse(data));
  const { release: baseRef, words: existing } = await readActiveWords(baseId);
  const [base, keys, connections] = await Promise.all([
    baseRef.get(),
    db.collection("wordKeys").select("wordId", "normalizedKey").get(),
    baseRef.collection("connections").where("active", "==", true).get(),
  ]);
  const owners = new Map<string, string>(
    keys.docs.map((key) => [key.get("normalizedKey"), key.get("wordId")]),
  );
  const { words, reconciled } = mergeKalaWords(existing, kala.words, owners);
  const publishedWords = new Map(existing.map((word) => [word.wordId, word]));
  for (const id of reconciled) {
    const word = words.get(id)!;
    const published = publishedWords.get(id);
    if (
      published &&
      hash(lexicalContent(published)) === hash(lexicalContent(word))
    ) {
      continue;
    }
    const latest = (
      await db
        .collection(`words/${id}/versions`)
        .orderBy("version", "desc")
        .limit(1)
        .get()
    ).docs[0]?.data();
    if (!latest) continue;
    word.version = latest.version;
    if (hash(latest) !== hash(lexicalContent(word))) word.version++;
  }
  const sources = new Map<string, DictionaryManifest["sources"][number]>(
    [...(base.get("sources") ?? []), ...kala.sources].map((item) => [
      item.sourceId,
      item,
    ]),
  );
  const releaseId = prefix + hash(baseId).slice(0, 12);
  const manifest: DictionaryManifest = {
    releaseId,
    sources: [...sources.values()],
    words: [...words.values()],
    connections: mergeKalaConnections(
      connections.docs.map((doc) => {
        const {
          id: _id,
          releaseId: _release,
          active: _active,
          ...connection
        } = doc.data();
        return {
          ...connection,
          sourceWordVersion: words.get(connection.sourceWordId)!.version,
          targetWordVersion: words.get(connection.targetWordId)!.version,
        } as DictionaryManifest["connections"][number];
      }),
      [...kala.connections, ...(synonyms?.connections ?? [])],
      kala.words,
      words,
      owners,
    ),
  };
  const validated = await validateManifest(manifest);
  const contentHash = hash(manifest);
  const releaseRef = db.collection("dictionaryReleases").doc(releaseId);
  const previous = (await releaseRef.get()).data();
  if (previous && previous.contentHash !== contentHash) {
    throw new Error(
      `Cannot resume local release ${releaseId} with different content.`,
    );
  }
  console.log(
    `Staging ${manifest.words.length.toLocaleString("en")} KALA and existing words in Firebase Emulator...`,
  );
  await stageRelease(
    manifest,
    validated,
    contentHash,
    releaseRef,
    previous,
    writeLocalDictionaryWords,
  );
  await commitRelease(
    manifest,
    contentHash,
    config?.version ?? 0,
    releaseId,
    releaseRef,
  );
  await seedLocalKalaSearchIndex(releaseId);
  await seedLocalKalaTopics(releaseId, topics);
  console.log(
    `KALA dictionary active (${releaseId}, ${manifest.words.length} words).`,
  );
}
