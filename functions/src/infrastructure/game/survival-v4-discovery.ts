import { z } from "zod";
import type { Actor } from "../../contracts/callable.js";
import type { TopicCandidate } from "../../contracts/learning/topic-catalog.js";
import { cefrLevelSchema } from "../../contracts/learning/topic-recommendations.js";
import type { SurvivalV4Run } from "../../domain/survival-v4-journey.js";
import {
  remainingDiscovery,
  refillDiscovery,
  type SurvivalV4Discovery,
} from "../../domain/survival-v4-discovery.js";
import {
  survivalV4SenseKey,
  type SurvivalV4WordRef,
} from "../../domain/survival-v4-questions.js";
import { rankNewVocabulary } from "../../domain/new-vocabulary-ranking.js";
import { normalizeKey } from "../../domain/dictionary/search-key.js";
import { getOfflineTopicWords } from "../../services/learning/topic-recommendations.js";
import { dayKey } from "../../shared/clock.js";
import { hash } from "../../shared/values.js";
import { fail } from "../../shared/errors.js";
import { identifier } from "../../shared/validation.js";
import { assertActive } from "../firebase/access.js";
import { db } from "../firebase/runtime.js";
import { readTopicWords } from "../dictionary/topic-words.js";
import { readPublishedTopicCatalog } from "../learning/published-topic-catalog.js";
import { readFullKalaCandidates } from "../learning/full-kala-candidates.js";
import { retrieveFullKala } from "../learning/recent-kala-search.js";
import { collectedTopicMeaningIds } from "../learning/topic-collection.js";
import { topicStudyStore } from "../learning/topic-study.js";

export const prepareSurvivalV4DiscoveryInput = z.strictObject({
  runId: identifier,
  interestTopicIds: z.array(identifier).max(30).default([]),
  cefrLevel: cefrLevelSchema.default("A1"),
  recentQueries: z.array(z.string().trim().min(2).max(100)).max(12).default([]),
});

export const survivalV4DiscoveryRef = (actor: Actor, runId: string) =>
  db.doc(`users/${actor.uid}/survivalV4Runs/${runId}/vocabulary/discovery`);

