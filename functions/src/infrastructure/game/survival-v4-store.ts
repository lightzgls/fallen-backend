import { hash } from "../../shared/values.js";
import {
  FieldPath,
  Timestamp,
  type DocumentReference,
  type Transaction,
} from "firebase-admin/firestore";
import type { Actor } from "../../contracts/callable.js";
import type {
  SurvivalV4LookupHistory,
  SurvivalV4Practice,
  SurvivalV4Store,
  SurvivalV4WordCopy,
} from "../../contracts/survival-v4.js";
import type { SourceWord } from "../../domain/dictionary/source.js";
import type {
  SurvivalV4Mode,
  SurvivalV4Run,
} from "../../domain/survival-v4-journey.js";
import type {
  SurvivalV4Miss,
  SurvivalV4Vocabulary,
  SurvivalV4VocabularyBand,
  SurvivalV4Question,
} from "../../domain/survival-v4-questions.js";
import {
  questionOrder,
  survivalV4SenseKey,
} from "../../domain/survival-v4-questions.js";
import { dayKey } from "../../shared/clock.js";
import { fail } from "../../shared/errors.js";
import { identifier } from "../../shared/validation.js";
import { assertActive } from "../firebase/access.js";
import { command } from "../firebase/commands.js";
import { db } from "../firebase/runtime.js";
import { resolveRelease } from "../dictionary/word-reader.js";
import { readWordVersion } from "../dictionary/word-reader.js";
import { createLearningReads } from "../learning/reads.js";
import { createLearningWrites } from "../learning/writes.js";
import { survivalSynonyms } from "./survival-store.js";
import { survivalV4DiscoveryRef } from "./survival-v4-discovery.js";
import {
  consumeDiscovery,
  remainingDiscovery,
  type SurvivalV4Discovery,
} from "../../domain/survival-v4-discovery.js";
import {
  recordVocabularyEncounter,
  vocabularyEncounterRef,
} from "../learning/vocabulary-encounters.js";

const runsRef = (actor: Actor) =>
  db.collection(`users/${actor.uid}/survivalV4Runs`);
const runRef = (actor: Actor, id: string) => runsRef(actor).doc(id);
const latestRef = (actor: Actor, mode?: SurvivalV4Mode) =>
  db
    .collection(`users/${actor.uid}/survivalV4Progress`)
    .doc(mode === "ENDLESS" ? "latestEndless" : "latest");
const endlessRecordRef = (actor: Actor) =>
  latestRef(actor).parent.doc("endlessRecord");
const lookupRef = (actor: Actor) => latestRef(actor).parent.doc("lookup");
const bossRewardRef = (actor: Actor) =>
  latestRef(actor).parent.doc("bossReward");
const lookupPageSize = 1000;

const lookupPage = (root: DocumentReference, page: number) =>
  root.collection("survivalV4LookupPages").doc(String(page));

function reader(actor: Actor, tx?: Transaction) {
  const get = (ref: DocumentReference) => (tx ? tx.get(ref) : ref.get());
  return {
    async run(id: string) {
      return (await get(runRef(actor, id))).data() as SurvivalV4Run | undefined;
    },
    async latest(mode?: SurvivalV4Mode) {
      return (await get(latestRef(actor, mode))).data()?.runId as
        string | undefined;
    },
    async endlessRecord() {
      const wins: unknown = (await get(endlessRecordRef(actor))).get("wins");
      return typeof wins === "number" ? wins : 0;
    },
    async firstBossRunId() {
      const confirmed = (await get(bossRewardRef(actor))).get("runId");
      if (typeof confirmed === "string") return confirmed;
      const completed = runsRef(actor).where("status", "==", "WON").select();
      const legacyWins = await (tx ? tx.get(completed) : completed.get());
      return legacyWins.docs.reduce<
        (typeof legacyWins.docs)[number] | undefined
      >(
        (first, run) =>
          !first ||
          run.updateTime.seconds < first.updateTime.seconds ||
          (run.updateTime.seconds === first.updateTime.seconds &&
            run.updateTime.nanoseconds < first.updateTime.nanoseconds)
            ? run
            : first,
        undefined,
      )?.id;
    },
    practicedWords: (id: string) => practicedWords(runRef(actor, id)),
    async vocabulary(words: NonNullable<SurvivalV4Question["vocabulary"]>) {
      const memberships = await getAll(
        tx,
        words.map(({ wordId }) =>
          db.doc(`users/${actor.uid}/personalWords/${wordId}`),
        ),
      );
      return Promise.all(
        words.map(async (item, index) => ({
          word: await readWordVersion(item.wordId, item.wordVersion, tx),
          senseId: item.senseId,
          primary: item.primary,
          saved: memberships[index].get("active") === true,
        })),
      );
    },
  };
}

