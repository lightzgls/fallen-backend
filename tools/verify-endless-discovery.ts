import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { db } from "../functions/src/infrastructure/firebase/runtime.js";
import {
  prepareSurvivalV4Discovery,
  survivalV4DiscoveryRef,
} from "../functions/src/infrastructure/game/survival-v4-discovery.js";
import {
  remainingDiscovery,
  type SurvivalV4Discovery,
} from "../functions/src/domain/survival-v4-discovery.js";
import { survivalV4SenseKey } from "../functions/src/domain/survival-v4-questions.js";
import type { SurvivalV4Run } from "../functions/src/domain/survival-v4-journey.js";
import type { Data } from "../functions/src/shared/types.js";

if (
  process.env.GCLOUD_PROJECT !== "demo-fallen" ||
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.FIREBASE_AUTH_EMULATOR_HOST
) {
  throw new Error("Run only against the demo-fallen Firebase emulators.");
}
const root =
  process.env.SURVIVAL_V4_CALLABLE_URL ??
  "http://127.0.0.1:5001/demo-fallen/asia-southeast1";
if (
  !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/demo-fallen\/asia-southeast1$/.test(
    root,
  )
)
  throw new Error("Local Callable URL required.");
const auth = await fetch(
  `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`,
  {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: `endless-e5-${randomUUID()}@example.test`,
      password: randomUUID(),
      returnSecureToken: true,
    }),
  },
);
assert(auth.ok);
const session = (await auth.json()) as { idToken: string; localId: string };
const actor = { uid: session.localId, contentAdmin: false, authTime: 0 };
const owner = db.doc(`users/${actor.uid}`);
const account = db.doc(`accountStates/${actor.uid}`);
async function request(name: string, data: Data): Promise<Data> {
  const response = await fetch(`${root}/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.idToken}`,
    },
    body: JSON.stringify({ data }),
  });
  const body = (await response.json()) as Data;
  if (body.error)
    throw Object.assign(new Error(body.error.message), {
      details: body.error.details,
    });
  assert(response.ok);
  return body.result;
}
const write = (run: Data) => ({
  runId: run.id,
  expectedVersion: run.version,
  commandId: randomUUID(),
});
try {
  await account.set({ uid: actor.uid, status: "ACTIVE", version: 1 });
  await owner.set({
    englishLevel: { source: "SELF_SELECTED", cefrLevel: "A1" },
  });
  let run = await request("startSurvivalV4", {
    mode: "ENDLESS",
    commandId: randomUUID(),
  });
  const input = {
    runId: run.id,
    interestTopicIds: ["travel"],
    cefrLevel: "A1" as const,
    recentQueries: [],
  };
  const prepared = await request("prepareSurvivalV4Vocabulary", input);
  assert(
    prepared.ready >= 20,
    `Expected at least twenty real E5 meanings, got ${prepared.ready}`,
  );
  const ref = survivalV4DiscoveryRef(actor, run.id);
  const first = (await ref.get()).data() as SurvivalV4Discovery;
  assert(first.items.length <= 30);
  assert.equal(
    new Set(first.items.map((item) => item.wordId)).size,
    first.items.length,
  );
  await request("prepareSurvivalV4Vocabulary", input);
  assert.deepEqual((await ref.get()).data(), first);
  assert.equal((await owner.collection("personalWords").get()).size, 0);
  assert.equal((await owner.collection("topicMeanings").get()).size, 0);
  console.log(
    `Real E5/FAISS prepared ${first.items.length} pinned meanings without saving or marking them learned.`,
  );
  run = await request("chooseSurvivalV4Upgrade", {
    ...write(run),
    upgradeId: run.draft.options[0].id,
  });
  run = await request("beginSurvivalV4Encounter", write(run));
  const command = { ...write(run), action: "ATTACK", canListen: true };
  run = await request("chooseSurvivalV4Action", command);
  assert.deepEqual(await request("chooseSurvivalV4Action", command), run);
  const raw = (
    await owner.collection("survivalV4Runs").doc(run.id).get()
  ).data() as SurvivalV4Run;
  assert(raw.question);
  assert(
    first.items.some(
      (item) => survivalV4SenseKey(item) === survivalV4SenseKey(raw.question!),
    ),
  );
  assert.deepEqual(
    (await request("getSurvivalV4", { runId: run.id })).run,
    run,
  );
  const packet = (await ref.get()).data() as SurvivalV4Discovery;
  const pending = survivalV4SenseKey(raw.question);
  const low = {
    ...packet,
    used: packet.items
      .filter((item) => survivalV4SenseKey(item) !== pending)
      .slice(0, packet.items.length - 7)
      .map(survivalV4SenseKey),
  };
  await ref.set(low);
  const remaining = remainingDiscovery(low);
  await Promise.all([
    request("prepareSurvivalV4Vocabulary", input),
    request("prepareSurvivalV4Vocabulary", input),
  ]);
  const refilled = (await ref.get()).data() as SurvivalV4Discovery;
  assert(remainingDiscovery(refilled).length > remaining.length);
  for (const item of remaining)
    assert(
      refilled.items.some(
        (next) => JSON.stringify(next) === JSON.stringify(item),
      ),
    );
  assert.deepEqual(
    (await request("getSurvivalV4", { runId: run.id })).run,
    run,
  );
  console.log(
    "Refill preserves unplayed versions and the pending question; action replay and resume stay identical.",
  );
  await ref.set(low);
  const port = process.env.FALLEN_KALA_RECOMMENDER_PORT;
  delete process.env.FALLEN_KALA_RECOMMENDER_PORT;
  try {
    await prepareSurvivalV4Discovery(actor, input);
  } finally {
    if (port) process.env.FALLEN_KALA_RECOMMENDER_PORT = port;
  }
  const fallback = (await ref.get()).data() as SurvivalV4Discovery;
  assert.deepEqual(fallback.items, low.items);
  assert.deepEqual(fallback.used, low.used);
  run = await request("answerSurvivalV4", {
    ...write(run),
    questionId: raw.question.id,
    choice:
      raw.question.kind === "SPELLING"
        ? raw.question.solution
        : raw.question.correctChoice,
  });
  const vocabulary = await request("getSurvivalV4Vocabulary", {
    runId: run.id,
  });
  assert(
    vocabulary.items.some(
      (item: Data) => item.word.wordId === raw.question!.wordId,
    ),
  );
  assert.equal((await owner.collection("personalWords").get()).size, 0);
  if (run.status === "BATTLE") {
    const next = await request("chooseSurvivalV4Action", {
      ...write(run),
      action: "GUARD",
      canListen: true,
    });
    assert(next.question);
  }
  const journey = await request("startSurvivalV4", { commandId: randomUUID() });
  await assert.rejects(
    request("prepareSurvivalV4Vocabulary", { runId: journey.id }),
    { details: { code: "FEATURE_UNAVAILABLE" } },
  );
  await assert.rejects(
    request("prepareSurvivalV4Vocabulary", { runId: randomUUID() }),
    { details: { code: "SESSION_NOT_FOUND" } },
  );
  await assert.rejects(
    prepareSurvivalV4Discovery({ ...actor, uid: "demo-learner" }, input),
    { details: { code: "SESSION_NOT_FOUND" } },
  );
  console.log(
    "ML outage keeps the packet playable; answered words remain saveable; Journey and owner isolation are enforced.",
  );
} finally {
  await db.recursiveDelete(owner);
  await account.delete();
  await getAuth().deleteUser(actor.uid);
  await db.terminate();
}
