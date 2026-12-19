import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { identifier } from "../../shared/validation.js";

const previewSchema = z.object({
  releaseId: z.literal("kala-topic-emulator-v2"),
  topics: z.array(z.object({ id: identifier, title: z.string() })),
  candidates: z.array(
    z.object({
      wordId: identifier,
      meaningId: identifier,
      cefr: z.enum(["A1", "A2", "B1"]),
      topicIds: z.array(identifier),
      scores: z.record(identifier, z.number()),
    }),
  ),
});

function readPreview() {
  if (
    process.env.FUNCTIONS_EMULATOR !== "true" ||
    process.env.GCLOUD_PROJECT !== "demo-fallen"
  )
    return undefined;
  try {
    const file = resolve(
      __dirname,
      "../../../../.local/topic-kala-preview.json",
    );
    return previewSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

// This file exists only in the local workspace. Hosted functions always use the bundled catalog.
export const previewTopicCatalog = readPreview();