async function getAll(tx: Transaction | undefined, refs: DocumentReference[]) {
  const batchSize = 100;
  const groupSize = batchSize * 4;
  const documents = [];
  for (let start = 0; start < refs.length; start += groupSize) {
    const end = Math.min(start + groupSize, refs.length);
    const requests = [];
    for (let offset = start; offset < end; offset += batchSize) {
      const chunk = refs.slice(offset, offset + batchSize);
      requests.push(tx ? tx.getAll(...chunk) : db.getAll(...chunk));
    }
    for (const batch of await Promise.all(requests)) documents.push(...batch);
  }
  return documents;
}

async function readLookupPages(
  tx: Transaction,
  root: DocumentReference,
  count: number,
) {
  const pages = await getAll(
    tx,
    Array.from({ length: count }, (_, page) => lookupPage(root, page)),
  );
  return pages.flatMap((page) => {
    const wordIds = page.get("wordIds");
    if (!Array.isArray(wordIds))
      fail("INTERNAL", "Thiếu dữ liệu lịch sử tra cứu.");
    return wordIds as string[];
  });
}

async function lookupHistory(
  actor: Actor,
  tx: Transaction,
  run: SurvivalV4Run,
): Promise<SurvivalV4LookupHistory> {
  const root = lookupRef(actor);
  const [metadata, legacy] = await Promise.all([
    tx.get(root),
    run.lookupPageCount
      ? readLookupPages(tx, runRef(actor, run.id), run.lookupPageCount)
      : (run.lookupWordIds ?? []),
  ]);
  return {
    saved: await readLookupPages(tx, root, metadata.get("pageCount") ?? 0),
    legacy,
  };
}

function saveLookupHistory(
  actor: Actor,
  tx: Transaction,
  run: SurvivalV4Run,
  { saved, legacy }: SurvivalV4LookupHistory,
  validated: string[],
) {
  const words = [...new Set([...saved, ...legacy, ...validated])];
  if (words.length > saved.length) {
    const root = lookupRef(actor);
    const pageCount = Math.ceil(words.length / lookupPageSize);
    for (
      let page = Math.floor(saved.length / lookupPageSize);
      page < pageCount;
      page++
    ) {
      const start = page * lookupPageSize;
      tx.set(lookupPage(root, page), {
        wordIds: words.slice(start, start + lookupPageSize),
      });
    }
    tx.set(root, { pageCount });
  }
  for (let page = 0; page < (run.lookupPageCount ?? 0); page++) {
    tx.delete(lookupPage(runRef(actor, run.id), page));
  }
}

