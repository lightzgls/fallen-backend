import { expect, it } from "vitest";
import {
  consumeDiscovery,
  refillDiscovery,
  remainingDiscovery,
} from "../../functions/src/domain/survival-v4-discovery.js";
import type { SurvivalV4Question } from "../../functions/src/domain/survival-v4-questions.js";
import {
  nextSurvivalV4Question,
  survivalV4VocabularyBands,
  survivalV4SenseKey,
  type SurvivalV4VocabularyBand,
} from "../../functions/src/domain/survival-v4-questions.js";

const word = (index: number, wordVersion = 1) => ({
  wordId: `word-${index}`,
  senseId: `sense-${index}`,
  wordVersion,
  primary: false,
});
const question = (index: number): SurvivalV4Question => ({
  ...word(index),
  id: "question",
  kind: "SYNONYM",
  prompt: "brave",
  options: ["bold", "book", "apple", "train"],
  letters: [],
  solution: "bold",
  meaning: "can đảm",
  correctChoice: 0,
});

it("keeps unplayed words pinned while refilling and caps a packet at thirty distinct words", () => {
  const first = refillDiscovery(undefined, "release-one", [word(1), word(2)]);
  const next = refillDiscovery(first, "release-two", [
    word(1, 2),
    ...Array.from({ length: 40 }, (_, i) => word(i + 3)),
  ]);
  expect(next.items).toHaveLength(30);
  expect(next.items[0]).toEqual(word(1));
  expect(new Set(next.items.map((item) => item.wordId)).size).toBe(30);
});

it("consumes the tested words only, keeps distractors available and does not consume twice", () => {
  const packet = refillDiscovery(undefined, "release", [
    word(1),
    word(2),
    word(3),
  ]);
  const attack = {
    ...question(1),
    vocabulary: [
      { ...word(1), primary: true },
      { ...word(2), primary: true },
      word(3),
    ],
  };
  const next = consumeDiscovery(packet, attack);
  expect(remainingDiscovery(next)).toEqual([word(3)]);
  expect(consumeDiscovery(next, attack)).toEqual(next);
  expect(refillDiscovery(next, "release", [word(4)]).items).toEqual([
    word(3),
    word(4),
  ]);
});

it("leaves discovery unchanged when a history review is selected", () => {
  const packet = refillDiscovery(undefined, "release", [word(1)]);
  expect(consumeDiscovery(packet, question(7))).toEqual(packet);
  expect(remainingDiscovery()).toEqual([]);
});

it("mixes discovery and reinforcement even while old mistakes are due in Endless", () => {
  const words = ["book", "apple", "river", "music", "brave", "train"].map(
    (wordId, index) => ({
      wordId,
      wordVersion: 1,
      word: {
        spelling: wordId,
        meanings: [
          {
            id: "sense",
            text: `Nghĩa ${index}`,
            example: `This is ${wordId}.`,
          },
        ],
      },
    }),
  );
  const bands = new Map(
    words.map((word, index) => [
      survivalV4SenseKey({ wordId: word.wordId, senseId: "sense" }),
      (["REVIEW", "NEW", "REINFORCE"] as SurvivalV4VocabularyBand[])[index % 3],
    ]),
  );
  const misses = [
    {
      wordId: "book",
      senseId: "sense",
      kind: "MEANING" as const,
      eligibleAfter: 0,
    },
  ];
  const counts = new Set<string>();
  for (let index = 0; index < 50; index++) {
    const seed = `mix-${index}`;
    const result = nextSurvivalV4Question(
      { words, bands },
      seed,
      5,
      0,
      [],
      misses,
      true,
    );
    const expected = survivalV4VocabularyBands(seed, 5)[0];
    expect(bands.get(survivalV4SenseKey(result))).toBe(expected);
    counts.add(expected);
  }
  expect(counts.size).toBe(3);
});

it("prioritizes the packet over unrated lookups without repeating recent words", () => {
  const words = ["book", "apple", "river", "music", "brave", "train"].map(
    (wordId, index) => ({
      wordId,
      wordVersion: 1,
      word: {
        spelling: wordId,
        meanings: [{ id: "sense", text: `Nghĩa ${index}` }],
      },
    }),
  );
  const discoveryKeys = new Set([
    survivalV4SenseKey({ wordId: "train", senseId: "sense" }),
  ]);
  const pick = (recent: string[]) =>
    nextSurvivalV4Question(
      { words, discoveryKeys },
      "long-history",
      0,
      0,
      recent,
      [],
      true,
    );
  expect(pick([]).wordId).toBe("train");
  expect(pick(["train"]).wordId).not.toBe("train");
});
