import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareAndroid } from "./test-survival-v4-android.mjs";

const root = new URL("../", import.meta.url);
const args = process.argv.slice(2);
let android;
if (args.length) {
  const [mode, checkout, serial] = args;
  if (
    args.length !== 3 ||
    !["--android", "--counter"].includes(mode) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(serial) ||
    (mode === "--android" && !/^emulator-\d+$/.test(serial))
  ) {
    throw new Error(
      "Use npm run test:survival-v4 -- --android <mobile-checkout> <emulator-serial> or --counter <mobile-checkout> <serial>.",
    );
  }
  android = prepareAndroid(resolve(checkout), serial, mode);
}
const config = JSON.parse(readFileSync(new URL("firebase.json", root), "utf8"));
config.emulators.firestore.port = 18080;
config.emulators.ui.enabled = false;

const configName = `.firebase-survival-v4-${randomUUID()}.json`;
const configFile = new URL(configName, root);
const firebase = fileURLToPath(
  new URL("node_modules/firebase-tools/lib/bin/firebase.js", root),
);
writeFileSync(configFile, JSON.stringify(config), { flag: "wx" });
try {
  const run = spawnSync(
    process.execPath,
    [
      firebase,
      "emulators:exec",
      "--config",
      configName,
      "--project",
      "demo-fallen",
      "--only",
      "auth,firestore,storage,functions",
      android
        ? "node tools/test-survival-v4-android.mjs"
        : "vitest run --config vitest.survival-v4.config.ts",
    ],
    {
      cwd: fileURLToPath(root),
      stdio: "inherit",
      env: { ...process.env, ...android },
    },
  );
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(configFile);
}