async function practicedWords(
  run: DocumentReference,
): Promise<SurvivalV4Practice[]> {
  type Item = Omit<SurvivalV4Practice, "spelling" | "meaning" | "example"> & {
    wordVersion: number;
    wordCopy?: SurvivalV4WordCopy;
  };
  const words = new Map<string, Item>();
  const answers = await run.collection("answers").get();
  const order = new Intl.Collator("en", { numeric: true });
  for (const doc of answers.docs.sort((first, second) =>
    order.compare(first.id, second.id),
  )) {
    const { wordId, wordVersion, senseId, correct, wordCopy, reviewState } =
      doc.data();
    const key = survivalV4SenseKey({ wordId, senseId });
    const previous = words.get(key);
    const needsReview =
      reviewState === "PENDING"
        ? true
        : reviewState === "RESOLVED"
          ? false
          : previous?.needsReview;
    words.set(key, {
      wordId,
      senseId,
      wordVersion,
      wordCopy,
      correct: (previous?.correct ?? 0) + Number(correct === true),
      incorrect: (previous?.incorrect ?? 0) + Number(correct === false),
      needsReview,
    });
  }
  const path = ({ wordId, wordVersion }: Item) =>
    `words/${wordId}/versions/${wordVersion}`;
  const paths = [
    ...new Set(
      [...words.values()].filter(({ wordCopy }) => !wordCopy).map(path),
    ),
  ];
  const versions = new Map(
    (
      await getAll(
        undefined,
        paths.map((value) => db.doc(value)),
      )
    ).map((doc) => [doc.ref.path, doc.data()]),
  );
  return [...words.values()].map((item) => {
    const { wordId, senseId, correct, incorrect, wordCopy, needsReview } = item;
    const counts = { wordId, senseId, correct, incorrect, needsReview };
    if (wordCopy) return { ...counts, ...wordCopy };
    const word = versions.get(path(item));
    const sense = word?.meanings?.find(
      (row: { id: string }) => row.id === senseId,
    );
    const example =
      typeof sense?.example === "string" ? sense.example.trim() : "";
    return {
      ...counts,
      spelling: typeof word?.spelling === "string" ? word.spelling : wordId,
      meaning: typeof sense?.text === "string" ? sense.text : "",
      ...(example ? { example } : {}),
    };
  });
}

async function addSynonymPairs(
  tx: Transaction,
  releaseId: string,
  words: SourceWord[],
  cursor: string,
) {
  const release = db.doc(`dictionaryReleases/${releaseId}`);
  const query = release
    .collection("connections")
    .orderBy(FieldPath.documentId())
    .limit(8);
  const page = await tx.get(query.startAt(cursor));
  const links = page.empty ? await tx.get(query) : page;
  const refs = links.docs.flatMap((doc) => {
    const link = doc.data();
    if (!link.active || link.type !== "SYNONYM") return [];
    return [
      {
        wordId: link.sourceWordId,
        wordVersion: link.sourceWordVersion,
        senseId: link.sourceMeaningId,
      },
      {
        wordId: link.targetWordId,
        wordVersion: link.targetWordVersion,
        senseId: link.targetMeaningId,
      },
    ];
  });
  const entries = await getAll(
    tx,
    refs.map((ref) => release.collection("entries").doc(ref.wordId)),
  );
  const active = refs.filter(
    (ref, i) =>
      entries[i].get("active") === true &&
      entries[i].get("wordVersion") === ref.wordVersion,
  );
  const versions = await getAll(
    tx,
    active.map((ref) =>
      db.doc(`words/${ref.wordId}/versions/${ref.wordVersion}`),
    ),
  );
  for (const [i, { wordId, wordVersion, senseId }] of active.entries()) {
    const word = versions[i].data();
    if (
      word?.wordId !== wordId ||
      word?.version !== wordVersion ||
      !word?.meanings?.some((m: { id: string }) => m.id === senseId)
    )
      continue;
    if (
      !words.some(
        (w) => w.wordId === wordId && w.entry?.focusMeaningId === senseId,
      )
    )
      words.push({
        wordId,
        wordVersion,
        word,
        entry: { focusMeaningId: senseId },
      });
  }
}

