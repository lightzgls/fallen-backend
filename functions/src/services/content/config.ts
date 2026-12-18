import type { Actor } from "../../contracts/callable.js";
import type { ConfigurationStore } from "../../contracts/content/ports.js";
import type {
  GetSpeechInput,
  SaveSpeechInput,
} from "../../contracts/content/config-inputs.js";
import { contentVersion } from "../../domain/content-rules.js";
import { fail } from "../../shared/errors.js";
import { required } from "./required.js";
export function createConfigurationOperations(store: ConfigurationStore) {
  return {
    getSpeech: async (actor: Actor, req: GetSpeechInput) => {
      await store.active(actor);
      return (
        (await store.speech(req.wordId)) ?? {
          provider: "ANDROID_TTS",
          text: "",
          listenAllowed: false,
          version: 0,
        }
      );
    },
    saveSpeech: async (actor: Actor, req: SaveSpeechInput) =>
      store.command(actor, "saveSpeech", req, async (tx) => {
        const release = await tx.release(),
          entry = required(await tx.releaseEntry(release.id, req.wordId));
        const lexical = await tx.wordVersion(req.wordId, entry.wordVersion),
          old = await tx.speech(req.wordId);
        contentVersion(old?.version ?? 0, req.expectedVersion);
        if (req.listenAllowed && (!entry.active || !lexical.meanings.length))
          fail("VALIDATION_FAILED");
        const speech = {
          provider: "ANDROID_TTS",
          text: lexical.spelling,
          listenAllowed: req.listenAllowed,
          version: req.expectedVersion + 1,
        };
        tx.stageSpeech(req.wordId, speech);
        return speech;
      }),
  };
}
