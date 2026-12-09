import { assessmentAdminHandlers } from "../../functions/src/routes/assessment-admin.js";
import { beforeEach, describe, expect, it } from "vitest";
import {
  assessmentVersion,
  questions,
} from "../../functions/src/domain/english-level-bank.js";
import { englishLevelHandlers } from "../../functions/src/routes/english-level.js";
import { profileHandlers } from "../../functions/src/routes/profile.js";
import type { Data } from "../../functions/src/shared/types.js";
import {
  admin,
  businessCode,
  learner,
  otherLearner,
  publicActor,
  resetData,
  seedData,
} from "./fixtures.js";

const estimatedAnswers = questions.map(({ id, cefrLevel, correct }) => ({
  questionId: id,
  optionId: cefrLevel === "B1" ? null : correct,
}));

beforeEach(async () => {
  await resetData();
  await seedData();
});

describe("English level profile", () => {
  it("publishes an immutable admin draft while grading an open beta assessment", async () => {
    const revised = questions.map((question, i) =>
      i === 0 ? { ...question, target: "milk drink", correct: "c" } : question,
    );
    const input = {
      questions: revised,
      expectedVersion: 0,
      commandId: "admin-assessment-edit",
    };
    expect(
      await businessCode(assessmentAdminHandlers.save(learner, input)),
    ).toBe("PERMISSION_DENIED");
    const saved = await assessmentAdminHandlers.save(admin, input);
    expect(await assessmentAdminHandlers.save(admin, input)).toEqual(saved);
    const published = await assessmentAdminHandlers.publish(admin, {
      commandId: "admin-assessment-publish",
      expectedVersion: 1,
    });
    const live = await englishLevelHandlers.getAssessment(publicActor, {});
    expect(live.assessmentVersion).toBe(published.assessmentVersion);
    expect(live.questions[0]).toMatchObject({ target: "milk drink" });
    expect(live.questions[0]).not.toHaveProperty("correct");
    const result = await englishLevelHandlers.estimate(publicActor, {
      assessmentVersion,
      answers: estimatedAnswers,
    });
    expect(result).toMatchObject({ cefrLevel: "A2", assessmentVersion });
    expect(
      await businessCode(
        assessmentAdminHandlers.discard(admin, {
          commandId: "stale-admin-assessment",
          expectedVersion: 1,
        }),
      ),
    ).toBe("CONFLICT");
  });

  it("persists self-selection without replacing existing profile data", async () => {
    const input = {
      source: "SELF_SELECTED",
      cefrLevel: "B1",
      expectedProfileVersion: 1,
      commandId: "level-pick",
    };
    const receipt = await englishLevelHandlers.save(learner, input);
    expect(receipt).toMatchObject({
      englishLevel: { source: "SELF_SELECTED", cefrLevel: "B1" },
      profileVersion: 2,
    });
    expect(await englishLevelHandlers.save(learner, input)).toEqual(receipt);
    expect(await profileHandlers.getProfile(learner, {})).toMatchObject({
      user: { englishLevel: receipt.englishLevel, displayName: learner.uid },
      profileVersion: 2,
    });
    expect(
      ((await profileHandlers.getProfile(otherLearner, {})) as Data).user
        .englishLevel,
    ).toBeUndefined();
  });

  it("scores on the server and saves only the derived level for an assessment", async () => {
    const input = { assessmentVersion, answers: estimatedAnswers };
    expect(
      await englishLevelHandlers.estimate(publicActor, input),
    ).toMatchObject({ cefrLevel: "A2" });
    const save = {
      ...input,
      source: "ESTIMATED",
      expectedProfileVersion: 1,
      commandId: "level-test",
    };
    const expected = {
      source: "ESTIMATED",
      cefrLevel: "A2",
      assessmentVersion,
    };
    expect(await englishLevelHandlers.save(learner, save)).toMatchObject({
      englishLevel: expected,
    });
    expect(
      ((await profileHandlers.getProfile(learner, {})) as Data).user
        .englishLevel,
    ).toEqual(expected);
    expect(
      await businessCode(
        englishLevelHandlers.save(learner, { ...save, cefrLevel: "B1" }),
      ),
    ).toBe("VALIDATION_FAILED");
  });

  it("rejects guest writes, stale profile versions and reused command IDs", async () => {
    const input = {
      source: "SELF_SELECTED",
      cefrLevel: "A2",
      expectedProfileVersion: 1,
      commandId: "level-conflict",
    };
    expect(
      await businessCode(englishLevelHandlers.save(publicActor, input)),
    ).toBe("UNAUTHENTICATED");
    await englishLevelHandlers.save(learner, input);
    expect(
      await businessCode(
        englishLevelHandlers.save(learner, {
          ...input,
          commandId: "stale-level",
        }),
      ),
    ).toBe("CONFLICT");
    expect(
      await businessCode(
        englishLevelHandlers.save(learner, { ...input, cefrLevel: "A1" }),
      ),
    ).toBe("COMMAND_REUSED");
  });

  it.skipIf(
    !process.env.LVL_TEST_FUNCTIONS_ORIGIN || !process.env.LVL_TEST_AUTH_ORIGIN,
  )(
    "serves the assessment and saves a verified account's result over Firebase callable HTTP",
    async () => {
      const origin = process.env.LVL_TEST_FUNCTIONS_ORIGIN;
      const call = async (name: string, data: Data, token?: string) => {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (token) headers.Authorization = `Bearer ${token}`;
        const response = await fetch(
          `${origin}/demo-fallen/asia-southeast1/${name}`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({ data }),
          },
        );
        expect(response.status).toBe(200);
        return ((await response.json()) as Data).result;
      };
      const assessment = await call("getEnglishLevelAssessment", {});
      expect(assessment.questions).toHaveLength(12);
      expect(assessment.questions[0]).not.toHaveProperty("correct");
      expect(
        await call("estimateEnglishLevel", {
          assessmentVersion: assessment.assessmentVersion,
          answers: estimatedAnswers,
        }),
      ).toMatchObject({ cefrLevel: "A2" });

      const auth = await fetch(
        `${process.env.LVL_TEST_AUTH_ORIGIN}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-key`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ returnSecureToken: true }),
        },
      );
      expect(auth.ok).toBe(true);
      const { idToken } = (await auth.json()) as { idToken: string };
      const initial = await call("ensureProfile", {}, idToken);
      const saved = await call(
        "saveEnglishLevel",
        {
          source: "ESTIMATED",
          assessmentVersion: assessment.assessmentVersion,
          answers: estimatedAnswers,
          expectedProfileVersion: initial.profileVersion,
          commandId: "level-http-save",
        },
        idToken,
      );
      expect(saved).toMatchObject({
        englishLevel: { cefrLevel: "A2", source: "ESTIMATED" },
      });
      expect((await call("getProfile", {}, idToken)).user.englishLevel).toEqual(
        saved.englishLevel,
      );
    },
  );
});
