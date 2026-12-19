import { beforeEach, describe, expect, it } from "vitest";
import { syncLearnerDataRequest } from "../../functions/src/routes/learning.js";
import {
  businessCode,
  learner,
  otherLearner,
  resetData,
  seedData,
} from "./fixtures.js";

const sync = async (cursor: number, changes: object[] = [], actor = learner) =>
  (await syncLearnerDataRequest(actor, {
    owner: actor.uid,
    cursor,
    changes,
  })) as { saved: boolean; cursor: number; items: { key: string }[] };
const row = (key: string, value = "1") => ({
  collection: "saved",
  key,
  value,
  changedAt: 1_800_000_000_000,
});

beforeEach(async () => {
  await resetData();
  await seedData();
});

describe("learner data shared between devices", () => {
  it("hands missing rows to a device before it may write", async () => {
    expect(await sync(0, [row("book"), row("từ/khoá")])).toEqual({
      saved: true,
      cursor: 2,
      items: [],
    });
    const behind = await sync(0, [row("ticket")]);
    expect(behind).toEqual({
      saved: false,
      cursor: 2,
      items: [row("book"), row("từ/khoá")],
    });
    expect(await sync(2, [row("ticket")])).toMatchObject({
      saved: true,
      cursor: 3,
    });
    expect((await sync(2)).items).toEqual([row("ticket")]);
  });

  it("keeps the latest value of a row once", async () => {
    await sync(0, [row("book")]);
    await sync(1, [row("book", "2")]);
    expect(await sync(0)).toMatchObject({ items: [row("book", "2")] });
    expect(await sync(1)).toMatchObject({ items: [row("book", "2")] });
    expect(await sync(2)).toMatchObject({ saved: true, cursor: 2, items: [] });
  });

  it("pages through a long backlog", async () => {
    const keys = Array.from({ length: 230 }, (_, index) => `word-${index}`);
    for (let start = 0; start < keys.length; start += 100)
      await sync(start, keys.slice(start, start + 100).map((key) => row(key)));
    const read: string[] = [];
    let cursor = 0;
    for (let page = 0; page < 3; page++) {
      const result = await sync(cursor);
      read.push(...result.items.map((item) => item.key));
      cursor = result.cursor;
    }
    expect(read).toEqual(keys);
    expect(cursor).toBe(230);
  });

  it("starts over after the account's data was removed", async () => {
    expect(await sync(7, [row("book")])).toEqual({
      saved: false,
      cursor: 0,
      items: [],
    });
  });

  it("belongs to the signed-in learner only", async () => {
    await sync(0, [row("book")]);
    expect((await sync(0, [], otherLearner)).items).toEqual([]);
    expect(
      await businessCode(
        syncLearnerDataRequest(otherLearner, {
          owner: learner.uid,
          cursor: 0,
          changes: [],
        }),
      ),
    ).toBe("PERMISSION_DENIED");
  });
});
