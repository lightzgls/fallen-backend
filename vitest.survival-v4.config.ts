import { defineConfig } from "vitest/config";
import emulatorConfig from "./vitest.emulator.config.js";

export default defineConfig({
  test: {
    ...emulatorConfig.test,
    include: [
      "tests/emulator/survival-v4.test.ts",
      "tests/emulator/commands.test.ts",
      "tests/emulator/games.test.ts",
      "tests/emulator/learning.test.ts",
    ],
    env: {
      ...emulatorConfig.test?.env,
      SURVIVAL_V4_CALLABLE_URL:
        process.env.SURVIVAL_V4_CALLABLE_URL ??
        "http://127.0.0.1:5001/demo-fallen/asia-southeast1",
    },
  },
});
