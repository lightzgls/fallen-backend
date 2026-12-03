import { beforeEach, describe, expect, it } from "vitest";
import { topicRecommendationHandlers } from "../../functions/src/routes/topic-recommendations.js";
import catalog from "../../functions/src/services/learning/topic-catalog.json" with { type: "json" };
import { db, type Data } from "../../functions/src/shared/core.js";
import seed from "../../tools/personalization/seed.json" with { type: "json" };
import additions from "../../tools/personalization/adaptation-additions.json" with { type: "json" };
import {
  businessCode,
  learner,
  otherLearner,
  publicActor,
  resetData,
} from "./fixtures.js";

const releaseId = catalog.releaseId;
const recommend = async (input: unknown, actor = publicActor) =>
  (await topicRecommendationHandlers.recommend(actor, input)) as Data;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

beforeEach(async () => {
  await resetData();
  const words = new Map<string, typeof seed.senses>();
  for (const sense of [...seed.senses, ...additions]) {
    const wordId = `topic-${sense.wordId}`;
    const meanings = words.get(wordId) ?? [];
    meanings.push(sense);
    words.set(wordId, meanings);
  }
  const batch = db.batch();
  for (const actor of [learner, otherLearner]) {
    batch.set(db.doc(`accountStates/${actor.uid}`), {
      uid: actor.uid,
      status: "ACTIVE",
      version: 1,
    });
  }
  batch.set(db.doc(`dictionaryReleases/${releaseId}`), { state: "PUBLISHED" });
  for (const [wordId, senses] of words) {
    batch.set(db.doc(`dictionaryReleases/${releaseId}/entries/${wordId}`), {
      active: true,
      wordVersion: 3,
    });
    batch.set(db.doc(`words/${wordId}/versions/3`), {
      wordId,
      version: 3,
      spelling: senses[0].spelling,
      meanings: senses.map((sense) => ({
        id: sense.meaningId,
        partOfSpeech: sense.partOfSpeech,
        text: sense.text,
        example: sense.example,
        exampleTranslation: sense.exampleTranslation,
      })),
    });
  }
  await batch.commit();
});

