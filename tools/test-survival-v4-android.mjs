import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const windows = process.platform === "win32";
const callableUrl = "http://127.0.0.1:5001/demo-fallen/asia-southeast1";

function run(file, args, options = {}) {
  const result = spawnSync(file, args, {
    cwd: root,
    stdio: "inherit",
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `${basename(file)} failed (${result.status ?? result.signal}).`,
    );
  return result.stdout;
}

export function prepareAndroid(checkout, serial, mode) {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const adbName = windows ? "adb.exe" : "adb";
  const adbPath = sdk ? join(sdk, "platform-tools", adbName) : adbName;
  run(adbPath, ["-s", serial, "get-state"]);

  const tasks = [
    ":app:assembleDebug",
    ":app:assembleDebugAndroidTest",
    "-PfirebaseProjectId=demo-fallen",
    "-PfirebaseEmulatorHost=127.0.0.1",
  ];
  if (mode === "--counter") tasks.push("-PsurvivalBenchmark=true");
  if (windows)
    run("cmd.exe", ["/d", "/c", "gradlew.bat", ...tasks], { cwd: checkout });
  else run("./gradlew", tasks, { cwd: checkout });

  return {
    SURVIVAL_V4_ANDROID_CHECKOUT: checkout,
    SURVIVAL_V4_ANDROID_SERIAL: serial,
    SURVIVAL_V4_ADB: adbPath,
    SURVIVAL_V4_ANDROID_MODE: mode,
  };
}

function testAndroid() {
  const {
    SURVIVAL_V4_ANDROID_CHECKOUT: checkout,
    SURVIVAL_V4_ANDROID_SERIAL: serial,
    SURVIVAL_V4_ADB: adbPath,
    SURVIVAL_V4_ANDROID_MODE: mode,
    FIREBASE_AUTH_EMULATOR_HOST: auth,
    FIRESTORE_EMULATOR_HOST: firestore,
    FIREBASE_STORAGE_EMULATOR_HOST: storage,
  } = process.env;
  if (
    auth !== "127.0.0.1:9099" ||
    firestore !== "127.0.0.1:18080" ||
    storage !== "127.0.0.1:9199" ||
    !checkout ||
    !adbPath ||
    !serial ||
    !["--android", "--counter"].includes(mode)
  ) {
    throw new Error(
      "Run this suite through npm run test:survival-v4 -- --android or --counter.",
    );
  }

  const email = `survival-${randomUUID()}@example.test`;
  const password = randomUUID();
  const counter = mode === "--counter";
  const testApks = join(checkout, "app/build/outputs/apk/androidTest/debug");
  const { applicationId } = JSON.parse(
    readFileSync(join(testApks, "output-metadata.json"), "utf8"),
  );
  if (counter && !applicationId.endsWith(".survivalbench.test")) {
    throw new Error(
      "The Android checkout must support the separate Survival benchmark package.",
    );
  }
  const account = counter ? "COUNTER" : "ANDROID";
  const testAccount = counter ? "survivalV4Counter" : "survivalV4Journey";
  const capture = { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" };
  const adb = (args, options = {}) =>
    run(adbPath, ["-s", serial, ...args], options);
  if (counter) {
    const virtual = ["ro.kernel.qemu", "ro.boot.qemu"].some(
      (key) => adb(["shell", "getprop", key], capture).trim() === "1",
    );
    if (
      !virtual &&
      /^\s*showing=true\s*$/m.test(
        adb(["shell", "dumpsys", "window", "policy"], capture),
      )
    ) {
      throw new Error(
        "Unlock the selected Android device before running the counter benchmark.",
      );
    }
    console.log(
      `Counter benchmark target: ${virtual || serial.startsWith("emulator-") ? "Android Emulator" : "physical Android device"}`,
    );
  }
  run(
    process.execPath,
    [
      join(root, "node_modules/vitest/vitest.mjs"),
      "run",
      "--config",
      "vitest.survival-v4.config.ts",
      "tests/emulator/survival-v4.test.ts",
      "-t",
      counter
        ? "prepares an Android Guard counterattack benchmark"
        : "prepares the deterministic journey for Android",
    ],
    {
      env: {
        ...process.env,
        SURVIVAL_V4_CALLABLE_URL: callableUrl,
        [`SURVIVAL_V4_${account}_EMAIL`]: email,
        [`SURVIVAL_V4_${account}_PASSWORD`]: password,
      },
    },
  );

  const routes = new Map();
  for (const row of adb(["reverse", "--list"], capture).trim().split(/\r?\n/)) {
    const [, from, to] = row.trim().split(/\s+/);
    if (from && to) routes.set(from, to);
  }
  const added = [];
  try {
    for (const port of [9099, 5001, 9199]) {
      const route = `tcp:${port}`;
      if (routes.get(route) === route) continue;
      adb(["reverse", route, route]);
      added.push(route);
    }
    adb([
      "install",
      "-r",
      join(checkout, "app/build/outputs/apk/debug/app-debug.apk"),
    ]);
    adb(["install", "-r", "-t", join(testApks, "app-debug-androidTest.apk")]);
    const output = adb(
      [
        "shell",
        "am",
        "instrument",
        "-w",
        "-r",
        "-e",
        "survivalV4Firebase",
        "true",
        ...(process.env.SURVIVAL_V4_ANDROID_CAPTURE === "true"
          ? ["-e", "survivalV4Capture", "true"]
          : []),
        "-e",
        `${testAccount}Email`,
        email,
        "-e",
        `${testAccount}Password`,
        password,
        "-e",
        "class",
        counter
          ? "com.fallen.app.SurvivalV4CounterBenchmark"
          : "com.fallen.app.SurvivalV4ScreenTest,com.fallen.data.local.room.RoomHistoryStoreTest,com.fallen.app.SurvivalV4NavigationTest",
        `${applicationId}/androidx.test.runner.AndroidJUnitRunner`,
      ],
      capture,
    );
    process.stdout.write(output);
    const required = counter
      ? ["measuresTheGuardCounterattackWithTheRealAndroidClock"]
      : [
          "usesARestTicketAndClearsAllTwelveEncounters",
          "recoversInterruptedAnswersAndRestartsAfterDefeatOnFirebaseEmulator",
          "resumesAfterDictionaryLookupAndRefreshesWritesFromAnotherClient",
        ];
    if (
      !/^OK \([1-9]\d* tests?\)$/m.test(output) ||
      (counter && !/^V4 counter: .+ FPS by actual vsync/m.test(output)) ||
      required.some(
        (test) =>
          !new RegExp(`test=${test}\\r?\\nINSTRUMENTATION_STATUS_CODE: 0`).test(
            output,
          ),
      )
    ) {
      throw new Error(
        counter
          ? "The counterattack benchmark did not report a measurement."
          : "The Android journey, recovery and navigation tests must all pass.",
      );
    }
  } finally {
    const failures = [];
    for (const route of added) {
      const previous = routes.get(route);
      try {
        adb(
          previous
            ? ["reverse", route, previous]
            : ["reverse", "--remove", route],
        );
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) {
      console.error(
        new AggregateError(
          failures,
          "Could not restore every ADB reverse route.",
        ),
      );
      process.exitCode = 1;
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  testAndroid();
}
