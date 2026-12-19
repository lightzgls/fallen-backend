import * as input from "../contracts/survival-v4.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { firebaseSurvivalV4Store } from "../infrastructure/game/survival-v4-store.js";
import { createSurvivalV4Service } from "../services/survival-v4.js";
import { fail } from "../shared/errors.js";
import { z } from "zod";
import { identifier } from "../shared/validation.js";
import {
  prepareSurvivalV4Discovery,
  prepareSurvivalV4DiscoveryInput,
} from "../infrastructure/game/survival-v4-discovery.js";

const service = createSurvivalV4Service(firebaseSurvivalV4Store);

function requireSurvivalV4() {
  if (
    process.env.FUNCTIONS_EMULATOR !== "true" &&
    process.env.SURVIVAL_V4_ENABLED !== "true"
  ) {
    fail("FEATURE_UNAVAILABLE", "Vocabulary Survival V4 đang được kiểm thử.");
  }
}

export const survivalV4Handlers = {
  prepareDiscovery: controller(
    prepareSurvivalV4DiscoveryInput,
    prepareSurvivalV4Discovery,
    requireSurvivalV4,
  ),
  vocabulary: controller(
    z.object({ runId: identifier }).strict(),
    service.vocabulary,
    requireSurvivalV4,
  ),
  start: controller(
    input.startSurvivalV4Input,
    service.start,
    requireSurvivalV4,
  ),
  get: controller(input.getSurvivalV4Input, service.get, requireSurvivalV4),
  summary: controller(
    input.getSurvivalV4SummaryInput,
    service.summary,
    requireSurvivalV4,
  ),
  begin: controller(input.survivalV4Write, service.begin, requireSurvivalV4),
  upgrade: controller(
    input.chooseSurvivalV4UpgradeInput,
    service.upgrade,
    requireSurvivalV4,
  ),
  reroll: controller(input.survivalV4Write, service.reroll, requireSurvivalV4),
  rest: controller(
    input.chooseSurvivalV4RestInput,
    service.rest,
    requireSurvivalV4,
  ),
  action: controller(
    input.chooseSurvivalV4ActionInput,
    service.action,
    requireSurvivalV4,
  ),
  answer: controller(
    input.answerSurvivalV4Input,
    service.answer,
    requireSurvivalV4,
  ),
  fallbackListening: controller(
    input.fallbackSurvivalV4ListeningInput,
    service.fallbackListening,
    requireSurvivalV4,
  ),
};

export const startSurvivalV4 = callable(
  "startSurvivalV4",
  survivalV4Handlers.start,
);
export const prepareSurvivalV4Vocabulary = callable(
  "prepareSurvivalV4Vocabulary",
  survivalV4Handlers.prepareDiscovery,
);
export const getSurvivalV4Vocabulary = callable(
  "getSurvivalV4Vocabulary",
  survivalV4Handlers.vocabulary,
);
export const getSurvivalV4 = callable("getSurvivalV4", survivalV4Handlers.get);
export const getSurvivalV4Summary = callable(
  "getSurvivalV4Summary",
  survivalV4Handlers.summary,
);
export const beginSurvivalV4Encounter = callable(
  "beginSurvivalV4Encounter",
  survivalV4Handlers.begin,
);
export const chooseSurvivalV4Upgrade = callable(
  "chooseSurvivalV4Upgrade",
  survivalV4Handlers.upgrade,
);
export const rerollSurvivalV4Draft = callable(
  "rerollSurvivalV4Draft",
  survivalV4Handlers.reroll,
);
export const chooseSurvivalV4Rest = callable(
  "chooseSurvivalV4Rest",
  survivalV4Handlers.rest,
);
export const chooseSurvivalV4Action = callable(
  "chooseSurvivalV4Action",
  survivalV4Handlers.action,
);
export const answerSurvivalV4 = callable(
  "answerSurvivalV4",
  survivalV4Handlers.answer,
);
export const fallbackSurvivalV4Listening = callable(
  "fallbackSurvivalV4Listening",
  survivalV4Handlers.fallbackListening,
);