async function history(
  actor: Actor,
  tx: Transaction,
  canListen: boolean,
  lookedUpWordIds: string[],
  misses: SurvivalV4Miss[],
  now: Date,
  discovery?: SurvivalV4Discovery,
  run?: SurvivalV4Run,
): Promise<SurvivalV4Vocabulary> {
  const owner = db.doc(`users/${actor.uid}`);
  const [rated, encountered, duePlans] = await Promise.all([
    tx.get(owner.collection("wordProgress").orderBy("lastRatedAt", "desc")),
    tx.get(
      owner.collection("vocabularyEncounters").orderBy("encounteredAt", "desc"),
    ),
    createLearningReads(actor, tx).duePlans(dayKey(now)),
  ]);
  const learned = new Map<string, unknown>(
    rated.docs.flatMap((doc) =>
      doc.get("lastRatedAt") && identifier.safeParse(doc.id).success
        ? [[doc.id, doc.get("lastChoice")]]
        : [],
    ),
  );
  const meanings = new Map<string, Set<string>>();
  const outcomes = new Map<string, boolean>();
  const unresolved = new Set<string>();
  for (const miss of misses) {
    const senses = meanings.get(miss.wordId) ?? new Set<string>();
    senses.add(miss.senseId);
    meanings.set(miss.wordId, senses);
  }
  for (const doc of encountered.docs) {
    const wordId = doc.get("wordId");
    const senseId = doc.get("senseId");
    if (!identifier.safeParse(wordId).success || typeof senseId !== "string")
      continue;
    const prior = meanings.get(wordId) ?? new Set<string>();
    prior.add(senseId);
    meanings.set(wordId, prior);
    const correct = doc.get("lastAnswerCorrect");
    const key = survivalV4SenseKey({ wordId, senseId });
    if (typeof correct === "boolean" && !outcomes.has(key))
      outcomes.set(key, correct);
    if (doc.get("survivalV4MissKind")) unresolved.add(key);
  }
  const unfocused = new Set([...learned.keys(), ...lookedUpWordIds]);
  const ids = [...new Set([...unfocused, ...meanings.keys()])];
  if (!ids.length && !remainingDiscovery(discovery).length)
    return { words: [] };
  const release = await resolveRelease(undefined, tx);
  const entries = await getAll(
    tx,
    ids.map((id) => db.doc(`dictionaryReleases/${release.id}/entries/${id}`)),
  );
  const active = entries.flatMap((doc) => {
    const entry = doc.data();
    return entry?.active === true &&
      Number.isSafeInteger(entry.wordVersion) &&
      entry.wordVersion > 0
      ? [{ wordId: doc.id, wordVersion: entry.wordVersion as number }]
      : [];
  });
  const versions = await getAll(
    tx,
    active.map(({ wordId, wordVersion }) =>
      db.doc(`words/${wordId}/versions/${wordVersion}`),
    ),
  );
  const dataByPath = new Map(versions.map((doc) => [doc.ref.path, doc.data()]));
  const words = active.flatMap(({ wordId, wordVersion }): SourceWord[] => {
    const word = dataByPath.get(`words/${wordId}/versions/${wordVersion}`);
    if (word?.wordId !== wordId || word.version !== wordVersion) return [];
    const senses = Array.isArray(word.meanings) ? word.meanings : [];
    const recorded = meanings.get(wordId);
    const known = senses.filter(
      (sense) => typeof sense?.id === "string" && recorded?.has(sense.id),
    );
    const focus =
      known.length || !unfocused.has(wordId) ? known : senses.slice(0, 1);
    return focus.flatMap((meaning) =>
      typeof meaning?.id === "string"
        ? [{ wordId, wordVersion, word, entry: { focusMeaningId: meaning.id } }]
        : [],
    );
  });
  const pinned = remainingDiscovery(discovery);
  const pinnedVersions = await getAll(
    tx,
    pinned.map((item) =>
      db.doc(`words/${item.wordId}/versions/${item.wordVersion}`),
    ),
  );
  for (const [index, item] of pinned.entries()) {
    const word = pinnedVersions[index].data();
    if (
      word?.wordId !== item.wordId ||
      word.version !== item.wordVersion ||
      !word.meanings?.some((sense: { id: string }) => sense.id === item.senseId)
    )
      continue;
    const existing = words.findIndex(
      (value) =>
        value.wordId === item.wordId &&
        value.entry?.focusMeaningId === item.senseId,
    );
    const source = {
      wordId: item.wordId,
      wordVersion: item.wordVersion,
      word,
      entry: { focusMeaningId: item.senseId },
    };
    if (existing >= 0) words[existing] = source;
    else words.push(source);
  }
  if (
    run &&
    words.length &&
    release.connectionCount !== 0 &&
    questionOrder(run.seed, run.answers, run.wins, run.questionBag)[0] ===
      "SYNONYM"
  ) {
    await addSynonymPairs(
      tx,
      release.id,
      words,
      hash({ seed: run.seed, sequence: run.answers }),
    );
  }
  const wordIds = new Set(words.map(({ wordId }) => wordId));
  const [synonyms, speechDocs, dueMemberships] = await Promise.all([
    release.connectionCount === 0
      ? undefined
      : survivalSynonyms(words, tx, release.id, (wordId, senseId) =>
          survivalV4SenseKey({ wordId, senseId: senseId ?? "" }),
        ),
    canListen
      ? getAll(
          tx,
          [...wordIds].map((wordId) => db.doc(`words/${wordId}`)),
        )
      : [],
    getAll(
      tx,
      duePlans.flatMap(({ wordId }) =>
        wordIds.has(wordId)
          ? [owner.collection("personalWords").doc(wordId)]
          : [],
      ),
    ),
  ]);
  const byId = new Map(words.map(({ wordId, word }) => [wordId, word]));
  const speech = new Map<string, string>();
  for (const doc of speechDocs) {
    const meta = doc.get("speech");
    if (
      meta?.provider === "ANDROID_TTS" &&
      meta.listenAllowed === true &&
      typeof meta.text === "string" &&
      meta.text === byId.get(doc.id)?.spelling
    ) {
      speech.set(doc.id, meta.text);
    }
  }
  const due = new Set(
    dueMemberships.flatMap((doc) =>
      doc.get("active") === true ? [doc.id] : [],
    ),
  );
  const bands = new Map<string, SurvivalV4VocabularyBand>();
  for (const { wordId, entry } of words) {
    const key = survivalV4SenseKey({ wordId, senseId: entry!.focusMeaningId });
    const lastAnswer = outcomes.get(key);
    const lastChoice = learned.get(wordId);
    const band =
      unresolved.has(key) ||
      due.has(wordId) ||
      lastChoice === "NOT_REMEMBERED" ||
      lastAnswer === false
        ? "REVIEW"
        : lastChoice === "REMEMBERED" || lastAnswer === true
          ? "REINFORCE"
          : "NEW";
    bands.set(key, band);
  }
  const discoveryKeys = new Set(pinned.map(survivalV4SenseKey));
  return { words, synonyms, speech, bands, discoveryKeys };
}