describe("topic recommendations", () => {
  it.skipIf(!process.env.SES_TEST_FUNCTIONS_ORIGIN)(
    "serves public Firebase callable payloads over HTTP",
    async () => {
      const base = process.env.SES_TEST_FUNCTIONS_ORIGIN;
      const call = async (name: string, data: Data) => {
        const response = await fetch(
          `${base}/demo-fallen/asia-southeast1/${name}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ data }),
          },
        );
        expect(response.status).toBe(200);
        return (await response.json()) as Data;
      };
      const list = await call("getLearningTopics", {});
      expect(list.result.items).toHaveLength(4);
      const result = await call("getLearningTopicRecommendations", {
        topicId: "food",
        cefrLevel: "A1",
      });
      expect(result.result).toMatchObject({
        releaseId,
        topicId: "food",
        cefrLevel: "A1",
      });
      expect(result.result.items).toHaveLength(10);
      expect(result.result.items[0]).toMatchObject({
        wordVersion: 3,
        meaning: { id: expect.any(String), text: expect.any(String) },
      });
    },
  );

  it("lists every preset topic and returns different difficulty for the same topic", async () => {
    const list = await topicRecommendationHandlers.list(publicActor, {});
    expect(list).toEqual({ items: catalog.topics });
    const beginner = await recommend({ topicId: "travel" });
    const intermediate = await recommend({
      topicId: "travel",
      cefrLevel: "B1",
    });
    expect(beginner).toMatchObject({
      releaseId,
      topicId: "travel",
      cefrLevel: "A1",
    });
    expect(beginner.items.map((item: Data) => item.cefr)).toEqual(
      Array(7).fill("A1"),
    );
    expect(intermediate.items).toHaveLength(10);
    expect(intermediate.items[0]).toMatchObject({ cefr: "B1", wordVersion: 3 });
  });

  it("continues a guest lesson with unseen meanings at the same level", async () => {
    const input = {
      topicId: "food",
      cefrLevel: "A1",
      interestTopicIds: ["food"],
    };
    const first = await recommend(input);
    const seen = first.items.map((item: Data) => item.meaningId);
    const next = await recommend({ ...input, excludeMeaningIds: seen });
    expect(next.items.length).toBeGreaterThan(0);
    expect(
      next.items.every(
        (item: Data) => item.cefr === "A1" && !seen.includes(item.meaningId),
      ),
    ).toBe(true);
  });

  it("replenishes both topics after coffee and leaves another account unchanged", async () => {
    const affectedTopicIds = ["daily", "food"];
    const getLists = (actor = learner) =>
      Promise.all(
        affectedTopicIds.map((topicId) =>
          recommend({ topicId, useLearningProgress: true }, actor),
        ),
      );
    const before = await getLists();
    const input = {
      commandId: "learn-coffee",
      releaseId,
      topicId: "food",
      attempts: [
        {
          meaningId: "coffee-drink",
          outcome: "LEARNED",
          occurredAt: daysAgo(1),
        },
      ],
    };
    expect(
      await businessCode(
        topicRecommendationHandlers.record(publicActor, input),
      ),
    ).toBe("UNAUTHENTICATED");
    expect(
      await businessCode(
        topicRecommendationHandlers.record(learner, {
          ...input,
          topicId: "travel",
        }),
      ),
    ).toBe("VALIDATION_FAILED");
    const receipt = await topicRecommendationHandlers.record(learner, input);
    expect(receipt).toEqual({ learned: 1, reviews: 0, affectedTopicIds });
    expect(await topicRecommendationHandlers.record(learner, input)).toEqual(
      receipt,
    );
    expect(
      await topicRecommendationHandlers.record(learner, {
        ...input,
        commandId: "learn-coffee-again",
      }),
    ).toEqual({ learned: 0, reviews: 0, affectedTopicIds: [] });
    const after = await getLists();
    for (const [index, output] of after.entries()) {
      const originalIds = new Set(
        before[index].items.map((item: Data) => item.meaningId),
      );
      expect(output.items).toHaveLength(10);
      expect(
        output.items.some((item: Data) => !originalIds.has(item.meaningId)),
      ).toBe(true);
      expect(
        output.items.some((item: Data) => item.meaningId === "coffee-drink"),
      ).toBe(false);
    }
    expect(await getLists(otherLearner)).toEqual(before);
  });

  it("probes the next difficulty only after delayed evidence and promotes on retained harder words", async () => {
    const topicId = "travel";
    const base = ["ticket-travel", "hotel-accommodation", "map-navigation"];
    const advanced = ["passport-document", "luggage-travel", "tent-shelter"];
    const learn = (ids: string[], days: number) =>
      ids.map((meaningId) => ({
        meaningId,
        outcome: "LEARNED",
        occurredAt: daysAgo(days),
      }));
    const recall = (ids: string[], days: number) =>
      ids.map((meaningId) => ({
        meaningId,
        outcome: "REMEMBERED",
        occurredAt: daysAgo(days),
      }));
    const record = (commandId: string, attempts: Data[]) =>
      topicRecommendationHandlers.record(learner, {
        releaseId,
        topicId,
        commandId,
        attempts,
      });
    const suggestions = () =>
      recommend(
        { topicId, cefrLevel: "A1", useLearningProgress: true },
        learner,
      );

    await record("learn-travel", learn(base, 7));
    expect(await record("review-too-early", recall(base, 7))).toMatchObject({
      reviews: 0,
    });
    await record("first-review-day", recall(base, 6));
    expect(await record("duplicate-review-day", recall(base, 6))).toMatchObject(
      { reviews: 0 },
    );
    expect(
      (await suggestions()).items.some((item: Data) => item.isChallenge),
    ).toBe(false);
    await record("second-review-day", recall(base.slice(0, 1), 5));
    const trial = await suggestions();
    expect(trial.effectiveCefrLevel).toBe("A1");
    expect(
      trial.items
        .filter((item: Data) => item.isChallenge)
        .map((item: Data) => item.cefr),
    ).toEqual(["A2", "A2"]);

    await record("study-harder", [
      ...learn(advanced, 4),
      ...recall(advanced, 3),
      ...recall(advanced.slice(0, 1), 2),
    ]);
    const promoted = await suggestions();
    expect(promoted).toMatchObject({
      cefrLevel: "A1",
      effectiveCefrLevel: "A2",
    });
    const list = await topicRecommendationHandlers.list(learner, {
      useLearningProgress: true,
      interestTopicIds: ["food"],
    });
    expect(list.items.map((item) => item.id).slice(0, 2)).toEqual([
      "food",
      "travel",
    ]);
    expect(list.items).toHaveLength(4);
  });

  it("changes ranking with interests and deduplicates selected interest IDs", async () => {
    const params = { topicId: "travel", cefrLevel: "A2" };
    const food = await recommend({ ...params, interestTopicIds: ["food"] });
    const outdoors = await recommend({
      ...params,
      interestTopicIds: ["camping"],
    });
    expect(food.items.map((item: Data) => item.meaningId)).not.toEqual(
      outdoors.items.map((item: Data) => item.meaningId),
    );
    expect(
      await recommend({ ...params, interestTopicIds: ["food", "food"] }),
    ).toEqual(food);
  });

  it("pins the distinct board meanings and skips unavailable entries", async () => {
    const travel = await recommend({ topicId: "travel", cefrLevel: "B1" });
    const camping = await recommend({ topicId: "camping", cefrLevel: "A2" });
    expect(
      travel.items.find((item: Data) => item.wordId === "topic-board"),
    ).toMatchObject({
      meaningId: "board-transport",
      meaning: { id: "board-transport", partOfSpeech: "verb" },
    });
    expect(
      camping.items.find((item: Data) => item.wordId === "topic-board"),
    ).toMatchObject({
      meaningId: "board-wood",
      meaning: { id: "board-wood", partOfSpeech: "noun" },
    });
    await db
      .doc(`dictionaryReleases/${releaseId}/entries/topic-board`)
      .update({ active: false });
    const filtered = await recommend({ topicId: "travel", cefrLevel: "B1" });
    expect(filtered.items).toHaveLength(10);
    expect(
      filtered.items.some((item: Data) => item.wordId === "topic-board"),
    ).toBe(false);
  });

  it("rejects unknown topics, invalid levels, caller UIDs and unpublished releases", async () => {
    for (const input of [
      { topicId: "unknown" },
      { topicId: "travel", cefrLevel: "C2" },
      { topicId: "travel", uid: "another-user" },
    ]) {
      expect(await businessCode(recommend(input))).toBe("VALIDATION_FAILED");
    }
    await db.doc(`dictionaryReleases/${releaseId}`).update({ state: "READY" });
    expect(await businessCode(recommend({ topicId: "travel" }))).toBe(
      "RELEASE_UNAVAILABLE",
    );
  });
});
