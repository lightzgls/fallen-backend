import { describe, expect, it } from "vitest";
import {
  applyTopicAttempt,
  selectTopicDifficulty,
  type CefrLevel,
  type ReviewEvidence,
} from "../../functions/src/domain/topic-adaptation.js";

function sample(
  cefr: CefrLevel,
  remembered: boolean,
  days: string[],
): ReviewEvidence[] {
  return days.map((day, index) => ({
    meaningId: `${cefr}-${index}`,
    cefr,
    day,
    remembered,
  }));
}

describe("topic difficulty", () => {
  const day1 = "2026-11-27";
  const day2 = "2026-11-28";
  const masteredA1 = sample("A1", true, [day1, day2, day2]);

  it("requires remembered meanings and more than one day before trying harder words", () => {
    expect(
      selectTopicDifficulty("A1", sample("A1", true, [day1, day1, day1])),
    ).toMatchObject({ challengeCount: 0 });
    expect(selectTopicDifficulty("A1", masteredA1)).toMatchObject({
      cefrLevel: "A1",
      challengeLevel: "A2",
      challengeCount: 2,
    });
  });

  it("reduces challenge words when recall is poor and promotes after multiple successful probes", () => {
    const missedA2 = sample("A2", false, [day1, day2, day2]);
    expect(
      selectTopicDifficulty("A1", [...masteredA1, ...missedA2]),
    ).toMatchObject({ cefrLevel: "A1", challengeCount: 1 });
    const masteredA2 = sample("A2", true, [day1, day2, day2]);
    expect(
      selectTopicDifficulty("A1", [...masteredA1, ...masteredA2]),
    ).toMatchObject({ cefrLevel: "A2", challengeLevel: "B1" });
    const masteredB1 = sample("B1", true, [day1, day2, day2]);
    expect(selectTopicDifficulty("B1", masteredB1)).toMatchObject({
      cefrLevel: "B1",
      challengeCount: 0,
    });
  });

  it("ignores recall less than 24 hours after learning and repetitions on the same day", () => {
    const progress = { learnedAt: "2026-11-26T15:00:00.000Z" };
    const early = {
      kind: "REVIEWED" as const,
      progress,
      occurredAt: new Date("2026-11-27T14:59:59Z"),
      day: day1,
    };
    expect(applyTopicAttempt(early)).toBeUndefined();
    const accepted = applyTopicAttempt({
      ...early,
      occurredAt: new Date("2026-11-27T15:00:00Z"),
    });
    expect(accepted?.lastReviewDay).toBe(day1);
    expect(
      applyTopicAttempt({
        ...early,
        progress: accepted,
        occurredAt: new Date("2026-11-27T15:30:00Z"),
      }),
    ).toBeUndefined();
  });
});
