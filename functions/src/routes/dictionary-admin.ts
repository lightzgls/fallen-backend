import { z } from "zod";
import {
  listDictionaryEditsSchema,
  saveDictionaryEditSchema,
} from "../contracts/dictionary/admin-edits.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { command } from "../infrastructure/firebase/commands.js";
import { assertActive } from "../infrastructure/firebase/access.js";
import { db } from "../infrastructure/firebase/runtime.js";
import {
  readWord,
  readWordVersion,
} from "../infrastructure/dictionary/word-reader.js";
import { requireAdmin } from "../middleware/auth.js";
import { fail } from "../shared/errors.js";
import { checkVersion, identifier, parse } from "../shared/validation.js";

const drafts = db.collection("dictionaryEdits");
const read = controller(
  z.strictObject({ wordId: identifier }),
  async (actor, { wordId }) => {
    await assertActive(actor);
    const [snapshot, config] = await Promise.all([
      drafts.doc(wordId).get(),
      db.doc("config/dictionary").get(),
    ]);
    const releaseId = parse(identifier, config.data()?.activeReleaseId);
    const exists = await db
      .doc(`dictionaryReleases/${releaseId}/entries/${wordId}`)
      .get();
    const entry = exists.data();
    const word = entry?.active
      ? await readWord(wordId, releaseId)
      : entry
        ? {
            ...(await readWordVersion(wordId, entry.wordVersion)),
            active: false,
          }
        : null;
    return { draft: snapshot.data() ?? null, releaseId, word };
  },
  requireAdmin,
);

const list = controller(
  listDictionaryEditsSchema,
  async (actor, { after }) => {
    await assertActive(actor);
    const query = drafts.where("pending", "==", true).orderBy("__name__");
    const { docs } = await (after ? query.startAfter(after) : query)
      .limit(51)
      .get();
    return {
      items: docs.slice(0, 50).map((item) => item.data()),
      ...(docs.length > 50 ? { after: docs[49].id } : {}),
    };
  },
  requireAdmin,
);

const save = controller(
  saveDictionaryEditSchema,
  (actor, input) =>
    command(actor, "saveDictionaryEdit", input, async (tx, now) => {
      const { change } = input;
      const ref = drafts.doc(change.wordId);
      const current = (await tx.get(ref)).data();
      checkVersion(current?.version ?? 0, input.expectedVersion);
      if (change.operation !== "DISCARD") {
        const config = (await tx.get(db.doc("config/dictionary"))).data();
        if (config?.activeReleaseId !== change.releaseId)
          fail("CONFLICT", "Bản từ điển đã đổi. Tải lại trước khi chỉnh sửa.");
        const live = (
          await tx.get(
            db.doc(
              `dictionaryReleases/${change.releaseId}/entries/${change.wordId}`,
            ),
          )
        ).data();
        checkVersion(live?.wordVersion ?? 0, change.baseVersion);
        if (change.operation === "RETIRE" && !live?.active)
          fail("WORD_NOT_FOUND");
        if (change.operation === "UPSERT") {
          const ids = [
            ...new Set(
              change.entry.meanings.flatMap((item) =>
                item.imageAssetId ? [item.imageAssetId] : [],
              ),
            ),
          ];
          const images = ids.length
            ? await tx.getAll(...ids.map((id) => db.doc(`imageAssets/${id}`)))
            : [];
          for (const image of images) {
            const asset = image.data();
            if (
              !asset ||
              asset.state !== "VALIDATED" ||
              asset.kind === "IMPORT"
            )
              fail("VALIDATION_FAILED", "Ảnh chưa được xác thực.");
            if (!asset.dictionaryRefs?.length) {
              if (
                asset.createdBy !== actor.uid ||
                !change.authorizedImageIds.includes(image.id)
              )
                fail(
                  "VALIDATION_FAILED",
                  "Cần xác nhận quyền dùng ảnh do bạn tải lên.",
                );
              tx.update(image.ref, {
                dictionaryRefs: [
                  {
                    sourceId: "fallen-admin",
                    sourceEntryId: image.id,
                    sourceVersion: "1",
                  },
                ],
              });
            }
          }
        }
      }
      const version = input.expectedVersion + 1;
      tx.set(ref, {
        ...change,
        version,
        pending: change.operation !== "DISCARD",
        updatedBy: actor.uid,
        updatedAt: now,
      });
      return { version };
    }),
  requireAdmin,
);

export const dictionaryAdminHandlers = { read, list, save };
export const getDictionaryEdit = callable("getDictionaryEdit", read);
export const listDictionaryEdits = callable("listDictionaryEdits", list);
export const saveDictionaryEdit = callable("saveDictionaryEdit", save);
