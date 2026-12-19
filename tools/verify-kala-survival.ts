import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { Timestamp } from "firebase-admin/firestore";
import { db } from "../functions/src/infrastructure/firebase/runtime.js";
import { hash } from "../functions/src/shared/values.js";
import type {
  SurvivalV4Run,
  survivalV4View,
} from "../functions/src/domain/survival-v4-journey.js";

type View = ReturnType<typeof survivalV4View>;
if (
  process.env.GCLOUD_PROJECT !== "demo-fallen" ||
  process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099"
) {
  throw new Error(
    "Run with tools/emulator-env.ps1 against the local demo-fallen services only.",
  );
}

const uid = "qa-kala-synonyms-" + randomUUID();
const email = uid + "@fallen.local";
const password = randomUUID();
const auth = getAuth();
const owner = db.doc(`users/${uid}`);
const account = db.doc(`accountStates/${uid}`);
const kinds = new Set<string>();
let token = "";
const callableRoot =
  process.env.SURVIVAL_V4_CALLABLE_URL ??
  "http://127.0.0.1:5001/demo-fallen/asia-southeast1";
assert(new URL(callableRoot).hostname === "127.0.0.1");

async function callable<T>(
  name: string,
  data: Record<string, unknown>,
): Promise<T> {
  const body = JSON.stringify({ data });
  let response: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(`${callableRoot}/${name}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      break;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  assert(response);
  const payload = (await response.json()) as { result: T; error?: unknown };
  assert(
    response.ok && !payload.error,
    `${name}: ${JSON.stringify(payload.error)}`,
  );
  return payload.result;
}

function write(run: View) {
  return {
    runId: run.id,
    expectedVersion: run.version,
    commandId: randomUUID(),
  };
}

async function seedVocabulary() {
  const config = (await db.doc("config/dictionary").get()).data()!;
  const release = db.doc(`dictionaryReleases/${config.activeReleaseId}`);
  const links = await release
    .collection("connections")
    .where("type", "==", "SYNONYM")
    .where("active", "==", true)
    .limit(160)
    .get();
  assert(links.size > 0, "The published KALA release has no synonyms.");
  const senses = new Map<string, { wordId: string; senseId: string }>();
  const add = (wordId: string, senseId: string) =>
    senses.set(hash({ wordId, senseId }), { wordId, senseId });
  const ids = [
    ...new Set(
      links.docs.flatMap(
        (doc) => [doc.get("sourceWordId"), doc.get("targetWordId")] as string[],
      ),
    ),
  ];
  const entries = await db.getAll(
    ...ids.map((id) => release.collection("entries").doc(id)),
  );
  const lexical = await db.getAll(
    ...entries.map((entry) =>
      db.doc(`words/${entry.id}/versions/${entry.get("wordVersion")}`),
    ),
  );
  const playable = new Set(
    lexical
      .filter((doc) => /^[a-z]{3,12}$/i.test(doc.get("spelling")))
      .map((doc) => doc.get("wordId") as string),
  );
  let pairs = 0;
  for (const doc of links.docs) {
    const link = doc.data();
    if (!playable.has(link.sourceWordId) || !playable.has(link.targetWordId))
      continue;
    add(link.sourceWordId, link.sourceMeaningId);
    add(link.targetWordId, link.targetMeaningId);
    if (++pairs === 40) break;
  }
  assert(pairs > 0, "No playable KALA synonym pairs.");
  const spoken = await db
    .collection("words")
    .where("speech.listenAllowed", "==", true)
    .limit(50)
    .get();
  for (const doc of spoken.docs) {
    const entry = await release.collection("entries").doc(doc.id).get();
    if (entry.get("active") !== true) continue;
    const word = await db
      .doc(`words/${doc.id}/versions/${entry.get("wordVersion")}`)
      .get();
    add(doc.id, word.get("meanings")[0].id);
  }
  const batch = db.batch();
  for (const [id, sense] of senses)
    batch.set(owner.collection("vocabularyEncounters").doc(id), {
      ...sense,
      encounteredAt: Timestamp.now(),
      encounterCount: 1,
      sources: ["DEMO"],
    });
  await batch.commit();
  console.log(
    JSON.stringify({
      releaseId: config.activeReleaseId,
      synonymPairs: pairs,
      vocabularySenses: senses.size,
    }),
  );
}

try {
  await auth.createUser({ uid, email, password });
  await account.set({
    uid,
    status: "ACTIVE",
    version: 1,
    updatedAt: Timestamp.now(),
  });
  await owner.set({ uid, displayName: "KALA six-kind verification" });
  const login = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  assert(login.ok);
  token = ((await login.json()) as { idToken: string }).idToken;
  await seedVocabulary();
  let run = await callable<View>("startSurvivalV4", {
    commandId: randomUUID(),
    mode: "ENDLESS",
  });
  const empty = await callable<{ items: unknown[] }>(
    "getSurvivalV4Vocabulary",
    { runId: run.id },
  );
  assert.equal(empty.items.length, 0);
  for (let step = 0; step < 400 && kinds.size < 6; step++) {
    if (run.status === "LOST") {
      run = await callable<View>("startSurvivalV4", {
        commandId: randomUUID(),
        mode: "ENDLESS",
      });
    } else if (run.draft) {
      run = await callable<View>("chooseSurvivalV4Upgrade", {
        ...write(run),
        upgradeId: run.draft.options[0].id,
      });
    } else if (run.rest) {
      run = await callable<View>("chooseSurvivalV4Rest", {
        ...write(run),
        choice: "HEAL",
      });
    } else if (run.status === "CHECKPOINT") {
      run = await callable<View>("beginSurvivalV4Encounter", write(run));
    } else {
      run = await callable<View>("chooseSurvivalV4Action", {
        ...write(run),
        action: "ATTACK",
        canListen: true,
      });
      const stored = (
        await owner.collection("survivalV4Runs").doc(run.id).get()
      ).data() as SurvivalV4Run;
      const question = stored.question!;
      assert(question);
      if (!kinds.has(question.kind))
        console.log(
          JSON.stringify({
            kind: question.kind,
            prompt: question.prompt,
            options: question.options,
          }),
        );
      kinds.add(question.kind);
      run = await callable<View>("answerSurvivalV4", {
        ...write(run),
        questionId: question.id,
        choice:
          question.kind === "SPELLING"
            ? question.solution
            : question.correctChoice,
        responseMs: 1200,
      });
      assert(
        run.feedback?.correct,
        "The server did not accept its generated correct answer.",
      );
      type Vocabulary = {
        items: {
          word: { wordId: string };
          saved: boolean;
          primary: boolean;
          senseId: string;
        }[];
      };
      const vocabulary = await callable<Vocabulary>("getSurvivalV4Vocabulary", {
        runId: run.id,
      });
      assert.equal(vocabulary.items.length, question.vocabulary!.length);
      for (const ref of question.vocabulary!)
        assert(
          vocabulary.items.some(
            (item) =>
              item.word.wordId === ref.wordId && item.senseId === ref.senseId,
          ),
        );
      if (question.kind === "SYNONYM") {
        const primary = vocabulary.items.filter((item) => item.primary);
        assert.equal(primary.length, 2);
        assert.notEqual(primary[0].word.wordId, primary[1].word.wordId);
        const payload = {
          wordId: primary[0].word.wordId,
          source: "DICTIONARY",
          commandId: randomUUID(),
        };
        await callable("saveWord", payload);
        await callable("saveWord", payload);
        const saved = await callable<Vocabulary>("getSurvivalV4Vocabulary", {
          runId: run.id,
        });
        assert.equal(
          saved.items.find(
            (item) => item.word.wordId === primary[0].word.wordId,
          )!.saved,
          true,
        );
        assert.equal(
          saved.items.find(
            (item) => item.word.wordId === primary[1].word.wordId,
          )!.saved,
          false,
        );
        console.log(
          "Endless vocabulary saved directly; synonym words retain independent saved states and retry uses the same command.",
        );
      }
    }
  }
  assert.deepEqual(
    kinds,
    new Set(["MEANING", "WORD", "BLANK", "LISTEN", "SPELLING", "SYNONYM"]),
  );
  const journey = await callable<View>("startSurvivalV4", {
    commandId: randomUUID(),
    mode: "JOURNEY",
  });
  await assert.rejects(
    () => callable("getSurvivalV4Vocabulary", { runId: journey.id }),
    /FEATURE_UNAVAILABLE/,
  );
  console.log("Journey vocabulary access is rejected.");
  console.log(
    "KALA Callable verification passed: all six question kinds generated and graded.",
  );
} finally {
  await db.recursiveDelete(owner);
  await account.delete();
  await auth.deleteUser(uid).catch((error: { code?: string }) => {
    if (error.code !== "auth/user-not-found") throw error;
  });
  await db.terminate();
}
