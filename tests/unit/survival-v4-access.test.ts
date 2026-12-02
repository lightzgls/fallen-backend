import { afterEach, expect, it, vi } from "vitest";
import { survivalV4Handlers } from "../../functions/src/routes/survival-v4.js";

afterEach(() => vi.unstubAllEnvs());

it.each([
  [undefined, undefined, "FEATURE_UNAVAILABLE"],
  ["false", "false", "FEATURE_UNAVAILABLE"],
  ["false", "true", "VALIDATION_FAILED"],
  ["true", "false", "VALIDATION_FAILED"],
])(
  "gates each V4 command with emulator=%s and feature=%s",
  async (emulator, feature, expected) => {
    vi.stubEnv("FUNCTIONS_EMULATOR", emulator);
    vi.stubEnv("SURVIVAL_V4_ENABLED", feature);
    const actor = { uid: "learner", contentAdmin: false, authTime: 0 };
    const { get, ...commands } = survivalV4Handlers;
    await expect(get(actor, { invalidField: true })).rejects.toMatchObject({
      details: { code: expected },
    });
    for (const command of Object.values(commands)) {
      await expect(command(actor, {})).rejects.toMatchObject({
        details: { code: expected },
      });
    }
  },
);