export async function prepareSurvivalV4Discovery(
  actor: Actor,
  input: z.output<typeof prepareSurvivalV4DiscoveryInput>,
) {
  await assertActive(actor);
  const runRef = db.doc(`users/${actor.uid}/survivalV4Runs/${input.runId}`);
  const ref = survivalV4DiscoveryRef(actor, input.runId);
  const [snapshot, saved] = await Promise.all([runRef.get(), ref.get()]);
  const run = snapshot.data() as SurvivalV4Run | undefined;
  if (!run) fail("SESSION_NOT_FOUND");
  if (run.mode !== "ENDLESS") fail("FEATURE_UNAVAILABLE");
  const packet = saved.data() as SurvivalV4Discovery | undefined;
  const ready = remainingDiscovery(packet).length;
  if (
    run.status === "LOST" ||
    ready > 8 ||
    (packet?.retryAfter ?? 0) > Date.now()
  )
    return { ready };
  const latest = await db
    .doc(`users/${actor.uid}/survivalV4Progress/latestEndless`)
    .get();
  if (latest.get("runId") !== run.id) fail("CONFLICT");
  let next: SurvivalV4Discovery;
  try {
    const owner = db.doc(`users/${actor.uid}`);
    const [profile, progress, encountered, learned, catalog] =
      await Promise.all([
        owner.get(),
        owner
          .collection("topicProgress")
          .orderBy("lastActivityDay", "desc")
          .limit(1)
          .get(),
        owner.collection("vocabularyEncounters").get(),
        owner.collection("wordProgress").get(),
        readPublishedTopicCatalog(),
      ]);
    if (!catalog?.fullKala) fail("UNAVAILABLE");
    const topics = await catalog.listTopics();
    const byTopic = new Map(topics.map((topic) => [topic.id, topic]));
    const activeTopicId = progress.docs[0]?.id;
    const favorites = input.interestTopicIds.filter((id) => byTopic.has(id));
    const preferred = [
      ...new Set([
        ...(byTopic.has(activeTopicId) ? [activeTopicId] : []),
        ...favorites,
      ]),
    ];
    const choices = preferred.length
      ? preferred
      : topics.map((topic) => topic.id);
    const topicId = choices[(packet?.revision ?? 0) % choices.length];
    if (!topicId) fail("UNAVAILABLE");
    const level = cefrLevelSchema.safeParse(
      profile.get("englishLevel")?.cefrLevel,
    );
    const cefrLevel = level.success ? level.data : input.cefrLevel;
    const excludedWords = new Set([
      ...learned.docs.map((doc) => doc.id),
      ...encountered.docs.map((doc) => doc.get("wordId") as string),
      ...(packet?.items ?? []).map((item) => item.wordId),
      ...(run.question ? [run.question.wordId] : []),
    ]);
    const excludeMeaningIds = [
      ...new Set([
        ...(await topicStudyStore.learnedMeaningIds(actor)),
        ...encountered.docs
          .map((doc) => doc.get("senseId") as string)
          .filter(Boolean),
        ...(packet?.items ?? []).map((item) => item.senseId),
      ]),
    ];
    const [ranked, exactCandidates] = await Promise.all([
      retrieveFullKala({
        topicId,
        activeTopicId: topicId,
        recentQueries: input.recentQueries,
        grouped: true,
        excludeMeaningIds,
      }),
      readExactLookupCandidates(
        catalog.releaseId,
        input.recentQueries,
        excludedWords,
      ),
    ]);
    const groups = ranked.groups.flatMap((group) => {
      const topic = byTopic.get(group.topicId);
      return topic ? [{ group, topic }] : [];
    });
    const state = groups.length
      ? await topicStudyStore.read(
          actor,
          [],
          groups.map(({ topic }) => topic.id),
        )
      : undefined;
    const excludedMeanings = new Set(excludeMeaningIds);
    const pools = await Promise.all(
      groups.map(async ({ group, topic }) => {
        const rankedCandidates = await catalog.readRankedCandidates(
          Object.keys(group.scores),
        );
        const candidates = [
          ...new Map(
            [...rankedCandidates, ...exactCandidates].map((item) => [
              item.meaningId,
              item,
            ]),
          ).values(),
        ]
          .filter(
            (item) =>
              item.topicIds.includes(group.topicId) &&
              !excludedWords.has(item.wordId) &&
              !excludedMeanings.has(item.meaningId),
          )
          .sort(
            (a, b) =>
              (group.scores[b.meaningId] ?? -Infinity) -
                (group.scores[a.meaningId] ?? -Infinity) ||
              a.meaningId.localeCompare(b.meaningId),
          );
        const [pack, collected] = await Promise.all([
          getOfflineTopicWords(group.topicId, cefrLevel, readTopicWords, true, {
            releaseId: catalog.releaseId,
            topics: [topic],
            candidates,
          }),
          collectedTopicMeaningIds(
            actor,
            group.topicId,
            candidates.map(({ meaningId }) => meaningId),
          ),
        ]);
        return {
          items: pack.items,
          collected,
          reviews: state?.topics.get(group.topicId)?.reviews ?? [],
        };
      }),
    );
    const incoming: SurvivalV4WordRef[] = [];
    const today = dayKey();
    const capacity = 30 - ready;
    for (const pool of [...pools, ...pools, ...pools]) {
      const items = rankNewVocabulary(
        pool.items.filter((item) => !excludedWords.has(item.wordId)),
        pool.collected,
        input.recentQueries,
        cefrLevel,
        pool.reviews,
        today,
        Math.min(10, capacity - incoming.length),
      );
      for (const item of items) {
        if (excludedWords.has(item.wordId)) continue;
        excludedWords.add(item.wordId);
        incoming.push({
          wordId: item.wordId,
          wordVersion: item.wordVersion,
          senseId: item.meaningId,
          primary: false,
        });
      }
      if (incoming.length >= capacity) break;
    }
    next = refillDiscovery(packet, catalog.releaseId, incoming);
    if (!incoming.length) next.retryAfter = Date.now() + 60_000;
  } catch {
    next = {
      revision: (packet?.revision ?? 0) + 1,
      releaseId: packet?.releaseId ?? "",
      items: packet?.items ?? [],
      used: packet?.used ?? [],
      retryAfter: Date.now() + 30_000,
    };
  }
  return db.runTransaction(async (tx) => {
    await assertActive(actor, tx);
    const [current, currentRun, latestRun] = await Promise.all([
      tx.get(ref),
      tx.get(runRef),
      tx.get(db.doc(`users/${actor.uid}/survivalV4Progress/latestEndless`)),
    ]);
    const present = current.data() as SurvivalV4Discovery | undefined;
    if (
      latestRun.get("runId") !== input.runId ||
      currentRun.get("status") === "LOST"
    )
      return { ready: 0 };
    if ((present?.revision ?? 0) !== (packet?.revision ?? 0))
      return { ready: remainingDiscovery(present).length };
    const pending = currentRun.get("question") as SurvivalV4Run["question"];
    if (
      pending &&
      !run.question &&
      next.items.some(
        (item) => survivalV4SenseKey(item) === survivalV4SenseKey(pending),
      )
    )
      return { ready };
    tx.set(ref, next);
    return { ready: remainingDiscovery(next).length };
  });
}

// Query-conditioned FAISS results omit queried headwords. Resolve them in
// the same published release, then use the catalog for topic and sense labels.
async function readExactLookupCandidates(
  releaseId: string,
  queries: string[],
  excludedWords: ReadonlySet<string>,
): Promise<TopicCandidate[]> {
  if (!queries.length) return [];
  const keys = new Set(queries.map(normalizeKey));
  const matches = await db.getAll(
    ...[...keys].map((key) =>
      db.doc("dictionaryReleases/" + releaseId + "/keys/" + hash(key)),
    ),
    { fieldMask: ["wordId"] },
  );
  const wordIds = [
    ...new Set(
      matches.flatMap((match) => {
        const wordId = match.get("wordId");
        return typeof wordId === "string" && !excludedWords.has(wordId)
          ? [wordId]
          : [];
      }),
    ),
  ];
  const words = await readTopicWords(releaseId, wordIds);
  const meaningIds = [...words.values()].flatMap((word) =>
    typeof word.spelling === "string" &&
    keys.has(normalizeKey(word.spelling)) &&
    Array.isArray(word.meanings)
      ? (word.meanings as { id: string }[]).map(({ id }) => id)
      : [],
  );
  const candidates: TopicCandidate[] = [];
  for (let start = 0; start < meaningIds.length; start += 200) {
    candidates.push(
      ...(await readFullKalaCandidates(
        releaseId,
        meaningIds.slice(start, start + 200),
      )),
    );
  }
  return candidates;
}
