import { dictionaryEditSchema } from "../../functions/src/contracts/dictionary/admin-edits.js";
import { db } from "../../functions/src/infrastructure/firebase/runtime.js";
import { hash } from "../../functions/src/shared/values.js";
import { fail } from "../../functions/src/shared/errors.js";
import { checkVersion } from "../../functions/src/shared/validation.js";
import { manifestSchema, type DictionaryManifest } from "./manifest.js";
import { publishDictionaryManifest } from "./publish.js";

export async function publishAdminDictionaryEdits(
  base: DictionaryManifest,
  releaseId: string,
  expectedVersion: number,
  commandId: string,
  saveManifest?: (manifest: DictionaryManifest) => Promise<void>,
) {
  const release = (
    await db.doc(`dictionaryReleases/${releaseId}`).get()
  ).data();
  if (
    release?.publishCommandId === commandId &&
    ["PUBLISHED", "RETIRED"].includes(release.state)
  )
    return { releaseId, version: release.publishedConfigVersion };
  const config = (await db.doc("config/dictionary").get()).data();
  checkVersion(config?.version, expectedVersion);
  if (
    releaseId === base.releaseId ||
    config?.activeReleaseId !== base.releaseId
  )
    fail(
      "CONFLICT",
      "Dùng manifest gốc của bản phát hành đang hoạt động và mã bản phát hành mới.",
    );
  const activeRelease = (
    await db.doc(`dictionaryReleases/${base.releaseId}`).get()
  ).data();
  if (
    activeRelease?.contentHash !== hash(base) ||
    (activeRelease.hasLearningCatalog && !base.learningCatalog)
  )
    fail(
      "MANIFEST_MISMATCH",
      "Manifest nguồn phải khớp bản phát hành và danh mục học đang dùng.",
    );
  const snapshots = (
    await db
      .collection("dictionaryEdits")
      .where("pending", "==", true)
      .where("releaseId", "==", base.releaseId)
      .get()
  ).docs;
  if (!snapshots.length)
    fail(
      "VALIDATION_FAILED",
      "Không có mục từ chờ phát hành cho phiên bản hiện tại.",
    );

  const words = new Map(base.words.map((word) => [word.wordId, word]));
  const sourceId = "fallen-admin";
  const sources = [...base.sources];
  if (!sources.some((source) => source.sourceId === sourceId)) {
    sources.push({
      sourceId,
      name: "fallEN editorial team",
      version: "1",
      license: "Editorial content authorized for redistribution by fallEN",
      redistributionAllowed: true,
    });
  }
  for (const snapshot of snapshots) {
    const value = snapshot.data();
    const {
      version: _revision,
      pending: _pending,
      updatedBy: _author,
      updatedAt: _at,
      ...raw
    } = value;
    const edit = dictionaryEditSchema.parse(raw);
    const old = words.get(edit.wordId);
    checkVersion(old?.version ?? 0, edit.baseVersion);
    if (edit.operation === "DISCARD") fail("VALIDATION_FAILED");
    if (edit.operation === "RETIRE") {
      if (!old) fail("WORD_NOT_FOUND");
      words.set(edit.wordId, { ...old, active: false });
    } else {
      const source = {
        sourceId,
        sourceEntryId: edit.wordId,
        sourceVersion: "1",
      };
      words.set(edit.wordId, {
        ...edit.entry,
        wordId: edit.wordId,
        version: edit.baseVersion + _revision,
        active: true,
        listenAllowed: old?.listenAllowed ?? false,
        dictionaryRefs: old
          ? [
              ...old.dictionaryRefs.filter((ref) => ref.sourceId !== sourceId),
              source,
            ]
          : [source],
      });
    }
  }
  function activeMeaning(wordId: string, meaningId: string) {
    const word = words.get(wordId);
    return word?.active && word.meanings.some((item) => item.id === meaningId)
      ? word
      : undefined;
  }
  const manifest = manifestSchema.parse({
    ...base,
    releaseId,
    sources,
    words: [...words.values()],
    connections: base.connections.flatMap((connection) => {
      const source = activeMeaning(
        connection.sourceWordId,
        connection.sourceMeaningId,
      );
      const target = activeMeaning(
        connection.targetWordId,
        connection.targetMeaningId,
      );
      return source && target
        ? [
            {
              ...connection,
              sourceWordVersion: source.version,
              targetWordVersion: target.version,
            },
          ]
        : [];
    }),
    ...(base.learningCatalog
      ? {
          learningCatalog: {
            ...base.learningCatalog,
            candidates: base.learningCatalog.candidates.filter(
              ({ wordId, meaningId }) => activeMeaning(wordId, meaningId),
            ),
          },
        }
      : {}),
  });
  await saveManifest?.(manifest);
  const result = await publishDictionaryManifest(
    manifest,
    expectedVersion,
    commandId,
  );
  for (const snapshot of snapshots) {
    await db.runTransaction(async (tx) => {
      const current = (await tx.get(snapshot.ref)).data();
      if (current?.version === snapshot.data().version) {
        tx.update(snapshot.ref, {
          pending: false,
          publishedReleaseId: releaseId,
        });
      }
    });
  }
  return result;
}
