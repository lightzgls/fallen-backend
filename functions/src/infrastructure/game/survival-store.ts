import type { Transaction } from "firebase-admin/firestore";
import type { Actor } from "../../contracts/callable.js";
import type { SurvivalStore } from "../../contracts/survival.js";
import type { SourceWord } from "../../domain/dictionary/source.js";
import type { SurvivalSession } from "../../domain/survival.js";
import type { Source } from "../../domain/values.js";
import { assertActive } from "../firebase/access.js";
import { command } from "../firebase/commands.js";
import { db } from "../firebase/runtime.js";
import { createLearningReads } from "../learning/reads.js";
import { createLearningWrites } from "../learning/writes.js";
import { resolveRelease } from "../dictionary/word-reader.js";
import { hash } from "../../shared/values.js";

async function synonyms(words: SourceWord[], tx?: Transaction) {
  const pairs = new Map<string, string[]>();
  if (words.length === 0) return pairs;
  const known = new Map(words.map((word) => [word.wordId, word]));
  const release = await resolveRelease(undefined, tx);
  const collection = db.collection(
    `dictionaryReleases/${release.id}/connections`,
  );
  for (let index = 0; index < words.length; index += 30) {
    const ids = words.slice(index, index + 30).map((word) => word.wordId);
    const query = collection.where("sourceWordId", "in", ids);
    const rows = await (tx ? tx.get(query) : query.get());
    for (const row of rows.docs) {
      const link = row.data();
      if (link.type !== "SYNONYM" || link.active !== true) continue;
      const source = known.get(link.sourceWordId);
      const target = known.get(link.targetWordId);
      if (!source || !target || source.wordId === target.wordId) continue;
      if (
        source.wordVersion !== link.sourceWordVersion ||
        target.wordVersion !== link.targetWordVersion
      )
        continue;
      if (
        source.entry?.focusMeaningId &&
        source.entry.focusMeaningId !== link.sourceMeaningId
      )
        continue;
      if (
        target.entry?.focusMeaningId &&
        target.entry.focusMeaningId !== link.targetMeaningId
      )
        continue;
      const matches = pairs.get(source.wordId) ?? [];
      if (matches.length < 8 && !matches.includes(target.wordId)) {
        pairs.set(source.wordId, [...matches, target.wordId]);
      }
    }
  }
  return pairs;
}

async function listenable(wordIds: string[], tx?: Transaction) {
  const result = new Set<string>();
  for (let index = 0; index < wordIds.length; index += 100) {
    const refs = wordIds
      .slice(index, index + 100)
      .map((id) => db.doc(`words/${id}`));
    const rows = await (tx ? tx.getAll(...refs) : db.getAll(...refs));
    for (const row of rows) {
      if (row.data()?.speech?.listenAllowed === true) result.add(row.id);
    }
  }
  return result;
}

function survivalRef(actor: Actor, id: string) {
  return db.doc(`users/${actor.uid}/survivalSessions/${id}`);
}

function chestRef(actor: Actor) {
  return db.doc(`users/${actor.uid}/survivalInventory/chest`);
}

function pathRef(actor: Actor, source: Source) {
  return db.doc(
    `users/${actor.uid}/survivalJourneys/${hash(source).slice(0, 32)}`,
  );
}

function latestRef(actor: Actor) {
  return db.doc(`users/${actor.uid}/survivalJourneys/latest`);
}

function reader(actor: Actor, tx?: Transaction) {
  return {
    ...createLearningReads(actor, tx),
    synonyms: (words: SourceWord[]) => synonyms(words, tx),
    listenable: (wordIds: string[]) => listenable(wordIds, tx),
    async session(id: string) {
      const ref = survivalRef(actor, id);
      const snap = await (tx ? tx.get(ref) : ref.get());
      return snap.data() as SurvivalSession | undefined;
    },
    async leaves() {
      const ref = chestRef(actor);
      const snap = await (tx ? tx.get(ref) : ref.get());
      return (snap.data()?.leaves as number | undefined) ?? 0;
    },
    async unlockedStage(source: Source) {
      const ref = pathRef(actor, source);
      const snap = await (tx ? tx.get(ref) : ref.get());
      return (snap.data()?.unlocked as number | undefined) ?? 1;
    },
    async latestSession() {
      const ref = latestRef(actor);
      const snap = await (tx ? tx.get(ref) : ref.get());
      return snap.data()?.sessionId as string | undefined;
    },
  };
}

export const firebaseSurvivalStore: SurvivalStore = {
  async read(actor, run) {
    await assertActive(actor);
    return run(reader(actor));
  },
  async command(actor, name, input, run) {
    return command(actor, name, input, (tx, now) =>
      run(
        {
          ...reader(actor, tx),
          ...createLearningWrites(actor, tx),
          save(session) {
            tx.set(survivalRef(actor, session.id), session);
          },
          saveLeaves(leaves) {
            tx.set(chestRef(actor), { leaves });
          },
          saveUnlockedStage(source, unlocked) {
            tx.set(pathRef(actor, source), { unlocked });
          },
          saveLatestSession(sessionId) {
            tx.set(latestRef(actor), { sessionId });
          },
        },
        now.toDate(),
      ),
    );
  },
};
