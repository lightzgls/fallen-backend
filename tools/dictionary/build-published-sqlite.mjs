// Seed KALA into throwaway emulators, then export the Android published-dictionary SQLite.
// Usage: npm run kala:sqlite -- <output.sqlite>
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const output = process.argv[2];
if (!output) {
  console.error("Usage: npm run kala:sqlite -- <output.sqlite>");
  process.exit(1);
}

const env = {
  ...process.env,
  FALLEN_SEED_KALA: "1",
  GCLOUD_PROJECT: "demo-fallen",
  GOOGLE_CLOUD_PROJECT: "demo-fallen",
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  FIREBASE_STORAGE_EMULATOR_HOST: "127.0.0.1:9199",
  STORAGE_EMULATOR_HOST: "http://127.0.0.1:9199",
  FIREBASE_CONFIG:
    '{"projectId":"demo-fallen","storageBucket":"demo-fallen.firebasestorage.app"}',
};

function run(command) {
  console.log(`> ${command}`);
  const result = spawnSync(command, { stdio: "inherit", shell: true, env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const target = resolve(output).replaceAll("\\", "/");
run("npm run build -w functions");
run(
  "npx firebase emulators:exec --project demo-fallen --only auth,firestore,storage,functions " +
    `"npx tsx tools/seed.ts && npx tsx tools/dictionary/export-published-sqlite.ts \\"${target}\\""`,
);
