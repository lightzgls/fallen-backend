import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { identifier } from "../../functions/src/shared/validation.js";
import { manifestSchema } from "./manifest.js";

const [file, project, expectedVersion, commandId, ...extra] =
  process.argv.slice(2);
const [flag, releaseId, outputManifest] = extra;
if (
  !file ||
  !project ||
  !expectedVersion ||
  !commandId ||
  (extra.length &&
    (flag !== "--admin-edits" ||
      !releaseId ||
      !outputManifest ||
      extra.length !== 3))
) {
  throw new Error(
    "Usage: tsx tools/dictionary/publish-file.ts <manifest> <project> <expected-config-version> <command-id> [--admin-edits <new-release-id> <output-manifest>]",
  );
}
const expected = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().nonnegative())
  .parse(expectedVersion);
identifier.parse(commandId);
const manifest = manifestSchema.parse(JSON.parse(await readFile(file, "utf8")));
if (
  process.env.GCLOUD_PROJECT !== project ||
  process.env.GOOGLE_CLOUD_PROJECT !== project
) {
  throw new Error(
    "GCLOUD_PROJECT and GOOGLE_CLOUD_PROJECT must match the explicitly selected project.",
  );
}
const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST;
const storageEmulator =
  process.env.STORAGE_EMULATOR_HOST ||
  process.env.FIREBASE_STORAGE_EMULATOR_HOST;
if (
  project.startsWith("demo-")
    ? !firestoreEmulator || !storageEmulator
    : !!firestoreEmulator || !!storageEmulator
) {
  throw new Error(
    "Demo publication requires both emulators. Live publication requires a live project and no emulator variables.",
  );
}
const { publishDictionaryManifest } = await import("./publish.js");
if (releaseId && outputManifest) {
  const { publishAdminDictionaryEdits } =
    await import("./publish-admin-edits.js");
  console.log(
    await publishAdminDictionaryEdits(
      manifest,
      identifier.parse(releaseId),
      expected,
      commandId,
      async (next) => {
        const json = JSON.stringify(next, null, 2) + "\n";
        try {
          await writeFile(outputManifest, json, { flag: "wx" });
        } catch (error) {
          if (
            (error as NodeJS.ErrnoException).code !== "EEXIST" ||
            (await readFile(outputManifest, "utf8")) !== json
          )
            throw error;
        }
      },
    ),
  );
} else {
  console.log(await publishDictionaryManifest(manifest, expected, commandId));
}
