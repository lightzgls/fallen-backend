import { z } from "zod";
import type { Actor } from "../../contracts/callable.js";
import {
  topicRecommendationSchema,
  cefrLevelSchema,
} from "../../contracts/learning/topic-recommendations.js";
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
import { getTopicRecommendations } from "../../services/learning/topic-recommendations.js";
import { fail } from "../../shared/errors.js";
import { identifier } from "../../shared/validation.js";
import { assertActive } from "../firebase/access.js";
import { db } from "../firebase/runtime.js";
import { readTopicWords } from "../dictionary/topic-words.js";
import { readPublishedTopicCatalog } from "../learning/published-topic-catalog.js";
import { retrieveFullKala } from "../learning/recent-kala-search.js";
import { topicStudyStore } from "../learning/topic-study.js";

export const prepareSurvivalV4DiscoveryInput = z.strictObject({
  runId: identifier,
  interestTopicIds: z.array(identifier).max(30).default([]),
  cefrLevel: cefrLevelSchema.default("A1"),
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
    const ids = new Set(topics.map((topic) => topic.id));
    const activeTopicId = progress.docs[0]?.id;
    const favorites = input.interestTopicIds.filter((id) => ids.has(id));
    const preferred = [
      ...new Set([
        ...(ids.has(activeTopicId) ? [activeTopicId] : []),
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
    const ranked = await retrieveFullKala({
      topicId,
      activeTopicId: topicId,
      recentQueries: [],
      grouped: true,
      excludeMeaningIds,
    });
    const incoming: SurvivalV4WordRef[] = [];
    for (const group of [...ranked.groups, ...ranked.groups, ...ranked.groups]) {
      const topic = topics.find((item) => item.id === group.topicId);
      if (!topic) continue;
      const candidates = (
        await catalog.readRankedCandidates(Object.keys(group.scores))
      ).filter((item) => !excludedWords.has(item.wordId));
      const result = await getTopicRecommendations(
        topicRecommendationSchema.parse({
          topicId: topic.id,
          cefrLevel,
          interestTopicIds: favorites,
          excludeMeaningIds,
        }),
        readTopicWords,
        (meaningIds, topicIds) =>
          topicStudyStore.read(actor, meaningIds, topicIds),
        undefined,
        { releaseId: catalog.releaseId, topics: [topic], candidates },
        new Map(Object.entries(group.scores)),
      );
      for (const item of result.items) {
        if (excludedWords.has(item.wordId)) continue;
        excludedWords.add(item.wordId);
        incoming.push({
          wordId: item.wordId,
          wordVersion: item.wordVersion,
          senseId: item.meaningId,
          primary: false,
        });
      }
      if (incoming.length >= 30) break;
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