type RecordedMiss = { miss: SurvivalV4Miss; at: Timestamp };

function recordedMiss(
  wordId: unknown,
  senseId: unknown,
  kind: unknown,
  at: unknown,
): RecordedMiss | undefined {
  if (
    typeof wordId !== "string" ||
    !identifier.safeParse(wordId).success ||
    typeof senseId !== "string" ||
    typeof kind !== "string" ||
    !(at instanceof Timestamp)
  )
    return;
  return {
    miss: {
      wordId,
      senseId,
      kind: kind as SurvivalV4Miss["kind"],
      eligibleAfter: 0,
    },
    at,
  };
}

function compareReviewTime(left: Timestamp, right: Timestamp) {
  return left.seconds - right.seconds || left.nanoseconds - right.nanoseconds;
}

async function legacyPendingReviews(actor: Actor, tx: Transaction) {
  const runs = await tx.get(runsRef(actor).select());
  const latest = new Map<
    string,
    RecordedMiss & { question: number; resolved: boolean }
  >();
  for (let start = 0; start < runs.size; start += 16) {
    const pages = await Promise.all(
      runs.docs
        .slice(start, start + 16)
        .map((run) =>
          tx.get(
            run.ref
              .collection("answers")
              .select(
                "wordId",
                "senseId",
                "kind",
                "correct",
                "reviewState",
                "answeredAt",
              ),
          ),
        ),
    );
    for (const page of pages) {
      for (const answer of page.docs) {
        const { wordId, senseId, kind, correct, reviewState, answeredAt } =
          answer.data();
        const resolved = reviewState === "RESOLVED";
        if (correct !== false && !resolved) continue;
        const record = recordedMiss(wordId, senseId, kind, answeredAt);
        if (!record) continue;
        const key = survivalV4SenseKey(record.miss);
        const previous = latest.get(key);
        const question = Number(answer.id.slice(1)) || 0;
        const order = previous ? compareReviewTime(record.at, previous.at) : 1;
        if (order > 0 || (order === 0 && question > previous!.question)) {
          latest.set(key, { ...record, question, resolved });
        }
      }
    }
  }
  return [...latest.values()].filter((record) => !record.resolved);
}

