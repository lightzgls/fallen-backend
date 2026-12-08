import { z } from "zod";

const scoreSchema = z.record(z.string(), z.number());
const groupsSchema = z.array(
  z.object({
    topicId: z.string(),
    support: z.number().positive().default(1),
    scores: scoreSchema,
  }),
);
export type RecentTopicGroup = z.output<typeof groupsSchema>[number];

export function localRecentSearchEnabled() {
  return (
    process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.GCLOUD_PROJECT === "demo-fallen" &&
    process.env.FALLEN_KALA_RECOMMENDER_PORT === "8786"
  );
}

async function requestScores<T>(
  schema: z.ZodType<T>,
  releaseId: string,
  recentQueries: string[],
  candidates: string[],
  topics?: Record<string, string[]>,
): Promise<T | undefined> {
  if (
    !localRecentSearchEnabled() ||
    !releaseId.startsWith("kala-local-") ||
    !recentQueries.length ||
    !candidates.length ||
    candidates.length > 600
  )
    return;
  const queries = recentQueries
    .map((query) => query.normalize("NFKC").trim().toLowerCase())
    .filter((query) => query.length >= 2 && query.length <= 100);
  if (!queries.length) return;

  try {
    const response = await fetch(
      topics ? "http://127.0.0.1:8786/group" : "http://127.0.0.1:8786/rank",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ queries, candidates, topics }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (response.ok) return schema.parse(await response.json());
  } catch {
    // Keep the catalog ranking if the local model is unavailable.
  }
}

export async function rankRecentKalaMeanings(
  releaseId: string,
  queries: string[],
  candidates: string[],
): Promise<Map<string, number>> {
  const scores = await requestScores(
    scoreSchema,
    releaseId,
    queries,
    candidates,
  );
  return new Map(Object.entries(scores ?? {}));
}

export async function groupRecentKalaQueries(
  releaseId: string,
  queries: string[],
  candidates: string[],
  topics: Record<string, string[]>,
) {
  return (
    (await requestScores(
      groupsSchema,
      releaseId,
      queries,
      candidates,
      topics,
    )) ?? []
  );
}
