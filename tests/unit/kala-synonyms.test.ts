import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  mergeKalaConnections,
  parseKalaSynonyms,
} from "../../tools/dictionary/kala-synonyms.js";
import type { DictionaryManifest } from "../../tools/dictionary/manifest.js";
import {
  gradeSurvivalV4Question,
  nextSurvivalV4Question,
  survivalV4SenseKey,
} from "../../functions/src/domain/survival-v4-questions.js";
import type { SourceWord } from "../../functions/src/domain/dictionary/source.js";

const root = new URL(
  "../../tools/personalization/data/kala-tu-dien-day-du-v2/",
  import.meta.url,
);
const manifest = readFileSync(new URL("manifest.review.json", root), "utf8");
const data = JSON.parse(
  readFileSync(new URL("connections.review.json", root), "utf8"),
);
const relations = parseKalaSynonyms(data, manifest);
const dictionary = JSON.parse(manifest) as DictionaryManifest;
const words = new Map(dictionary.words.map((word) => [word.wordId, word]));

it("validates the real KALA provenance and rejects mismatched dictionaries", () => {
  const conversion = JSON.parse(
    readFileSync(new URL("conversion-report.json", root), "utf8"),
  );
  expect(data.sourceSha256).toBe(conversion.inputSha256);
  expect(relations.connections.length).toBeGreaterThan(0);
  expect(() => parseKalaSynonyms(data, manifest + " ")).toThrow("do not match");
  expect(() =>
    parseKalaSynonyms({ ...data, stats: { connections: 0 } }, manifest),
  ).toThrow("do not match");
  expect(data.manifestSha256).toBe(
    createHash("sha256").update(manifest).digest("hex"),
  );
  const keys = new Set(
    relations.connections.map((c) =>
      JSON.stringify([
        c.sourceWordId,
        c.sourceMeaningId,
        c.targetWordId,
        c.targetMeaningId,
      ]),
    ),
  );
  expect(keys.size).toBe(relations.connections.length);
  for (const c of relations.connections) {
    const source = words.get(c.sourceWordId)!;
    const target = words.get(c.targetWordId)!;
    const sense = source.meanings.find((s) => s.id === c.sourceMeaningId)!;
    const other = target.meanings.find((s) => s.id === c.targetMeaningId)!;
    expect(source.version).toBe(c.sourceWordVersion);
    expect(target.version).toBe(c.targetWordVersion);
    expect(other.partOfSpeech).toBe(sense.partOfSpeech);
    expect(
      source.meanings.filter((s) => s.partOfSpeech === sense.partOfSpeech),
    ).toHaveLength(1);
    expect(
      target.meanings.filter((s) => s.partOfSpeech === sense.partOfSpeech),
    ).toHaveLength(1);
    expect(
      keys.has(
        JSON.stringify([
          c.targetWordId,
          c.targetMeaningId,
          c.sourceWordId,
          c.sourceMeaningId,
        ]),
      ),
    ).toBe(true);
    expect(c.dictionaryRefs.length).toBeGreaterThanOrEqual(2);
  }
});

it("remaps imported canonical IDs and versions and deduplicates inherited relations", () => {
  const c = relations.connections[0];
  const source = words.get(c.sourceWordId)!;
  const target = words.get(c.targetWordId)!;
  const renamed = {
    ...source,
    wordId: "existing-word",
    version: source.version + 1,
  };
  const merged = new Map([
    [renamed.wordId, renamed],
    [target.wordId, target],
  ]);
  const owners = new Map([
    [source.spelling.toLowerCase(), renamed.wordId],
    [target.spelling.toLowerCase(), target.wordId],
  ]);
  const result = mergeKalaConnections(
    [],
    [c],
    [source, target],
    merged,
    owners,
  );
  expect(result[0]).toMatchObject({
    sourceWordId: renamed.wordId,
    sourceWordVersion: renamed.version,
  });
  expect(
    mergeKalaConnections(result, [c], [source, target], merged, owners),
  ).toEqual(result);
  expect(() => mergeKalaConnections([], [c], [], merged, owners)).toThrow(
    "endpoint is missing",
  );
});

it("generates and grades all six question kinds using extracted KALA content", () => {
  const selected = relations.connections
    .filter((c) =>
      [c.sourceWordId, c.targetWordId].every((id) =>
        /^[a-z]{3,12}$/i.test(words.get(id)!.spelling),
      ),
    )
    .slice(0, 80);
  const focus = new Map<string, SourceWord>();
  const add = (wordId: string, senseId: string) => {
    const word = words.get(wordId)!;
    focus.set(survivalV4SenseKey({ wordId, senseId }), {
      wordId,
      wordVersion: word.version,
      word,
      entry: { focusMeaningId: senseId },
    });
  };
  for (const c of selected) {
    add(c.sourceWordId, c.sourceMeaningId);
    add(c.targetWordId, c.targetMeaningId);
  }
  for (const word of dictionary.words
    .filter(
      (w) =>
        /^[a-z]{3,12}$/i.test(w.spelling) &&
        w.meanings.some((s) =>
          s.example?.toLowerCase().includes(w.spelling.toLowerCase()),
        ),
    )
    .slice(0, 30)) {
    for (const sense of word.meanings.filter((s) => s.example))
      add(word.wordId, sense.id);
  }
  const synonyms = new Map<string, string[]>();
  for (const c of selected) {
    const key = survivalV4SenseKey({
      wordId: c.sourceWordId,
      senseId: c.sourceMeaningId,
    });
    synonyms.set(key, [
      ...(synonyms.get(key) ?? []),
      survivalV4SenseKey({
        wordId: c.targetWordId,
        senseId: c.targetMeaningId,
      }),
    ]);
  }
  const bank = [...focus.values()];
  const speech = new Map(
    bank.map((w) => [w.wordId, w.word.spelling as string]),
  );
  const found = new Set<string>();
  for (let sequence = 0; sequence < 512 && found.size < 6; sequence++) {
    const q = nextSurvivalV4Question(
      { words: bank, synonyms, speech },
      "kala-source-check",
      sequence,
      0,
      [],
    );
    found.add(q.kind);
    expect(
      gradeSurvivalV4Question(
        q,
        q.kind === "SPELLING" ? q.solution : q.correctChoice,
      ),
    ).toBe(true);
  }
  expect(found).toEqual(
    new Set(["MEANING", "WORD", "BLANK", "LISTEN", "SPELLING", "SYNONYM"]),
  );
});
