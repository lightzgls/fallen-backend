import { beforeEach, describe, expect, it } from "vitest";
import { topicRecommendationHandlers } from "../../functions/src/routes/topic-recommendations.js";
import { collectTopicWords } from "../../functions/src/infrastructure/learning/topic-collection.js";
import catalog from "../../functions/src/services/learning/topic-catalog.json" with { type: "json" };
import { db, type Data } from "../../functions/src/shared/core.js";
import seed from "../../tools/personalization/seed.json" with { type: "json" };
import additions from "../../tools/personalization/adaptation-additions.json" with { type: "json" };
import { publishDictionaryManifest } from "../../tools/dictionary/publish.js";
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
async function callTopicEndpoint(name: string, data: Data) {
  const response = await fetch(
    `${process.env.SES_TEST_FUNCTIONS_ORIGIN}/demo-fallen/asia-southeast1/${name}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    },
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Data;
}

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
      const list = await callTopicEndpoint("getLearningTopics", {});
      expect(list.result.items).toHaveLength(4);
      const result = await callTopicEndpoint(
        "getLearningTopicRecommendations",
        {
          topicId: "food",
          cefrLevel: "A1",
        },
      );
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

  it("uses newly published topics across recommendations, packs, collections and study", async () => {
    const garden = {
      id: "garden-regression",
      title: "Làm vườn",
      description: "Cây cối và không gian ngoài trời.",
      image: "garden-cover",
    };
    const space = { id: "space-regression", title: "Vũ trụ" };
    const words = [
      "watering can",
      "seedling tray",
      "compost aeration",
      "orbital debris",
    ].map((spelling, index) => ({
      wordId: `published-word-${index}`,
      version: 1,
      spelling,
      otherSpellings: [],
      meanings: [
        {
          id: `published-meaning-${index}`,
          text: spelling,
          partOfSpeech: "noun",
        },
      ],
      active: true,
      dictionaryRefs: [
        {
          sourceId: "topic-test-source",
          sourceEntryId: String(index),
          sourceVersion: "1",
        },
      ],
    }));
    const candidates = words.map(({ wordId, meanings }, index) => ({
      wordId,
      meaningId: meanings[0].id,
      cefr: ["A1", "A2", "B1", "B1"][index],
      topicIds: [index < 3 ? garden.id : space.id],
    }));
    const dictionary = {
      sources: [
        {
          sourceId: "topic-test-source",
          name: "Test fixture",
          version: "1",
          license: "Original test data",
          redistributionAllowed: true,
        },
      ],
      words,
      connections: [],
    };
    const published = "topic-test-with-catalog";
    await expect(
      publishDictionaryManifest(
        {
          ...dictionary,
          releaseId: "topic-test-invalid",
          learningCatalog: {
            topics: [garden],
            candidates: [candidates[3]],
          },
        },
        0,
        "invalid-topic-publication",
      ),
    ).rejects.toMatchObject({
      details: { code: "VALIDATION_FAILED" },
    });
    await publishDictionaryManifest(
      {
        ...dictionary,
        releaseId: published,
        learningCatalog: { topics: [garden, space], candidates },
      },
      0,
      "publish-new-topics",
    );
    expect(
      await topicRecommendationHandlers.list(learner, {
        interestTopicIds: [space.id, "obsolete-topic"],
        useLearningProgress: true,
      }),
    ).toEqual({ items: [space, garden] });

    const getPack = (topicId: string, includeHarder: boolean) =>
      topicRecommendationHandlers.offlinePack(publicActor, {
        topicId,
        includeHarder,
      }) as Promise<Data>;
    expect(
      (await getPack(garden.id, false)).items.map((item: Data) => item.cefr),
    ).toEqual(["A1"]);
    expect(
      (await getPack(garden.id, true)).items.map((item: Data) => item.cefr),
    ).toEqual(["A1", "A2", "B1"]);
    expect(
      (await getPack(space.id, true)).items.map((item: Data) => item.meaningId),
    ).toEqual([candidates[3].meaningId]);

    if (process.env.SES_TEST_FUNCTIONS_ORIGIN) {
      expect((await callTopicEndpoint("getLearningTopics", {})).result).toEqual(
        { items: [garden, space] },
      );
      expect(
        (
          await callTopicEndpoint("getOfflineTopicPack", {
            topicId: space.id,
            includeHarder: true,
          })
        ).result,
      ).toMatchObject({
        releaseId: published,
        items: [{ meaningId: candidates[3].meaningId, cefr: "B1" }],
      });
    }

    const result = await recommend(
      {
        topicId: garden.id,
        cefrLevel: "A2",
        interestTopicIds: [space.id],
        collectSuggestions: true,
      },
      learner,
    );
    expect(result.releaseId).toBe(published);
    expect(result.items.map((item: Data) => item.meaningId)).toEqual([
      candidates[1].meaningId,
      candidates[0].meaningId,
    ]);

    const sync = (meaningId: string) =>
      topicRecommendationHandlers.syncOffline(learner, {
        topicId: garden.id,
        releaseId: published,
        meaningIds: [meaningId],
      });
    await expect(sync(candidates[3].meaningId)).rejects.toMatchObject({
      details: { code: "VALIDATION_FAILED" },
    });

    // Dictionary-only publication retires the release but keeps its topic catalog.
    await publishDictionaryManifest(
      {
        ...dictionary,
        releaseId: "topic-test-dictionary-only",
      },
      1,
      "publish-without-topic-edits",
    );
    expect(await topicRecommendationHandlers.list(learner, {})).toEqual({
      items: [garden, space],
    });
    expect((await getPack(garden.id, true)).releaseId).toBe(published);

    await sync(candidates[2].meaningId);
    expect(
      await topicRecommendationHandlers.record(learner, {
        commandId: "learn-new-topic",
        releaseId: published,
        topicId: garden.id,
        attempts: [
          {
            meaningId: candidates[2].meaningId,
            occurredAt: daysAgo(1),
            outcome: "LEARNED",
          },
        ],
      }),
    ).toEqual({ learned: 1, reviews: 0, affectedTopicIds: [garden.id] });
    const collection = (await topicRecommendationHandlers.collection(learner, {
      topicId: garden.id,
    })) as Data;
    expect(collection.items.map((item: Data) => item.meaningId)).toEqual([
      candidates[1].meaningId,
      candidates[0].meaningId,
      candidates[2].meaningId,
    ]);
    expect(
      await topicRecommendationHandlers.collection(otherLearner, {
        topicId: garden.id,
      }),
    ).toMatchObject({ items: [] });
  });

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

  it("keeps collected meanings in order across refreshes, study and overlapping requests", async () => {
    const food = {
      topicId: "food",
      cefrLevel: "A1",
      useLearningProgress: true,
      collectSuggestions: true,
    };
    const collection = (actor = learner, topicId = "food") =>
      topicRecommendationHandlers.collection(actor, {
        topicId,
      }) as Promise<Data>;
    expect((await collection()).items).toEqual([]);
    const first = await recommend(
      { ...food, previouslyShownMeaningIds: ["coffee-drink"] },
      learner,
    );
    const saved = await collection();
    const firstIds = saved.items.map((item: Data) => item.meaningId);
    expect(firstIds[0]).toBe("coffee-drink");
    expect(firstIds).toContain(first.items[0].meaningId);
    expect(await collection()).toEqual(saved);

    await topicRecommendationHandlers.record(learner, {
      commandId: "collected-coffee",
      releaseId,
      topicId: "food",
      attempts: [
        {
          meaningId: "coffee-drink",
          outcome: "LEARNED",
          occurredAt: daysAgo(1),
        },
      ],
    });
    const request = { ...food, excludeMeaningIds: firstIds };
    const results = await Promise.all([
      recommend(request, learner),
      recommend(request, learner),
    ]);
    expect(results[0].items.length).toBeGreaterThan(0);
    const second = await collection();
    const ids = second.items.map((item: Data) => item.meaningId);
    expect(ids.slice(0, firstIds.length)).toEqual(firstIds);
    expect(ids).toEqual([
      ...firstIds,
      ...results[0].items.map((item: Data) => item.meaningId),
    ]);
    expect(second.total).toBe(ids.length);
    expect(second.learnedMeaningIds).toEqual(["coffee-drink"]);
    expect((await collection(otherLearner)).items).toEqual([]);
    expect((await collection(learner, "travel")).items).toEqual([]);
  });

  it("loads later pages in insertion order while new meanings are added", async () => {
    const words = Array.from({ length: 34 }, (_, index) => ({
      meaningId: "meaning-" + index,
    }));
    await collectTopicWords(learner, "food", releaseId, words);
    const first = (await topicRecommendationHandlers.collection(learner, {
      topicId: "food",
    })) as Data;
    expect(first.items.map((item: Data) => item.meaningId)).toEqual(
      words.slice(0, 30).map((word) => word.meaningId),
    );
    expect(first.nextPosition).toBe(30);

    await collectTopicWords(learner, "food", releaseId, [
      words[31],
      { meaningId: "new-meaning" },
    ]);
    const next = (await topicRecommendationHandlers.collection(learner, {
      topicId: "food",
      after: first.nextPosition,
    })) as Data;
    expect(next.items.map((item: Data) => item.meaningId)).toEqual([
      ...words.slice(30).map((word) => word.meaningId),
      "new-meaning",
    ]);
    expect(next.total).toBe(35);
    expect(next.nextPosition).toBeNull();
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
