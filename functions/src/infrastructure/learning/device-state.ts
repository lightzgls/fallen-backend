import { z } from "zod";
import type { Actor } from "../../contracts/callable.js";
import { version } from "../../shared/validation.js";
import { hash } from "../../shared/values.js";
import { assertActive } from "../firebase/access.js";
import { db } from "../firebase/runtime.js";

const PAGE_SIZE = 100;

export const deviceRow = z
  .object({
    collection: z.string().regex(/^[a-zA-Z]{1,40}$/),
    key: z.string().min(1).max(300),
    /** JSON the apps agree on; the backend keeps it as it came. */
    value: z.string().min(1).max(100_000),
    /** When the learner made the change, in epoch milliseconds. */
    changedAt: version,
  })
  .strict();

export const syncLearnerDataInput = z
  .object({
    owner: z.string().min(1).max(128),
    cursor: version,
    changes: z.array(deviceRow).max(PAGE_SIZE),
  })
  .strict();

const stored = deviceRow.extend({ position: version });

/**
 * Keeps a learner's rows for their other devices. Every write gets the next position. A device
 * that has not read up to the last position gets the missing rows instead of writing, merges
 * them and tries again, so all merge rules live in the app.
 */
export async function exchangeDeviceState(
  actor: Actor,
  input: z.output<typeof syncLearnerDataInput>,
) {
  const rows = db.collection(`users/${actor.uid}/deviceState`);
  const headRef = db.doc(`users/${actor.uid}/deviceSync/head`);
  return db.runTransaction(async (tx) => {
    await assertActive(actor, tx);
    const head = version.parse((await tx.get(headRef)).data()?.position ?? 0);
    // A cursor ahead of the head belongs to data that no longer exists: start over.
    const cursor = input.cursor > head ? 0 : input.cursor;
    if (cursor < head || cursor !== input.cursor) {
      const page = await tx.get(
        rows
          .where("position", ">", cursor)
          .orderBy("position")
          .limit(PAGE_SIZE),
      );
      const items = page.docs.map((doc) => stored.parse(doc.data()));
      const next = page.size < PAGE_SIZE ? head : items.at(-1)!.position;
      return {
        saved: false,
        cursor: next,
        items: items.map(({ position: _position, ...row }) => row),
      };
    }
    let position = head;
    for (const row of input.changes) {
      position += 1;
      tx.set(rows.doc(hash([row.collection, row.key])), { ...row, position });
    }
    if (position !== head) tx.set(headRef, { position });
    return { saved: true, cursor: position, items: [] };
  });
}
