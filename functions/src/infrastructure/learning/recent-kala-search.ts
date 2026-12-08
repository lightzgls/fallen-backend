import { z } from "zod";
import { cefrLevelSchema } from "../../contracts/learning/topic-recommendations.js";
import { fail } from "../../shared/errors.js";
import { identifier } from "../../shared/validation.js";

const scores = z.record(z.string(), z.number());
const retrieval = z.object({
  indexSize: z.number().int().positive(),
  support: scores,
  groups: z
    .array(z.object({ topicId: z.string(), support: z.number(), scores }))
    .max(4),
});

async function requestKala<T>(
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
): Promise<T> {
  if (
    process.env.FUNCTIONS_EMULATOR !== "true" ||
    process.env.GCLOUD_PROJECT !== "demo-fallen" ||
    process.env.FALLEN_KALA_RECOMMENDER_PORT !== "8786"
  )
    fail("UNAVAILABLE", "Dịch vụ gợi ý KALA local chưa sẵn sàng.");

  try {
    const response = await fetch(`http://127.0.0.1:8786${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(14000),
    });
    if (response.ok) return schema.parse(await response.json());
  } catch {
    // Android can still use a previously downloaded lesson while the local service restarts.
  }
  return fail("UNAVAILABLE", "Dịch vụ gợi ý KALA local chưa sẵn sàng.");
}

export function retrieveFullKala(input: {
  topicId: string;
  activeTopicId?: string;
  recentQueries: string[];
  grouped: boolean;
  excludeMeaningIds: string[];
}) {
  return requestKala("/recommend", retrieval, {
    topicId: input.topicId,
    activeTopicId: input.activeTopicId,
    queries: input.recentQueries,
    grouped: input.grouped,
    excludeMeaningIds: [...new Set(input.excludeMeaningIds)],
  });
}

export async function readKalaLabels(meaningIds: string[]) {
  if (!meaningIds.length) return [];
  return requestKala(
    "/meanings",
    z.array(
      z.object({
        meaningId: identifier,
        spelling: z.string(),
        cefr: cefrLevelSchema,
        topicIds: z.array(identifier).min(1),
      }),
    ),
    { meaningIds },
  );
}
