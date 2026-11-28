import * as inputs from "../contracts/survival.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { firebaseSurvivalStore } from "../infrastructure/game/survival-store.js";
import { createSurvivalService } from "../services/survival.js";
import { empty } from "../domain/values.js";

const service = createSurvivalService(firebaseSurvivalStore);
export const survivalHandlers = {
  getEligibleSurvivalSource: controller(
    inputs.survivalEligibleInput,
    service.eligible,
  ),
  startSurvival: controller(inputs.startSurvivalInput, service.start),
  continueSurvival: controller(inputs.survivalContinueInput, service.continue),
  getSurvival: controller(inputs.survivalSessionInput, service.get),
  getLatestSurvival: controller(empty, service.latest),
  answerSurvival: controller(inputs.survivalAnswerInput, service.answer),
  stopSurvival: controller(inputs.survivalWriteInput, service.stop),
  useSurvivalLeaf: controller(inputs.survivalWriteInput, service.useLeaf),
};
export const getEligibleSurvivalSource = callable(
  "getEligibleSurvivalSource",
  survivalHandlers.getEligibleSurvivalSource,
);
export const startSurvival = callable(
  "startSurvival",
  survivalHandlers.startSurvival,
);
export const continueSurvival = callable(
  "continueSurvival",
  survivalHandlers.continueSurvival,
);
export const getSurvival = callable(
  "getSurvival",
  survivalHandlers.getSurvival,
);
export const getLatestSurvival = callable(
  "getLatestSurvival",
  survivalHandlers.getLatestSurvival,
);
export const answerSurvival = callable(
  "answerSurvival",
  survivalHandlers.answerSurvival,
);
export const stopSurvival = callable(
  "stopSurvival",
  survivalHandlers.stopSurvival,
);
export const useSurvivalLeaf = callable(
  "useSurvivalLeaf",
  survivalHandlers.useSurvivalLeaf,
);