async function pendingReviews(actor: Actor, tx: Transaction) {
  const checkpoint = latestRef(actor).parent.doc("reviewBackfill");
  const [pending, migration] = await Promise.all([
    tx.get(
      db
        .collection(`users/${actor.uid}/vocabularyEncounters`)
        .orderBy("survivalV4MissAt"),
    ),
    tx.get(checkpoint),
  ]);
  const indexed = pending.docs.flatMap((doc) => {
    const record = recordedMiss(
      doc.get("wordId"),
      doc.get("senseId"),
      doc.get("survivalV4MissKind"),
      doc.get("survivalV4MissAt"),
    );
    return record ? [record] : [];
  });
  if (migration.get("complete") === true)
    return { misses: indexed.map(({ miss }) => miss) };

  const keys = new Set(indexed.map(({ miss }) => survivalV4SenseKey(miss)));
  const missing = (await legacyPendingReviews(actor, tx))
    .filter(({ miss }) => !keys.has(survivalV4SenseKey(miss)))
    .sort((a, b) => compareReviewTime(a.at, b.at));
  const backfill = missing.slice(0, 32);
  const misses = [...indexed, ...backfill]
    .sort((a, b) => compareReviewTime(a.at, b.at))
    .map(({ miss }) => miss);
  return {
    misses,
    saveBackfill: () => {
      for (const {
        miss: { wordId, senseId, kind },
        at,
      } of backfill) {
        tx.set(
          vocabularyEncounterRef(actor, { wordId, senseId }),
          {
            wordId,
            senseId,
            survivalV4MissKind: kind,
            survivalV4MissAt: at,
          },
          { merge: true },
        );
      }
      if (backfill.length === missing.length)
        tx.set(checkpoint, { complete: true });
    },
  };
}

export const firebaseSurvivalV4Store: SurvivalV4Store = {
  async read(actor, read) {
    await assertActive(actor);
    return read(reader(actor));
  },
  command(actor, name, input, run) {
    return command(actor, name, input, (tx, now) => {
      let discovery: { runId: string; packet: SurvivalV4Discovery } | undefined;
      return run(
        {
          ...reader(actor, tx),
          ...createLearningReads(actor, tx),
          ...createLearningWrites(actor, tx),
          history: async (canListen, lookedUpWordIds, misses, activeRun) => {
            if (activeRun?.mode === "ENDLESS") {
              const packet = (
                await tx.get(survivalV4DiscoveryRef(actor, activeRun.id))
              ).data() as SurvivalV4Discovery | undefined;
              if (packet) discovery = { runId: activeRun.id, packet };
            }
            return history(
              actor,
              tx,
              canListen,
              lookedUpWordIds,
              misses,
              now.toDate(),
              discovery?.packet,
              activeRun,
            );
          },
          consumeDiscovery: (question) => {
            if (discovery)
              tx.set(
                survivalV4DiscoveryRef(actor, discovery.runId),
                consumeDiscovery(discovery.packet, question),
              );
          },
          lookupHistory: (run) => lookupHistory(actor, tx, run),
          pendingReviews: () => pendingReviews(actor, tx),
          saveLookupHistory: (run, history, validated = []) =>
            saveLookupHistory(actor, tx, run, history, validated),
          saveRun: (value) => tx.set(runRef(actor, value.id), value),
          saveLatest: (id, mode) =>
            tx.set(latestRef(actor, mode), { runId: id }),
          saveEndlessRecord: (wins) =>
            tx.set(endlessRecordRef(actor), { wins }),
          saveFirstBossRun: (id) => tx.set(bossRewardRef(actor), { runId: id }),
          saveAnswer: (id, questionId, value) => {
            tx.create(
              runRef(actor, id).collection("answers").doc(questionId),
              value,
            );
            const { wordId, senseId, correct } = value;
            const pendingReview =
              value.reviewState === "PENDING"
                ? value.kind
                : value.reviewState === "RESOLVED"
                  ? null
                  : undefined;
            recordVocabularyEncounter(
              actor,
              tx,
              { wordId, senseId },
              "SURVIVAL_V4",
              correct,
              pendingReview,
            );
          },
        },
        now.toDate(),
      );
    });
  },
};
