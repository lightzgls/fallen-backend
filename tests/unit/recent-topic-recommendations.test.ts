import { expect, it } from "vitest";
import { topicRecommendationSchema } from "../../functions/src/contracts/learning/topic-recommendations.js";
import type { TopicCatalog } from "../../functions/src/contracts/learning/topic-catalog.js";
import { emptyTopicProgress } from "../../functions/src/domain/topic-adaptation.js";
import {
  getTopicRecommendations,
  scoreTopicOverlap,
} from "../../functions/src/services/learning/topic-recommendations.js";
import { addDays, dayKey } from "../../functions/src/shared/clock.js";

it("rewards overlap only with supported search groups and the active study topic", () => {
  const candidates = [
    { meaningId: "single", topicIds: ["transport", "culture"] },
    { meaningId: "shared", topicIds: ["transport", "daily"] },
    { meaningId: "active", topicIds: ["transport", "travel"] },
    { meaningId: "both", topicIds: ["transport", "daily", "travel"] },
  ].map((candidate) => ({
    ...candidate,
    wordId: candidate.meaningId,
    cefr: "A1" as const,
    scores: {},
  }));
  const semantic = new Map([
    ["single", 0.83],
    ["shared", 0.81],
    ["active", 0.8],
    ["both", 0.8],
  ]);
  const groups = [
    { topicId: "transport", support: 4 },
    { topicId: "daily", support: 3.5 },
  ];
  const scores = scoreTopicOverlap(
    candidates,
    semantic,
    groups,
    "transport",
    "travel",
  );
  expect(scores.get("single")).toBe(0.83);
  expect(scores.get("shared")).toBeGreaterThan(scores.get("single")!);
  expect(scores.get("active")).toBeGreaterThan(scores.get("shared")!);
  expect(scores.get("both")).toBeGreaterThan(scores.get("active")!);
});

it("uses recent search scores without suggesting learned meanings or overriding recall-based difficulty", async () => {
  const catalog: TopicCatalog = {
    releaseId: "kala-local-test",
    topics: [{ id: "food", title: "Ăn uống" }],
    candidates: [
      { meaningId: "learned", cefr: "A1" },
      { meaningId: "seen", cefr: "A1" },
      { meaningId: "watched", cefr: "A1" },
      { meaningId: "related", cefr: "A1" },
      { meaningId: "challenge", cefr: "A2" },
    ].map(({ meaningId, cefr }) => ({
      wordId: meaningId,
      meaningId,
      cefr: cefr as "A1" | "A2",
      topicIds: ["food"],
      scores: { food: 1 },
    })),
  };
  const input = topicRecommendationSchema.parse({
    topicId: "food",
    recentQueries: ["bread", "breakfast"],
    seenMeaningIds: ["seen"],
  });
  const scores = new Map([
    ["learned", 1],
    ["seen", 0.95],
    ["challenge", 0.9],
    ["related", 0.8],
    ["watched", 0.4],
  ]);
  const loaded = async (_: string, ids: string[]) =>
    new Map(
      ids.map((id) => [
        id,
        {
          spelling: id,
          wordVersion: 1,
          meanings: [{ id, text: id }],
        },
      ]),
    );
  const today = dayKey();
  const progress = emptyTopicProgress();
  const meanings = new Map([["learned", { learnedAt: addDays(today, -5) }]]);
  const topics = new Map([["food", progress]]);
  const recommend = () =>
    getTopicRecommendations(
      input,
      loaded,
      async () => ({ meanings, topics }),
      undefined,
      catalog,
      scores,
    );
  const first = await recommend();
  expect(first.items.map(({ meaningId }) => meaningId)).toEqual([
    "related",
    "watched",
  ]);
  progress.reviews = ["learned", "known-1", "known-2"].map(
    (meaningId, index) => ({
      meaningId,
      cefr: "A1",
      day: addDays(today, index < 2 ? -2 : -1),
      remembered: true,
    }),
  );
  const later = await recommend();
  expect(later.items).toHaveLength(3);
  expect(later.items.at(-1)).toMatchObject({
    meaningId: "challenge",
    isChallenge: true,
  });
});
