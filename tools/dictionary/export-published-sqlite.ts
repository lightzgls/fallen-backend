/**
 * Write the active dictionary release as the Android app's published SQLite.
 *
 * The rows go through the same `offlineRelease` pages that the app downloads, then
 * use the app's payload format (LearningResponseMapper + LocalLearningCodec), so a
 * fresh install can open the bundled file and only sync later release changes.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { offlineRelease } from "../../functions/src/infrastructure/dictionary/offline-release.js";

/** Must match PublishedDictionaryDatabase.SCHEMA_VERSION on Android. */
const schemaVersion = 2;
const connectionTypes = ["SYNONYM", "ANTONYM", "COLLOCATION", "WORD_FAMILY"];

type Raw = Record<string, unknown>;

const str = (raw: Raw, key: string, fallback = ""): string => {
  const value = raw[key];
  return typeof value === "string" ? value : fallback;
};
const obj = (value: unknown): Raw =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Raw)
    : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const strings = (value: unknown) =>
  list(value).filter((item): item is string => typeof item === "string");
const asset = (raw: Raw) => {
  const id = str(raw, "imageAssetId");
  return id ? `asset://${id}` : null;
};

function meanings(value: unknown) {
  return list(value).map((item) => {
    const meaning = obj(item);
    return {
      id: str(meaning, "id", str(meaning, "meaningId")),
      partOfSpeech: str(meaning, "partOfSpeech"),
      text: str(meaning, "definition", str(meaning, "text")),
      example: str(meaning, "example"),
      translation: str(
        meaning,
        "exampleTranslation",
        str(meaning, "translation"),
      ),
      image: str(meaning, "imageUrl", str(meaning, "image")) || asset(meaning),
      englishGlosses: strings(meaning.englishGlosses),
      examples: list(meaning.examples).map((example) => ({
        text: str(obj(example), "text"),
        translation: str(obj(example), "translation"),
      })),
    };
  });
}

/** Mirror of LocalLearningCodec.word(LearningResponseMapper.word(raw)). */
export function appPayload(raw: Raw) {
  const id = str(raw, "wordId", str(raw, "id"));
  const spelling = str(raw, "spelling");
  const number = (key: string, fallback: number) =>
    typeof raw[key] === "number" ? Math.trunc(raw[key] as number) : fallback;
  const version = number("version", number("wordVersion", 0));
  if (!id || !spelling || version < 1)
    throw new Error(`Invalid dictionary word ${id || "(missing id)"}`);
  const related: Record<string, { label: string; text: string }[]> = {};
  for (const type of connectionTypes) {
    const groups = list(obj(raw.related)[type]).flatMap((item) => {
      const group = obj(item);
      const text = str(group, "text");
      return text.trim() ? [{ label: str(group, "label"), text }] : [];
    });
    if (groups.length) related[type] = groups;
  }
  return {
    id,
    version,
    spelling,
    phonetic: str(raw, "phonetic", str(raw, "pronunciation")),
    releaseId: str(raw, "releaseId") || null,
    image: str(raw, "imageUrl") || str(raw, "image") || asset(raw),
    speechText:
      str(raw, "speechText", str(obj(raw.speech), "text")) || spelling,
    englishMeanings: meanings(raw.englishMeanings),
    forms: list(raw.forms).map((item) => ({
      label: str(obj(item), "label"),
      spelling: str(obj(item), "spelling"),
      phonetic: str(obj(item), "phonetic"),
    })),
    usageNotes: strings(raw.usageNotes),
    references: strings(raw.references),
    supplements: list(raw.supplements).map((item) => ({
      title: str(obj(item), "title"),
      text: str(obj(item), "text"),
    })),
    related,
    meanings: meanings(raw.meanings),
  };
}

/** Mirror of PublishedDictionaryDatabase.normalize (Java's \s is ASCII whitespace only). */
export function lookupKey(value: string) {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/[ \t\n\x0B\f\r]+/g, " ")
    .toLowerCase();
}

