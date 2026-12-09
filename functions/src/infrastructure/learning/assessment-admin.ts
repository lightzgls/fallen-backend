import { z } from "zod";
import type { Actor } from "../../contracts/callable.js";
import { assessmentQuestionsSchema } from "../../contracts/learning/assessment-admin.js";
import {
  assessmentVersion,
  questions,
} from "../../domain/english-level-bank.js";
import {
  checkVersion,
  identifier,
  parse,
  version,
} from "../../shared/validation.js";
import { fail } from "../../shared/errors.js";
import { assertActive } from "../firebase/access.js";
import { command } from "../firebase/commands.js";
import { db } from "../firebase/runtime.js";

const config = db.doc("config/englishLevelAssessment");
const draft = db.doc("config/englishLevelAssessmentDraft");
const revisions = db.collection("englishLevelAssessmentVersions");
const draftSchema = z.object({
  version,
  questions: assessmentQuestionsSchema.nullable(),
});
const revisionSchema = z.object({
  assessmentVersion: identifier,
  questions: assessmentQuestionsSchema,
});

export async function readAssessment(requested?: string) {
  const active =
    requested ??
    (await config.get()).data()?.assessmentVersion ??
    assessmentVersion;
  if (active === assessmentVersion) return { assessmentVersion, questions };
  const snapshot = await revisions.doc(parse(identifier, active)).get();
  if (!snapshot.exists)
    fail("VALIDATION_FAILED", "Phiên bản đề không tồn tại. Hãy tải lại đề.");
  return revisionSchema.parse(snapshot.data());
}

export async function getAssessmentEditor(actor: Actor) {
  await assertActive(actor);
  const [active, snapshot] = await Promise.all([readAssessment(), draft.get()]);
  return {
    active,
    draft: snapshot.exists
      ? draftSchema.parse(snapshot.data())
      : { version: 0, questions: null },
  };
}

export function editAssessment(
  actor: Actor,
  input: {
    commandId: string;
    expectedVersion: number;
    questions?: z.infer<typeof assessmentQuestionsSchema>;
  },
  action: "save" | "discard" | "publish",
) {
  return command(actor, action + "AssessmentDraft", input, async (tx, now) => {
    const snapshot = await tx.get(draft);
    const current = snapshot.exists
      ? draftSchema.parse(snapshot.data())
      : { version: 0, questions: null };
    checkVersion(current.version, input.expectedVersion);
    const next = current.version + 1;
    if (action === "publish") {
      const published = current.questions;
      if (
        !published ||
        ["A1", "A2", "B1"].some(
          (level) =>
            published.filter((question) => question.cefrLevel === level)
              .length < 3,
        )
      )
        fail(
          "VALIDATION_FAILED",
          "Cần ít nhất 3 câu hỏi cho mỗi mức A1, A2 và B1.",
        );
      const id = draft.id + "-" + next;
      tx.create(revisions.doc(id), {
        assessmentVersion: id,
        questions: published,
        publishedAt: now,
        publishedBy: actor.uid,
      });
      tx.set(config, { assessmentVersion: id });
      tx.set(draft, { version: next, questions: null });
      return { version: next, assessmentVersion: id };
    }
    tx.set(draft, { version: next, questions: input.questions ?? null });
    return { version: next };
  });
}
