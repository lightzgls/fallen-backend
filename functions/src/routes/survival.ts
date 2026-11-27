import * as inputs from "../contracts/survival.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { firebaseSurvivalStore } from "../infrastructure/game/survival-store.js";
import { createSurvivalService } from "../services/survival.js";

const service = createSurvivalService(firebaseSurvivalStore);
export const survivalHandlers = {
  getEligibleSurvivalSource: controller(
    inputs.survivalSourceInput,
    service.eligible,
  ),
  startSurvival: controller(inputs.startSurvivalInput, service.start),
  getSurvival: controller(inputs.survivalSessionInput, service.get),
  answerSurvival: controller(inputs.survivalAnswerInput, service.answer),
  stopSurvival: controller(inputs.survivalWriteInput, service.stop),
};
export const getEligibleSurvivalSource = callable(
  "getEligibleSurvivalSource",
  survivalHandlers.getEligibleSurvivalSource,
);
export const startSurvival = callable(
  "startSurvival",
  survivalHandlers.startSurvival,
);
export const getSurvival = callable(
  "getSurvival",
  survivalHandlers.getSurvival,
);
export const answerSurvival = callable(
  "answerSurvival",
  survivalHandlers.answerSurvival,
);
export const stopSurvival = callable(
  "stopSurvival",
  survivalHandlers.stopSurvival,
);
