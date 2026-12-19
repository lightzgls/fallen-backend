// Export the Android published-dictionary SQLite from KALA seeded into throwaway emulators, or with --running
// from the emulators that setup:all already has open.
// Usage: npm run kala:sqlite -- <output.sqlite> [--running]
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const running = args.includes("--running");
const output = args.find((arg) => arg !== "--running");
if (!output) {
  console.error("Usage: npm run kala:sqlite -- <output.sqlite> [--running]");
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
const exporter = "npx tsx tools/dictionary/export-published-sqlite.ts";
if (running) {
  run(`${exporter} "${target}"`);
} else {
  run("npm run build -w functions");
  run(
    "npx firebase emulators:exec --project demo-fallen --only auth,firestore,storage,functions " +
      `"npx tsx tools/seed.ts && ${exporter} \\"${target}\\""`,
  );
}
