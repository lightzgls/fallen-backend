import type { Transaction } from "firebase-admin/firestore";
import type { Actor } from "../../contracts/callable.js";
import type { SurvivalStore } from "../../contracts/survival.js";
import type { SurvivalSession } from "../../domain/survival.js";
import { assertActive } from "../firebase/access.js";
import { command } from "../firebase/commands.js";
import { db } from "../firebase/runtime.js";
import { createLearningReads } from "../learning/reads.js";
import { createLearningWrites } from "../learning/writes.js";

function survivalRef(actor: Actor, id: string) {
  return db.doc(`users/${actor.uid}/survivalSessions/${id}`);
}

function reader(actor: Actor, tx?: Transaction) {
  return {
    ...createLearningReads(actor, tx),
    async session(id: string) {
      const ref = survivalRef(actor, id);
      const snap = await (tx ? tx.get(ref) : ref.get());
      return snap.data() as SurvivalSession | undefined;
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
        },
        now.toDate(),
      ),
    );
  },
};
