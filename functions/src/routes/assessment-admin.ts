import {
  assessmentDraftCommand,
  saveAssessmentDraftSchema,
} from "../contracts/learning/assessment-admin.js";
import { controller } from "../controllers/controller.js";
import { callable } from "../handlers/callable.js";
import {
  editAssessment,
  getAssessmentEditor,
} from "../infrastructure/learning/assessment-admin.js";
import { requireAdmin } from "../middleware/auth.js";
import { empty } from "../shared/validation.js";

export const assessmentAdminHandlers = {
  get: controller(empty, getAssessmentEditor, requireAdmin),
  save: controller(
    saveAssessmentDraftSchema,
    (actor, input) => editAssessment(actor, input, "save"),
    requireAdmin,
  ),
  discard: controller(
    assessmentDraftCommand,
    (actor, input) => editAssessment(actor, input, "discard"),
    requireAdmin,
  ),
  publish: controller(
    assessmentDraftCommand,
    (actor, input) => editAssessment(actor, input, "publish"),
    requireAdmin,
  ),
};

export const getAdminAssessment = callable(
  "getAdminAssessment",
  assessmentAdminHandlers.get,
);
export const saveAdminAssessment = callable(
  "saveAdminAssessment",
  assessmentAdminHandlers.save,
);
export const discardAdminAssessment = callable(
  "discardAdminAssessment",
  assessmentAdminHandlers.discard,
);
export const publishAdminAssessment = callable(
  "publishAdminAssessment",
  assessmentAdminHandlers.publish,
);
