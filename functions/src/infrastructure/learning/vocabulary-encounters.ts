import { FieldValue, type Transaction } from "firebase-admin/firestore";
import type { Actor } from "../../contracts/callable.js";
import type { SurvivalV4Question } from "../../domain/survival-v4-questions.js";
import { hash } from "../../shared/values.js";
import { db } from "../firebase/runtime.js";

export const vocabularyEncounterRef = (
  actor: Actor,
  encounter: { wordId: string; senseId: string },
) => db.doc(`users/${actor.uid}/vocabularyEncounters/${hash(encounter)}`);

export function recordVocabularyEncounter(
  actor: Actor,
  tx: Transaction,
  encounter: { wordId: string; senseId: string },
  source: "FLASHCARD" | "GAME" | "SURVIVAL" | "SURVIVAL_V4",
  correct?: boolean,
  pendingSurvivalReview?: SurvivalV4Question["kind"] | null,
) {
  tx.set(
    vocabularyEncounterRef(actor, encounter),
    {
      ...encounter,
      encounteredAt: FieldValue.serverTimestamp(),
      sources: FieldValue.arrayUnion(source),
      encounterCount: FieldValue.increment(1),
      ...(correct !== undefined && { lastAnswerCorrect: correct }),
      ...(pendingSurvivalReview !== undefined && {
        survivalV4MissKind: pendingSurvivalReview ?? FieldValue.delete(),
        survivalV4MissAt:
          pendingSurvivalReview === null
            ? FieldValue.delete()
            : FieldValue.serverTimestamp(),
      }),
    },
    { merge: true },
  );
}
