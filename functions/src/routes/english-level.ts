import { readAssessment } from "../infrastructure/learning/assessment-admin.js";
import {
  englishLevelAssessmentSchema,
  saveEnglishLevelSchema,
} from "../contracts/learning/english-level.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import { profileStore } from "../infrastructure/profile/store.js";
import { requireUser } from "../middleware/auth.js";
import {
  estimateEnglishLevel as estimate,
  getEnglishLevelAssessment as getAssessment,
  saveEnglishLevel as save,
} from "../services/learning/english-level.js";
import { empty } from "../shared/validation.js";

export const englishLevelHandlers = {
  getAssessment: controller(empty, async () =>
    getAssessment(await readAssessment()),
  ),
  estimate: controller(englishLevelAssessmentSchema, async (_actor, input) =>
    estimate(input, await readAssessment(input.assessmentVersion)),
  ),
  save: controller(
    saveEnglishLevelSchema,
    (actor, input) => save(actor, input, profileStore, readAssessment),
    requireUser,
  ),
};

export const getEnglishLevelAssessment = callable(
  "getEnglishLevelAssessment",
  englishLevelHandlers.getAssessment,
  { access: "public" },
);
export const estimateEnglishLevel = callable(
  "estimateEnglishLevel",
  englishLevelHandlers.estimate,
  { access: "public" },
);
export const saveEnglishLevel = callable(
  "saveEnglishLevel",
  englishLevelHandlers.save,
);