export async function exportPublishedSqlite(output: string) {
  const target = resolve(output);
  const temporary = `${target}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  await rm(temporary, { force: true });
  const db = new DatabaseSync(temporary);
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      PRAGMA page_size = 4096;
      CREATE TABLE android_metadata (locale TEXT);
      INSERT INTO android_metadata VALUES ('en_US');
      CREATE TABLE word (slot INTEGER, id TEXT, payload TEXT NOT NULL, PRIMARY KEY(slot, id)) WITHOUT ROWID;
      CREATE TABLE lookup (slot INTEGER, kind INTEGER, lookup TEXT COLLATE NOCASE, word_id TEXT, PRIMARY KEY(slot, kind, lookup, word_id)) WITHOUT ROWID;
      CREATE INDEX lookup_word ON lookup(slot, word_id);
      CREATE TABLE checkpoint (id INTEGER PRIMARY KEY, base TEXT, target TEXT, cursor TEXT, fresh INTEGER NOT NULL DEFAULT 0);
    `);
    const insertWord = db.prepare("INSERT INTO word VALUES (0, ?, ?)");
    const insertKey = db.prepare(
      "INSERT OR IGNORE INTO lookup VALUES (0, ?, ?, ?)",
    );
    let releaseId: string | undefined;
    let cursor: string | undefined;
    let words = 0;
    let keys = 0;
    db.exec("BEGIN");
    do {
      const page = await offlineRelease({
        ...(releaseId ? { releaseId } : {}),
        ...(cursor ? { cursor } : {}),
      });
      if (releaseId && page.releaseId !== releaseId)
        throw new Error("The active release changed during export.");
      releaseId = page.releaseId;
      for (const change of page.changes as {
        wordId: string;
        removed?: boolean;
        word?: Raw;
      }[]) {
        if (change.removed || !change.word) continue;
        const payload = appPayload(change.word);
        if (payload.id !== change.wordId)
          throw new Error(`Word ${change.wordId} has a different id.`);
        insertWord.run(payload.id, JSON.stringify(payload));
        words++;
        const add = (kind: number, values: string[]) => {
          for (const key of new Set(values.map(lookupKey).filter(Boolean))) {
            insertKey.run(kind, key, payload.id);
            keys++;
          }
        };
        add(0, [payload.spelling, ...strings(change.word.otherSpellings)]);
        add(
          1,
          list(change.word.dictionaryRefs)
            .map((ref) => str(obj(ref), "sourceEntryId"))
            .filter((key) => key.startsWith("av:")),
        );
      }
      cursor = "cursor" in page ? page.cursor : undefined;
      if (words && words % 20000 < 300)
        console.log(`Exported ${words} words...`);
    } while (cursor);
    if (!releaseId || !words)
      throw new Error("The active dictionary release is empty.");
    db.prepare("INSERT INTO checkpoint VALUES (1, ?, NULL, NULL, 0)").run(
      releaseId,
    );
    db.exec("COMMIT");
    db.exec(`PRAGMA user_version = ${schemaVersion}`);
    db.exec("VACUUM");
    const check = db.prepare("PRAGMA integrity_check").get() as Record<
      string,
      string
    >;
    if (Object.values(check)[0] !== "ok")
      throw new Error("SQLite integrity check failed.");
    db.close();
    await rename(temporary, target);
    const digest = createHash("sha256")
      .update(await readFile(target))
      .digest("hex");
    await writeFile(
      target.replace(/\.sqlite$/, "") + ".sha256",
      `${digest}\n`,
      "ascii",
    );
    console.log(`Published dictionary SQLite ready: ${target}`);
    console.log(
      `Release ${releaseId}: ${words} words, ${keys} lookup keys, sha256 ${digest}`,
    );
  } catch (error) {
    if (db.isOpen) db.close();
    await rm(temporary, { force: true });
    throw error;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]).endsWith("export-published-sqlite.ts")
) {
  const output = process.argv[2];
  if (!output)
    throw new Error(
      "Usage: tsx tools/dictionary/export-published-sqlite.ts <output.sqlite>",
    );
  await exportPublishedSqlite(output);
}
