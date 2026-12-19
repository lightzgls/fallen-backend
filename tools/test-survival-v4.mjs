import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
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
      "vitest run --config vitest.survival-v4.config.ts",
    ],
    {
      cwd: fileURLToPath(root),
      stdio: "inherit",
    },
  );
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(configFile);
}
