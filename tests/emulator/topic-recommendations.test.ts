import { beforeEach, describe, expect, it } from "vitest";
import { topicRecommendationHandlers } from "../../functions/src/routes/topic-recommendations.js";
import catalog from "../../functions/src/services/learning/topic-catalog.json" with { type: "json" };
import { db, type Data } from "../../functions/src/shared/core.js";
import seed from "../../tools/personalization/seed.json" with { type: "json" };
import { businessCode, publicActor, resetData } from "./fixtures.js";

const releaseId = catalog.releaseId;
const recommend = async (input: unknown) =>
  (await topicRecommendationHandlers.recommend(publicActor, input)) as Data;

beforeEach(async () => {
  await resetData();
  const words = new Map<string, typeof seed.senses>();
  for (const sense of seed.senses) {
    const wordId = `topic-${sense.wordId}`;
    const meanings = words.get(wordId) ?? [];
    meanings.push(sense);
    words.set(wordId, meanings);
  }
  const batch = db.batch();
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
      expect(result.result.items).toHaveLength(8);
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
