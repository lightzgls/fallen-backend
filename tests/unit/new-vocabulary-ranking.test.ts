import { expect, it } from "vitest";
import { rankNewVocabulary } from "../../functions/src/domain/new-vocabulary-ranking.js";
import type {
  CefrLevel,
  ReviewEvidence,
} from "../../functions/src/domain/topic-adaptation.js";

const today = "2026-12-17";
const candidate = (
  spelling: string,
  cefr: CefrLevel = "A2",
  meaningId = spelling,
) => ({ spelling, cefr, meaningId });
const ids = (cards: { meaningId: string }[]) =>
  cards.map(({ meaningId }) => meaningId);

it("ranks exact recent lookups within the level and preserves relevance for ambiguous headwords", () => {
  const candidates = [
    candidate("ticket"),
    candidate("train"),
    candidate("fare", "A2", "fare-noun"),
    candidate("FARE", "A2", "fare-verb"),
    candidate("passport", "B1"),
  ];
  expect(
    ids(
      rankNewVocabulary(
        candidates,
        new Set(),
        ["fare", "passport", " ＴＲＡＩＮ "],
        "A2",
        [],
        today,
        10,
      ),
    ),
  ).toEqual(["train", "ticket", "fare-noun"]);
});

it("prefers new collection entries and still fills from previously collected meanings", () => {
  const candidates = ["ticket", "train", "suitcase"].map((word) =>
    candidate(word),
  );
  expect(
    ids(
      rankNewVocabulary(
        candidates,
        new Set(["ticket", "train"]),
        [],
        "A2",
        [],
        today,
        3,
      ),
    ),
  ).toEqual(["suitcase", "ticket", "train"]);
});

it("prefers easier senses and pauses challenge slots only after repeated recent misses across days", () => {
  const candidates = [
    candidate("ticket"),
    candidate("train", "A1"),
    candidate("passport", "B1"),
  ];
  const successful: ReviewEvidence[] = ["hotel", "station", "airport"].map(
    (meaningId, index) => ({
      meaningId,
      cefr: "A2",
      day: index ? "2026-12-05" : "2026-12-04",
      remembered: true,
    }),
  );
  const misses: ReviewEvidence[] = ["fare", "journey", "luggage"].map(
    (meaningId, index) => ({
      meaningId,
      cefr: "A2",
      day: index ? "2026-12-16" : today,
      remembered: false,
    }),
  );
  const rank = (reviews: ReviewEvidence[]) =>
    ids(
      rankNewVocabulary(
        candidates,
        new Set(),
        ["ticket"],
        "A2",
        reviews,
        today,
        3,
      ),
    );
  expect(rank(successful)).toEqual(["ticket", "train", "passport"]);
  expect(rank([...successful, misses[0]])).toEqual(["ticket", "train"]);
  expect(rank([...successful, ...misses])).toEqual(["train", "ticket"]);
  expect(
    rank([
      ...successful,
      ...misses.map((review) => ({ ...review, day: today })),
    ]),
  ).toEqual(["ticket", "train"]);
});

it("avoids harder duplicates across levels and respects the batch capacity", () => {
  const evidence: ReviewEvidence[] = ["taxi", "bus", "tram"].map(
    (meaningId, index) => ({
      meaningId,
      cefr: "A2",
      day: index ? "2026-12-16" : today,
      remembered: true,
    }),
  );
  const candidates = [
    candidate("train"),
    candidate("train", "B1", "train-verb"),
    candidate("passport", "B1"),
  ];
  expect(
    ids(rankNewVocabulary(candidates, new Set(), [], "A2", evidence, today, 2)),
  ).toEqual(["train", "passport"]);
});
