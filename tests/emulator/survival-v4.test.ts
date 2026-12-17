import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { survivalV4Handlers } from "../../functions/src/routes/survival-v4.js";
import { addDays, dayKey } from "../../functions/src/shared/clock.js";
import { db, hash } from "../../functions/src/shared/core.js";
import {
  beginSurvivalV4Encounter,
  newSurvivalV4Run,
  survivalV4Encounters,
  type SurvivalV4Run,
} from "../../functions/src/domain/survival-v4-journey.js";
import {
  chooseSurvivalV4Action,
  issueSurvivalV4Question,
} from "../../functions/src/domain/survival-v4-combat.js";
import { read, resetData, seedData, source, wordIds } from "./fixtures.js";
import {
  survivalV4QuestionKinds,
  survivalV4VocabularyBands,
  type SurvivalV4Question,
} from "../../functions/src/domain/survival-v4-questions.js";

const callableRoot = process.env.SURVIVAL_V4_CALLABLE_URL;

function answerChoice(
  question: SurvivalV4Question,
  correct = true,
): string | number {
  if (question.kind !== "SPELLING") {
    return correct
      ? question.correctChoice
      : (question.correctChoice + 1) % question.options.length;
  }
  if (correct) return question.solution;
  const letters = [...question.solution];
  const other = letters.findIndex((letter) => letter !== letters[0]);
  [letters[0], letters[other]] = [letters[other], letters[0]];
  return letters.join("");
}

function seedForKind(
  kind: SurvivalV4Question["kind"],
  sequence: number,
  wins: number,
) {
  for (let index = 0; index < 100; index++) {
    const seed = `fixture-${index}`;
    if (survivalV4QuestionKinds(seed, sequence, wins)[0] === kind) return seed;
  }
  throw new Error(`Missing fixture seed for ${kind}`);
}

async function resetV4Fixture() {
  const root = new URL(callableRoot ?? "http://localhost");
  if (
    root.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(root.hostname) ||
    root.pathname !== "/demo-fallen/asia-southeast1" ||
    !process.env.FIREBASE_AUTH_EMULATOR_HOST
  ) {
    throw new Error(
      "Run with the Functions and Auth emulators and set SURVIVAL_V4_CALLABLE_URL.",
    );
  }
  await resetData();
}

async function seedV4Fixture() {
  await resetV4Fixture();
  await seedData();
}

async function learner(credentials?: { email: string; password: string }) {
  const response = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: credentials?.email ?? `${randomUUID()}@example.test`,
        password: credentials?.password ?? randomUUID(),
        returnSecureToken: true,
      }),
    },
  );
  expect(response.ok).toBe(true);
  const { idToken, localId } = await response.json();
  await db
    .doc(`accountStates/${localId}`)
    .set({ uid: localId, status: "ACTIVE", version: 1 });
  return { idToken: idToken as string, uid: localId as string };
}

async function request(name: string, data: object, token?: string) {
  const response = await fetch(`${callableRoot}/${name}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ data }),
  });
  return response.json();
}

async function seedRun(
  run: SurvivalV4Run,
  credentials?: { email: string; password: string },
  ratedWordIds = wordIds.slice(0, 4),
) {
  await seedV4Fixture();
  const user = await learner(credentials);
  const owner = `users/${user.uid}`;
  const ref = db.doc(`${owner}/survivalV4Runs/${run.id}`);
  const seed = db.batch();
  seed.set(ref, run);
  seed.set(db.doc(`${owner}/survivalV4Progress/latest`), { runId: run.id });
  for (const wordId of ratedWordIds) {
    seed.set(db.doc(`${owner}/wordProgress/${wordId}`), {
      wordId,
      lastRatedAt: new Date(),
    });
  }
  await seed.commit();
  const invoke = async (name: string, data: object) => {
    const reply = await request(name, data, user.idToken);
    expect(reply.error).toBeUndefined();
    return reply.result;
  };
  const write = (expectedVersion: number, commandId: string) => ({
    runId: run.id,
    expectedVersion,
    commandId,
  });
  const failure = async (name: string, data: object) =>
    (await request(name, data, user.idToken)).error?.details?.code;
  return { ref, invoke, write, failure };
}

async function seedJourneySynonym(owner: string) {
  const dictionary = db.batch();
  dictionary.set(db.doc("words/trip/versions/1"), {
    wordId: "trip",
    version: 1,
    spelling: "trip",
    searchKey: "trip",
    meanings: [
      {
        id: "meaning-trip",
        partOfSpeech: "noun",
        text: "Chuyến đi",
        example: "We took a trip to the coast.",
      },
    ],
  });
  dictionary.set(db.doc("dictionaryReleases/test-release/entries/trip"), {
    wordId: "trip",
    wordVersion: 1,
    spelling: "trip",
    searchKey: "trip",
    active: true,
  });
  dictionary.set(
    db.doc("dictionaryReleases/test-release/connections/journey-trip"),
    {
      active: true,
      type: "SYNONYM",
      sourceWordId: "journey",
      sourceWordVersion: 1,
      sourceMeaningId: "meaning-journey",
      targetWordId: "trip",
      targetWordVersion: 1,
      targetMeaningId: "meaning-trip",
    },
  );
  dictionary.update(db.doc("dictionaryReleases/test-release"), {
    connectionCount: 1,
  });
  dictionary.set(db.doc(`${owner}/vocabularyEncounters/trip`), {
    wordId: "trip",
    senseId: "meaning-trip",
    encounteredAt: new Date(),
  });
  await dictionary.commit();
}

it.skipIf(!callableRoot)(
  "carries a full Ultimate to the next encounter and spends it once even when begin is retried",
  async () => {
    const run = {
      ...newSurvivalV4Run("ultimate-carry", "fixture"),
      draft: null,
      energy: 4,
    };
    const { ref, invoke, write } = await seedRun(run);
    const first = await invoke(
      "beginSurvivalV4Encounter",
      write(run.version, "first-begin"),
    );
    const answer = async (version: number, id: string) => {
      const pending = await invoke("chooseSurvivalV4Action", {
        ...write(version, `${id}-action`),
        action: "ATTACK",
      });
      const question = (await ref.get()).get("question") as SurvivalV4Question;
      return invoke("answerSurvivalV4", {
        ...write(pending.version, `${id}-answer`),
        questionId: question.id,
        choice: answerChoice(question),
      });
    };
    const victory = await answer(first.version, "first");
    expect(victory).toMatchObject({ status: "CHECKPOINT", wins: 1, energy: 0 });
    expect(victory.feedback.events).toContainEqual({
      type: "UltimateCast",
      amount: 5,
      damage: 6,
      shieldDamage: 0,
    });

    const second = await invoke(
      "beginSurvivalV4Encounter",
      write(victory.version, "second-begin"),
    );
    await ref.update({
      energy: 4,
      "turn.combat.energy": 4,
      "turn.combat.enemyHp": 12,
    });
    const charged = await answer(second.version, "second");
    expect(charged).toMatchObject({ status: "CHECKPOINT", wins: 2, energy: 5 });
    expect(
      charged.feedback.events.some(
        ({ type }: { type: string }) => type === "UltimateCast",
      ),
    ).toBe(false);
    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      ...write(charged.version, "upgrade"),
      upgradeId: charged.draft.options[0].id,
    });
    expect(upgraded.energy).toBe(5);
    const begin = write(upgraded.version, "third-begin");
    const [opened, retry] = await Promise.all([
      invoke("beginSurvivalV4Encounter", begin),
      invoke("beginSurvivalV4Encounter", begin),
    ]);
    expect(retry).toEqual(opened);
    expect(opened).toMatchObject({
      status: "BATTLE",
      energy: 0,
      wins: 2,
      answers: 2,
      combat: { enemyHp: 8, enemyMaxHp: 38, guardAvailable: true },
      openingUltimate: {
        type: "UltimateCast",
        amount: 5,
        damage: 30,
        shieldDamage: 0,
      },
    });
    expect((await invoke("getSurvivalV4", {})).run).toEqual(opened);
    const guard = await invoke("chooseSurvivalV4Action", {
      ...write(opened.version, "zero-energy-guard"),
      action: "GUARD",
    });
    expect(guard.openingUltimate).toBeNull();
    expect(guard.combat.enemyHp).toBe(8);
    expect((await ref.collection("answers").get()).size).toBe(2);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "starts a playable battle from the demo seed and preserves the answer on reseed",
  async () => {
    await resetV4Fixture();
    const email = "survival-demo@fallen.local";
    const password = "Survival-v4-emulator-demo";
    const seed = () =>
      promisify(execFile)(
        process.execPath,
        ["--import", "tsx", "tools/seed.ts"],
        {
          timeout: 25_000,
          env: {
            ...process.env,
            SEED_LEARNER_EMAIL: email,
            SEED_PASSWORD: password,
            SEED_SURVIVAL: "false",
            SEED_SURVIVAL_V4: "true",
          },
        },
      );
    await seed();
    const signIn = await fetch(
      `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
    expect(signIn.ok).toBe(true);
    const { idToken, localId } = await signIn.json();
    expect(localId).toBe("demo-learner");
    const invoke = async (name: string, data: object) => {
      const reply = await request(name, data, idToken);
      expect(reply.error).toBeUndefined();
      return reply.result;
    };
    const owner = db.doc(`users/${localId}`);
    const history = owner.collection("vocabularyEncounters");
    const sample = JSON.parse(await readFile("tools/dictionary/sample-dictionary.json", "utf8"));
    const seededCount = sample.words.length;
    expect((await history.get()).size).toBe(seededCount);
    expect((await owner.collection("wordProgress").get()).empty).toBe(true);

    const run = await invoke("startSurvivalV4", { commandId: "demo-start" });
    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      runId: run.id,
      expectedVersion: run.version,
      upgradeId: run.draft.options[0].id,
      commandId: "demo-upgrade",
    });
    const battle = await invoke("beginSurvivalV4Encounter", {
      runId: run.id,
      expectedVersion: upgraded.version,
      commandId: "demo-begin",
    });
    const pending = await invoke("chooseSurvivalV4Action", {
      runId: run.id,
      expectedVersion: battle.version,
      action: "ATTACK",
      commandId: "demo-attack",
    });
    const ref = owner.collection("survivalV4Runs").doc(run.id);
    const question = (await ref.get()).get("question") as SurvivalV4Question;
    await invoke("answerSurvivalV4", {
      runId: run.id,
      expectedVersion: pending.version,
      questionId: question.id,
      choice: answerChoice(question),
      commandId: "demo-answer",
    });
    const played = (await ref.get()).data();
    await seed();
    const encounters = await history.get();
    expect(encounters.size).toBe(seededCount);
    const answered = encounters.docs.find(
      (doc) => doc.get("wordId") === question.wordId,
    );
    expect(answered?.data()).toMatchObject({
      senseId: question.senseId,
      encounterCount: 2,
      lastAnswerCorrect: true,
      sources: ["DEMO", "SURVIVAL_V4"],
    });
    expect((await ref.get()).data()).toEqual(played);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "keeps all published synonyms out of the incorrect options",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("synonym-options", seedForKind("SYNONYM", 0, 0)),
      draft: null,
    });
    const distractors = wordIds.slice(0, 3);
    const { ref, invoke, write } = await seedRun(run, undefined, distractors);
    const synonyms = [
      ["intelligent", "thông minh"],
      ["clever", "lanh lợi"],
      ["sharp", "sắc sảo"],
      ["astute", "nhạy bén"],
      ["brainy", "giỏi suy nghĩ"],
      ["smart", "tinh anh"],
      ["quick-witted", "ứng biến nhanh"],
      ["perceptive", "tinh ý"],
      ["shrewd", "khôn ngoan"],
    ];
    const terms = [
      ["bright", "sáng dạ"],
      synonyms.at(-1)!,
      ...synonyms.slice(0, -1),
    ];
    const released = db.doc("dictionaryReleases/test-release");
    const progress = ref.parent.parent!.collection("wordProgress");
    const update = db.batch();
    const ratedAt = Date.now() + 1000;
    for (const [index, [wordId, text]] of terms.entries()) {
      update.set(released.collection("entries").doc(wordId), {
        active: true,
        wordVersion: 1,
      });
      update.set(db.doc(`words/${wordId}/versions/1`), {
        wordId,
        version: 1,
        spelling: wordId,
        meanings: [{ id: "sense", text }],
      });
      update.set(progress.doc(wordId), {
        wordId,
        lastRatedAt: new Date(ratedAt - index),
      });
    }
    update.update(released, { connectionCount: synonyms.length });
    for (const [index, [targetWordId]] of synonyms.entries()) {
      update.set(released.collection("connections").doc(`synonym-${index}`), {
        active: true,
        type: "SYNONYM",
        sourceWordId: "bright",
        sourceWordVersion: 1,
        sourceMeaningId: "sense",
        targetWordId,
        targetWordVersion: 1,
        targetMeaningId: "sense",
      });
    }
    await update.commit();

    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "pick-synonym-question"),
      action: "ATTACK",
    });
    expect(pending.question).toMatchObject({
      kind: "SYNONYM",
      prompt: "bright · sáng dạ",
    });
    expect(pending.question).not.toHaveProperty("solution");
    const stored = (await ref.get()).get("question") as SurvivalV4Question;
    expect(synonyms.map(([spelling]) => spelling)).toContain(stored.solution);
    expect(new Set(pending.question.options)).toEqual(
      new Set([stored.solution, ...distractors]),
    );
    const graded = await invoke("answerSurvivalV4", {
      ...write(pending.version, "grade-synonym-question"),
      questionId: stored.id,
      choice: stored.correctChoice,
    });
    expect(graded.feedback).toMatchObject({
      correct: true,
      solution: stored.solution,
    });
  },
);

it.skipIf(!callableRoot)(
  "uses the focused flashcard sense after the learner rates the card",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("flashcard-source", seedForKind("SPELLING", 0, 0)),
      draft: null,
    });
    const { ref, invoke, write, failure } = await seedRun(run, undefined, []);
    const owner = ref.parent.parent!;
    const deckWord = db.doc(
      "systemDecks/test-deck/revisions/revision-one/words/book",
    );
    const revision = db.batch();
    revision.update(db.doc("words/book/versions/1"), {
      meanings: [
        { id: "meaning-book", text: "Cuốn sách" },
        { id: "reserve", text: "Đặt chỗ" },
      ],
    });
    revision.update(deckWord, { focusMeaningId: "reserve" });
    await revision.commit();

    const study = await invoke("startStudy", {
      source,
      startMode: "START_OVER",
      commandId: "start-focused-card",
    });
    expect(study.startWordId).toBe("book");
    const encounters = owner.collection("vocabularyEncounters");
    const action = {
      ...write(run.version, "lock-from-flashcard"),
      action: "GUARD",
    };
    expect(await failure("chooseSurvivalV4Action", action)).toBe(
      "EMPTY_SOURCE",
    );
    expect((await encounters.get()).empty).toBe(true);
    const rating = {
      sessionId: study.id,
      wordId: "book",
      choice: "REMEMBERED",
      eventId: "rate-focused-card",
      expectedMemoryVersion: 0,
      expectedPlaceVersion: study.placeVersion,
    };
    const [first, replay] = await Promise.all([
      invoke("saveRating", rating),
      invoke("saveRating", rating),
    ]);
    expect(first.rating).toMatchObject({
      wordId: "book",
      choice: "REMEMBERED",
    });
    expect(replay).toEqual(first);
    const docs = (await encounters.get()).docs;
    expect(docs).toHaveLength(1);
    expect(docs[0].data()).toMatchObject({
      wordId: "book",
      senseId: "reserve",
      sources: ["FLASHCARD"],
      encounterCount: 1,
    });

    const pending = await invoke("chooseSurvivalV4Action", action);
    expect(pending.question).toMatchObject({
      kind: "SPELLING",
      prompt: "Đặt chỗ",
    });
    expect((await ref.get()).get("question")).toMatchObject({
      wordId: "book",
      senseId: "reserve",
    });
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "uses the exact sense answered in legacy Survival as a V4 source",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("legacy-source", seedForKind("SPELLING", 0, 0)),
      draft: null,
    });
    const { ref, invoke, write, failure } = await seedRun(run, undefined, []);
    const owner = ref.parent.parent!;
    const deck = db.doc("systemDecks/test-deck/revisions/revision-one");
    const release = db.doc("dictionaryReleases/test-release");
    const batch = db.batch();
    batch.update(db.doc("words/book/versions/1"), {
      meanings: [
        { id: "meaning-book", text: "Cuốn sách" },
        { id: "reserve", text: "Đặt chỗ", example: "We book the seats." },
      ],
    });
    batch.update(deck.collection("words").doc("book"), {
      focusMeaningId: "reserve",
    });
    ["harbor", "ocean", "wallet", "train", "gate"].forEach((wordId, index) => {
      const senseId = `meaning-${wordId}`;
      batch.set(db.doc(`words/${wordId}/versions/1`), {
        wordId,
        version: 1,
        spelling: wordId,
        meanings: [{ id: senseId, text: `Từ khác ${index}` }],
      });
      batch.set(release.collection("entries").doc(wordId), {
        wordId,
        wordVersion: 1,
        active: true,
      });
      batch.set(deck.collection("words").doc(wordId), {
        wordId,
        wordVersion: 1,
        position: wordIds.length + index,
        focusMeaningId: senseId,
      });
    });
    await batch.commit();

    const action = {
      ...write(run.version, "lock-from-legacy"),
      action: "GUARD",
    };
    expect(await failure("chooseSurvivalV4Action", action)).toBe(
      "EMPTY_SOURCE",
    );
    const legacy = await invoke("startSurvival", {
      source,
      commandId: "start-legacy-survival",
    });
    expect((await owner.collection("vocabularyEncounters").get()).empty).toBe(
      true,
    );
    const answer = {
      sessionId: legacy.id,
      commandId: "answer-legacy-survival",
      expectedVersion: legacy.version,
      questionId: legacy.question.id,
      choice: legacy.question.options.indexOf("Đặt chỗ"),
    };
    expect(answer.choice).toBeGreaterThanOrEqual(0);
    const [first, replay] = await Promise.all([
      invoke("answerSurvival", answer),
      invoke("answerSurvival", answer),
    ]);
    expect(first.feedback.correct).toBe(true);
    expect(replay).toEqual(first);
    const recorded = (await owner.collection("vocabularyEncounters").get())
      .docs;
    expect(recorded).toHaveLength(1);
    expect(recorded[0].data()).toMatchObject({
      wordId: "book",
      senseId: "reserve",
      sources: ["SURVIVAL"],
      encounterCount: 1,
      lastAnswerCorrect: true,
    });
    const pending = await invoke("chooseSurvivalV4Action", action);
    expect(pending.question).toMatchObject({
      kind: "SPELLING",
      prompt: "Đặt chỗ",
    });
    expect((await ref.get()).get("question")).toMatchObject({
      wordId: "book",
      senseId: "reserve",
    });
    expect((await owner.collection("wordProgress").get()).empty).toBe(true);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "reuses answered senses without local lookup history and records each encounter once",
  async () => {
    const initial = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("encounter-history", "seed"),
      draft: null,
    });
    const { ref, invoke, write, failure } = await seedRun(
      initial,
      undefined,
      [],
    );
    const owner = ref.parent.parent!;
    const encounters = owner.collection("vocabularyEncounters");
    const skill = { ...write(initial.version, "first-guard"), action: "GUARD" };
    expect(await failure("chooseSurvivalV4Action", skill)).toBe("EMPTY_SOURCE");
    const pending = await invoke("chooseSurvivalV4Action", {
      ...skill,
      lookedUpWordIds: ["station"],
    });
    expect((await encounters.get()).empty).toBe(true);
    const firstQuestion = (await ref.get()).get(
      "question",
    ) as SurvivalV4Question;
    expect(firstQuestion).toMatchObject({
      wordId: "station",
      senseId: "meaning-station",
    });
    const answer = {
      ...write(pending.version, "graded-encounter"),
      questionId: firstQuestion.id,
      choice: answerChoice(firstQuestion),
    };
    const [graded, retry] = await Promise.all([
      invoke("answerSurvivalV4", answer),
      invoke("answerSurvivalV4", answer),
    ]);
    expect(retry).toEqual(graded);
    const recorded = (await encounters.get()).docs;
    expect(recorded).toHaveLength(1);
    expect(recorded[0].data()).toMatchObject({
      wordId: "station",
      senseId: "meaning-station",
      sources: ["SURVIVAL_V4"],
      encounterCount: 1,
      lastAnswerCorrect: true,
    });
    expect(recorded[0].get("encounteredAt").toMillis()).toBeGreaterThan(0);

    const resumed = (await invoke("getSurvivalV4", {})).run;
    const next = await invoke("chooseSurvivalV4Action", {
      ...write(resumed.version, "choose-without-lookups"),
      action: "ATTACK",
    });
    const secondQuestion = (await ref.get()).get(
      "question",
    ) as SurvivalV4Question;
    expect(secondQuestion).toMatchObject({
      wordId: "station",
      senseId: "meaning-station",
    });
    expect(secondQuestion.id).not.toBe(firstQuestion.id);
    await invoke("answerSurvivalV4", {
      ...write(next.version, "missed-encounter"),
      questionId: secondQuestion.id,
      choice: answerChoice(secondQuestion, false),
    });
    expect((await recorded[0].ref.get()).get("encounterCount")).toBe(2);
    expect((await recorded[0].ref.get()).get("lastAnswerCorrect")).toBe(false);
    expect((await ref.collection("answers").get()).size).toBe(2);
    expect((await owner.collection("wordProgress").get()).empty).toBe(true);
    expect((await owner.collection("srsSchedules").get()).empty).toBe(true);
  },
  60_000,
);

it.skipIf(!callableRoot || !process.env.SURVIVAL_V4_ANDROID_EMAIL)(
  "prepares the deterministic journey for Android",
  async () => {
    const email = process.env.SURVIVAL_V4_ANDROID_EMAIL;
    const password = process.env.SURVIVAL_V4_ANDROID_PASSWORD;
    if (!email || !password)
      throw new Error("Android fixture credentials are required.");
    const { ref, invoke } = await seedRun(
      newSurvivalV4Run("android-journey", "seed"),
      {
        email,
        password,
      },
    );
    const examples = {
      book: "The book is on my desk.",
      journey: "Their journey across the mountains took a week.",
      reservation: "I made a reservation for dinner.",
      available: "A nurse is available until noon.",
      station: "Meet me at the station before the train leaves.",
      ticket: "Please show your ticket at the entrance.",
      arrival: "We were waiting for the arrival of the bus.",
    };
    const batch = db.batch();
    for (const [wordId, example] of Object.entries(examples)) {
      const ref = db.doc(`words/${wordId}/versions/1`);
      const meanings = (await ref.get()).get("meanings");
      batch.update(ref, { meanings: [{ ...meanings[0], example }] });
    }
    await batch.commit();
    await seedJourneySynonym(ref.parent.parent!.path);
    expect((await invoke("getSurvivalV4", {})).run).toMatchObject({
      id: "android-journey",
      status: "CHECKPOINT",
      wins: 0,
      draft: { options: expect.any(Array) },
    });
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "keeps validated lookup distractors across devices and new runs",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("lookup-handoff", seedForKind("MEANING", 0, 0)),
      draft: null,
      heroHp: 3,
    });
    const { ref, invoke, write } = await seedRun(run, undefined, []);
    const owner = ref.parent.parent!;
    const lookup = owner.collection("survivalV4Progress").doc("lookup");
    const ids = wordIds.slice(0, 4);
    const fixtures = db.batch();
    fixtures.update(ref, { lookupWordIds: ids.slice(0, 2) });
    const spellings = ["an", "am", "to", "of"];
    ids.forEach((id, index) => {
      fixtures.update(db.doc(`words/${id}/versions/1`), {
        spelling: spellings[index],
        meanings: [{ id: `meaning-${id}`, text: `Nghĩa ${index + 1}` }],
      });
    });
    await fixtures.commit();
    const input = {
      ...write(run.version, "lock-lookup-handoff"),
      action: "GUARD",
      lookedUpWordIds: [...ids.slice(2), ids[0], "unpublished-word"],
    };
    const [locked, replay] = await Promise.all([
      invoke("chooseSurvivalV4Action", input),
      invoke("chooseSurvivalV4Action", input),
    ]);
    expect(replay).toEqual(locked);
    expect(locked).not.toHaveProperty("lookupWordIds");
    expect(locked).not.toHaveProperty("lookupPageCount");
    expect(locked.question.options).toHaveLength(4);
    const pages = lookup.collection("survivalV4LookupPages");
    expect((await ref.get()).get("lookupWordIds")).toBeUndefined();
    expect((await ref.get()).get("lookupPageCount")).toBeUndefined();
    expect((await lookup.get()).get("pageCount")).toBe(1);
    expect((await pages.doc("0").get()).get("wordIds")).toEqual(ids);

    const grade = async (version: number, name: string, correct: boolean) => {
      const question = (await ref.get()).get("question") as SurvivalV4Question;
      const saved = await invoke("answerSurvivalV4", {
        ...write(version, name),
        questionId: question.id,
        choice: answerChoice(question, correct),
      });
      return saved;
    };
    const guarded = await grade(locked.version, "grade-lookup-handoff", true);
    const resumed = (await invoke("getSurvivalV4", {})).run;
    expect(resumed).toEqual(guarded);
    const next = await invoke("chooseSurvivalV4Action", {
      ...write(resumed.version, "lock-without-device-history"),
      action: "ATTACK",
    });
    expect(next.question.options).toHaveLength(4);
    expect(next.question.id).not.toBe(locked.question.id);
    const wrong = await grade(
      next.version,
      "grade-without-device-history",
      false,
    );
    const last = await invoke("chooseSurvivalV4Action", {
      ...write(wrong.version, "lock-last-on-second-device"),
      action: "ATTACK",
    });
    const finished = await grade(
      last.version,
      "grade-last-on-second-device",
      false,
    );
    expect(finished).toMatchObject({ status: "LOST", answers: 3 });
    expect((await ref.get()).get("lookupPageCount")).toBeUndefined();
    expect(
      (await owner.collection("vocabularyEncounters").get()).size,
    ).toBeLessThan(ids.length);
    expect((await pages.doc("0").get()).get("wordIds")).toEqual(ids);

    const fresh = await invoke("startSurvivalV4", {
      commandId: "restart-without-local-history",
    });
    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      commandId: "restart-select-upgrade",
      runId: fresh.id,
      expectedVersion: fresh.version,
      upgradeId: fresh.draft.options[0].id,
    });
    const battle = await invoke("beginSurvivalV4Encounter", {
      commandId: "restart-begin",
      runId: fresh.id,
      expectedVersion: upgraded.version,
    });
    const started = await invoke("chooseSurvivalV4Action", {
      commandId: "restart-choose",
      runId: fresh.id,
      expectedVersion: battle.version,
      action: "GUARD",
    });
    expect(started.question.options).toHaveLength(4);
    const expectedOptions =
      started.question.kind === "MEANING"
        ? spellings.map((_, index) => `Nghĩa ${index + 1}`)
        : spellings;
    expect(new Set(started.question.options)).toEqual(new Set(expectedOptions));

    const unrelated = await learner();
    await db.doc(`users/${unrelated.uid}/survivalV4Runs/${run.id}`).set(run);
    const other = await request(
      "chooseSurvivalV4Action",
      { ...write(run.version, "unrelated-source"), action: "GUARD" },
      unrelated.idToken,
    );
    expect(other.error.details.code).toBe("EMPTY_SOURCE");
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "migrates legacy lookup pages when the loaded answer ends the run",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("legacy-lookup-on-defeat", "seed"),
      draft: null,
      heroHp: 1,
    });
    const question: SurvivalV4Question = {
      id: "q1",
      kind: "MEANING",
      prompt: "book",
      options: ["Cuốn sách", "Vé", "Ga", "Hành trình"],
      letters: [],
      wordId: "book",
      wordVersion: 1,
      senseId: "meaning-book",
      solution: "Cuốn sách",
      meaning: "Cuốn sách",
      correctChoice: 0,
    };
    const { ref, invoke, write } = await seedRun(
      {
        ...run,
        lookupPageCount: 1,
        turn: issueSurvivalV4Question(
          chooseSurvivalV4Action(run.turn!, "ATTACK"),
          question.id,
        ),
        question,
      },
      undefined,
      [],
    );
    const legacyPage = ref.collection("survivalV4LookupPages").doc("0");
    const ids = wordIds.slice(0, 4);
    await legacyPage.set({ wordIds: ids });
    const input = {
      ...write(run.version, "legacy-lookup-answer"),
      questionId: question.id,
      choice: 1,
    };
    const [finished, replay] = await Promise.all([
      invoke("answerSurvivalV4", input),
      invoke("answerSurvivalV4", input),
    ]);
    expect(finished).toMatchObject({ status: "LOST", answers: 1 });
    expect(replay).toEqual(finished);
    expect((await legacyPage.get()).exists).toBe(false);
    expect((await ref.get()).get("lookupPageCount")).toBeUndefined();
    const lookup = ref.parent
      .parent!.collection("survivalV4Progress")
      .doc("lookup");
    expect((await lookup.get()).get("pageCount")).toBe(1);
    expect(
      (await lookup.collection("survivalV4LookupPages").doc("0").get()).get(
        "wordIds",
      ),
    ).toEqual(ids);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "stores a lookup source larger than one Firestore document and restores its last page",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("large-source", seedForKind("MEANING", 0, 0)),
      draft: null,
    });
    const { ref, invoke, write } = await seedRun(run, undefined, []);
    const lookup = ref.parent
      .parent!.collection("survivalV4Progress")
      .doc("lookup");
    const ids = Array.from({ length: 6600 }, (_, index) =>
      `lookup-${index.toString().padStart(5, "0")}`.padEnd(160, "x"),
    );
    expect(Buffer.byteLength(JSON.stringify(ids))).toBeGreaterThan(1024 ** 2);
    const release = db.doc("dictionaryReleases/test-release");
    for (let offset = 0; offset < ids.length; offset += 200) {
      const fixture = db.batch();
      ids.slice(offset, offset + 200).forEach((wordId, index) => {
        const number = offset + index + 1;
        fixture.set(db.doc(`words/${wordId}/versions/1`), {
          wordId,
          version: 1,
          spelling: `term ${number}`,
          meanings: [{ id: "known", text: `Nghĩa ${number}` }],
        });
        fixture.set(release.collection("entries").doc(wordId), {
          wordId,
          wordVersion: 1,
          active: true,
        });
      });
      await fixture.commit();
    }
    const locked = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "large-source-question"),
      action: "GUARD",
      lookedUpWordIds: ids,
    });
    const snapshot = await ref.get();
    expect(snapshot.get("lookupWordIds")).toBeUndefined();
    expect(snapshot.get("lookupPageCount")).toBeUndefined();
    expect((await lookup.get()).get("pageCount")).toBe(7);
    const pages = lookup.collection("survivalV4LookupPages");
    const saved = (await pages.get()).docs;
    expect(saved.map((page) => page.get("wordIds").length)).toEqual([
      1000, 1000, 1000, 1000, 1000, 1000, 600,
    ]);
    expect(saved.flatMap((page) => page.get("wordIds"))).toEqual(ids);
    const graded = await invoke("answerSurvivalV4", {
      ...write(locked.version, "large-source-answer"),
      questionId: locked.question.id,
      choice: answerChoice(snapshot.get("question")),
    });
    const retained = ids.slice(-4);
    const publication = db.batch();
    const updatedRelease = db.doc("dictionaryReleases/last-page");
    publication.set(updatedRelease, {
      ...(await release.get()).data(),
      entryCount: retained.length,
    });
    publication.update(release, { state: "RETIRED" });
    for (const wordId of retained) {
      publication.set(updatedRelease.collection("entries").doc(wordId), {
        wordId,
        wordVersion: 1,
        active: true,
      });
    }
    publication.update(db.doc("config/dictionary"), {
      activeReleaseId: updatedRelease.id,
      version: 2,
    });
    await publication.commit();
    const resumed = await invoke("chooseSurvivalV4Action", {
      ...write(graded.version, "large-source-resumed"),
      action: "ATTACK",
    });
    expect(resumed.question.options).toHaveLength(4);
    expect(retained).toContain((await ref.get()).get("question.wordId"));
    expect((await lookup.get()).get("pageCount")).toBe(7);
    expect(
      (await pages.get()).docs.flatMap((page) => page.get("wordIds")),
    ).toEqual(ids);
  },
  180_000,
);

it.skipIf(!callableRoot || !process.env.SURVIVAL_V4_COUNTER_EMAIL)(
  "prepares an Android Guard counterattack benchmark",
  async () => {
    const email = process.env.SURVIVAL_V4_COUNTER_EMAIL;
    const password = process.env.SURVIVAL_V4_COUNTER_PASSWORD;
    if (!email || !password)
      throw new Error(
        "Android counterattack fixture credentials are required.",
      );
    const starter = newSurvivalV4Run(
      "android-counter",
      seedForKind("MEANING", 0, 0),
    );
    const run = beginSurvivalV4Encounter({
      ...starter,
      draft: null,
      upgraded: { C04: 1, C07: 1, R05: 1, E04: 1 },
      upgradeProgress: { ...starter.upgradeProgress!, counts: { C04: 3 } },
    });
    const { invoke, write } = await seedRun(run, { email, password });
    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "android-counter-guard"),
      action: "GUARD",
      canListen: false,
    });
    expect(pending).toMatchObject({
      combat: { intent: "ATTACK", action: "GUARD" },
      question: { kind: "MEANING" },
    });
  },
  60_000,
);

it.skipIf(!callableRoot)("restarts only the current version of an active run", async () => {
  await resetV4Fixture();
  const user = await learner();
  const invoke = (name: string, data: object) => request(name, data, user.idToken);
  const started = (await invoke("startSurvivalV4", { commandId: "restarter-first" })).result;
  const retry = { commandId: "restarter-next", runId: started.id, expectedVersion: started.version };
  const stale = await invoke("startSurvivalV4", {
    ...retry, commandId: "restarter-stale", expectedVersion: started.version + 1,
  });
  expect(stale.error?.details?.code).toBe("CONFLICT");
  const next = (await invoke("startSurvivalV4", retry)).result;
  expect(next.id).not.toBe(started.id);
  expect(next.wins).toBe(0);
  expect((await invoke("startSurvivalV4", retry)).result).toEqual(next);
  expect((await invoke("getSurvivalV4", {})).result).toEqual({ run: next });
  const updateOld = await invoke("chooseSurvivalV4Upgrade", {
    ...retry, commandId: "restarter-old-upgrade", upgradeId: started.draft.options[0].id,
  });
  expect(updateOld.error?.details?.code).toBe("CONFLICT");
});

it.skipIf(!callableRoot)(
  "authenticates, restores, grades and commits one answer under a racing retry",
  async () => {
    await seedV4Fixture();
    const user = await learner();
    const otherUser = await learner();
    const identity = user.idToken;
    const owner = `users/${user.uid}`;
    const invoke = async (name: string, data: object) => {
      const reply = await request(name, data, identity);
      expect(reply.error).toBeUndefined();
      return reply.result;
    };
    const failure = async (name: string, data: object, token = identity) =>
      (await request(name, data, token)).error?.details?.code;
    expect((await request("getSurvivalV4", {})).error?.details?.code).toBe(
      "UNAUTHENTICATED",
    );
    expect(await invoke("getSurvivalV4", {})).toEqual({ run: null });
    const started = await invoke("startSurvivalV4", { commandId: "v4-start" });
    const runId = started.id;
    const requestFor = (version: number, commandId: string) => ({
      runId,
      expectedVersion: version,
      commandId,
    });
    expect(started.draft.options).toHaveLength(3);
    expect(await invoke("startSurvivalV4", { commandId: "v4-start" })).toEqual(
      started,
    );
    expect(
      await failure("startSurvivalV4", { commandId: "new-while-active" }),
    ).toBe("CONFLICT");
    expect(await failure("getSurvivalV4", { runId }, otherUser.idToken)).toBe(
      "SESSION_NOT_FOUND",
    );
    expect(
      await failure("getSurvivalV4Summary", { runId }, otherUser.idToken),
    ).toBe("SESSION_NOT_FOUND");
    expect(await failure("getSurvivalV4Summary", { runId })).toBe("CONFLICT");
    expect(
      await failure(
        "beginSurvivalV4Encounter",
        requestFor(started.version, "blocked-begin"),
      ),
    ).toBe("CONFLICT");

    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      ...requestFor(started.version, "upgrade"),
      upgradeId: started.draft.options[0].id,
    });
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      requestFor(upgraded.version, "begin"),
    );
    expect(battle).toMatchObject({
      status: "BATTLE",
      heroHp: 100,
      energy: 2,
      question: null,
      encounter: { enemy: "MUSHROOM", background: "FOREST" },
      combat: {
        phase: "CHOOSE_ACTION",
        intent: "ATTACK",
        intentDamage: 6,
        guardedDamage: 2,
        guardCost: 0,
        attackEnergyGain: 1,
        guardEnergyGain: 1,
      },
    });
    const lookup = {
      lookedUpWordIds: [
        ...Array.from({ length: 105 }, (_, index) => `unpublished-${index}`),
        "station",
      ],
    };
    const action = {
      ...requestFor(battle.version, "action"),
      ...lookup,
      action: "GUARD",
    };
    expect(
      await failure("chooseSurvivalV4Action", {
        ...action,
        lookedUpWordIds: ["unpublished-word"],
      }),
    ).toBe("EMPTY_SOURCE");
    expect((await invoke("getSurvivalV4", {})).run).toEqual(battle);
    expect(
      await failure("chooseSurvivalV4Action", {
        ...action,
        lookedUpWordIds: [...lookup.lookedUpWordIds, "invalid/path"],
      }),
    ).toBe("VALIDATION_FAILED");
    const batch = db.batch();
    for (const wordId of wordIds.slice(0, 2)) {
      batch.set(db.doc(`${owner}/wordProgress/${wordId}`), {
        wordId,
        version: 1,
        everRemembered: false,
        lastChoice: "NOT_REMEMBERED",
        lastRatedAt: new Date(),
      });
    }
    batch.set(db.doc(`${owner}/vocabularyEncounters/available`), {
      wordId: "available",
      senseId: "meaning-available",
      encounteredAt: new Date(),
    });
    await batch.commit();
    const answeredNext = await invoke("chooseSurvivalV4Action", action);
    expect(answeredNext.combat).toMatchObject({
      phase: "AWAIT_ANSWER",
      action: "GUARD",
    });
    expect(answeredNext.question).not.toHaveProperty("correctChoice");
    expect(answeredNext.question).not.toHaveProperty("solution");
    expect(answeredNext.question).not.toHaveProperty("explanation");
    expect((await invoke("getSurvivalV4", {})).run).toEqual(answeredNext);
    const internal = await read(`${owner}/survivalV4Runs/${runId}`);
    const question = internal?.question;
    expect(wordIds.slice(0, 5)).toContain(question.wordId);
    expect(question.options).not.toContain("Nghĩa 7");
    if (question.kind === "MEANING") {
      expect(question.options).toContain("Nghĩa 4");
      expect(question.options).toContain("Nghĩa 5");
    }
    const answer = {
      ...requestFor(answeredNext.version, "answer"),
      questionId: answeredNext.question.id,
      choice: answerChoice(question, false),
      responseMs: 1250,
    };
    expect(
      await failure("answerSurvivalV4", { ...answer, action: "SKILL" }),
    ).toBe("VALIDATION_FAILED");
    expect(
      await failure("answerSurvivalV4", { ...answer, responseMs: -1 }),
    ).toBe("VALIDATION_FAILED");
    const results = await Promise.all([
      invoke("answerSurvivalV4", answer),
      invoke("answerSurvivalV4", answer),
    ]);
    expect(results[0]).toEqual(results[1]);
    const result = results[0];
    expect(result).toMatchObject({
      version: answeredNext.version + 1,
      heroHp: 94,
      energy: 2,
      answers: 1,
      question: null,
      combat: {
        phase: "CHOOSE_ACTION",
        intent: "REST",
        intentAmount: 2,
        action: null,
      },
      feedback: {
        correct: false,
        solution: question.solution,
        explanation: {
          spelling: question.wordId,
          phonetic: `/test-${question.wordId}/`,
          example: `A ${question.wordId}.`,
          exampleTranslation: `Ví dụ ${wordIds.indexOf(question.wordId) + 1}.`,
        },
      },
    });
    expect(
      await failure("answerSurvivalV4", {
        ...answer,
        choice: answerChoice(question),
      }),
    ).toBe("COMMAND_REUSED");
    expect(
      await failure("answerSurvivalV4", { ...answer, responseMs: 1251 }),
    ).toBe("COMMAND_REUSED");
    expect(
      await failure("answerSurvivalV4", {
        ...answer,
        commandId: "second-answer",
      }),
    ).toBe("CONFLICT");
    const records = await db
      .collection(`${owner}/survivalV4Runs/${runId}/answers`)
      .get();
    expect(records.size).toBe(1);
    expect(records.docs[0].data()).toMatchObject({
      wordId: question.wordId,
      senseId: question.senseId,
      correct: false,
      responseMs: 1250,
    });
    const days = await db.collection(`${owner}/learningDays`).get();
    expect(days.docs.map((day) => day.get("survivalCount"))).toEqual([1]);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(result);

    let state = result;
    for (let turn = 0; turn < 2; turn++) {
      const chosen = await invoke("chooseSurvivalV4Action", {
        ...requestFor(state.version, `attack-${turn}`),
        ...lookup,
        action: "ATTACK",
      });
      const active = (await read(`${owner}/survivalV4Runs/${runId}`))!.question;
      state = await invoke("answerSurvivalV4", {
        ...requestFor(chosen.version, `correct-${turn}`),
        questionId: active.id,
        choice: answerChoice(active),
      });
    }
    expect(state).toMatchObject({
      status: "CHECKPOINT",
      wins: 1,
      heroHp: 94,
      energy: 4,
      upgrades: upgraded.upgrades,
      encounter: { enemy: "GOBLIN", number: 2 },
    });
    expect((await invoke("getSurvivalV4", {})).run).toEqual(state);
    const next = await invoke(
      "beginSurvivalV4Encounter",
      requestFor(state.version, "begin-next"),
    );
    expect(next).toMatchObject({
      status: "BATTLE",
      heroHp: state.heroHp,
      energy: state.energy,
      upgrades: state.upgrades,
      combat: { phase: "CHOOSE_ACTION" },
    });

    state = next;
    await seedJourneySynonym(owner);
    const runDoc = db.doc(`${owner}/survivalV4Runs/${runId}`);
    for (let turn = 3; turn < 5; turn++) {
      if (turn === 4)
        await runDoc.update({
          seed: seedForKind("SYNONYM", state.answers, state.wins),
          recent: [],
          misses: [],
        });
      const chosen = await invoke("chooseSurvivalV4Action", {
        ...requestFor(state.version, `keep-battle-${turn}`),
        ...lookup,
        action: "GUARD",
      });
      const active = (await read(`${owner}/survivalV4Runs/${runId}`))!.question;
      if (turn === 4) {
        expect(chosen.question).toMatchObject({
          kind: "SYNONYM",
          prompt: expect.stringContaining("journey"),
        });
        expect(active.solution).toBe("trip");
        expect(chosen.question).not.toHaveProperty("correctChoice");
      }
      state = await invoke("answerSurvivalV4", {
        ...requestFor(chosen.version, `incorrect-${turn}`),
        questionId: active.id,
        choice: answerChoice(active, false),
      });
    }
    await runDoc.update({
      seed: seedForKind("LISTEN", state.answers, state.wins),
      recent: [],
      misses: [],
    });
    const listening = await invoke("chooseSurvivalV4Action", {
      ...requestFor(state.version, "listening"),
      ...lookup,
      action: "ATTACK",
      canListen: true,
    });
    expect(listening.question).toMatchObject({
      kind: "LISTEN",
      prompt: "",
      audioText: expect.any(String),
    });
    const replace = {
      ...requestFor(listening.version, "listening-fallback"),
      questionId: listening.question.id,
    };
    const text = await invoke("fallbackSurvivalV4Listening", replace);
    const { heroHp, energy, answers } = listening;
    expect(text).toMatchObject({
      heroHp,
      energy,
      answers,
      combat: { action: "ATTACK", phase: "AWAIT_ANSWER" },
      question: {
        id: listening.question.id,
        kind: "WORD",
        options: listening.question.options,
      },
    });
    expect(text.question).not.toHaveProperty("audioText");
    expect(await invoke("fallbackSurvivalV4Listening", replace)).toEqual(text);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(text);
    expect(
      (await db.collection(`${owner}/survivalV4Runs/${runId}/answers`).get())
        .size,
    ).toBe(answers);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "locks a single audible answer and safely replaces the listening question",
  async () => {
    const initial = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("listening-homophones", seedForKind("LISTEN", 0, 0)),
      draft: null,
    });
    const ids = wordIds.slice(0, 5);
    const { ref, invoke, write } = await seedRun(initial, undefined, ids);
    const batch = db.batch();
    batch.update(db.doc("words/book/versions/1"), { phonetic: "/bʊk/" });
    batch.update(db.doc("words/journey/versions/1"), { phonetic: "[bʊk]" });
    for (const id of ids.slice(1))
      batch.update(db.doc(`words/${id}`), { "speech.listenAllowed": false });
    await batch.commit();

    const heard = await invoke("chooseSurvivalV4Action", {
      ...write(initial.version, "lock-filtered-listening"),
      action: "GUARD",
      canListen: true,
    });
    expect(heard.question).toMatchObject({ kind: "LISTEN", audioText: "book" });
    expect(heard.question.options).toHaveLength(4);
    expect(heard.question.options).not.toContain("journey");
    const storedQuestion = (await ref.get()).get(
      "question",
    ) as SurvivalV4Question;
    expect(heard.question).not.toHaveProperty("correctChoice");
    const fallback = {
      ...write(heard.version, "fallback-filtered-listening"),
      questionId: heard.question.id,
    };
    const text = await invoke("fallbackSurvivalV4Listening", fallback);
    expect(text).toMatchObject({
      version: heard.version + 1,
      heroHp: heard.heroHp,
      energy: heard.energy,
      answers: 0,
      combat: { action: "GUARD", phase: "AWAIT_ANSWER" },
      question: {
        id: heard.question.id,
        kind: "WORD",
        prompt: storedQuestion.meaning,
        options: heard.question.options,
      },
    });
    expect(text.question).not.toHaveProperty("audioText");
    expect(await invoke("fallbackSurvivalV4Listening", fallback)).toEqual(text);
    const graded = await invoke("answerSurvivalV4", {
      ...write(text.version, "grade-filtered-listening"),
      questionId: text.question.id,
      choice: storedQuestion.correctChoice,
    });
    expect(graded).toMatchObject({ answers: 1, correct: 1 });
    expect((await ref.collection("answers").get()).size).toBe(1);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "restores one shield and two counter hits after a replayed Guard answer",
  async () => {
    const run = newSurvivalV4Run("armed-run", "fixture");
    const { ref, invoke, write } = await seedRun({
      ...run,
      draft: null,
      upgraded: { C04: 1, C07: 1, R05: 1, E04: 1 },
      upgradeProgress: { ...run.upgradeProgress!, counts: { C04: 3 } },
    });
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      write(run.version, "begin-upgraded"),
    );
    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(battle.version, "guard-upgraded"),
      action: "GUARD",
    });
    const active = (await ref.get()).get("question");
    const answer = {
      ...write(pending.version, "answer-upgraded"),
      questionId: active.id,
      choice: answerChoice(active),
    };
    const [first, replay] = await Promise.all([
      invoke("answerSurvivalV4", answer),
      invoke("answerSurvivalV4", answer),
    ]);
    expect(replay).toEqual(first);
    expect(first).toMatchObject({
      status: "CHECKPOINT",
      heroHp: 100,
      energy: 0,
      answers: 1,
    });
    expect((await ref.get()).get("turn.combat")).toMatchObject({
      heroShieldHp: 8,
      enemyHp: 0,
    });
    const events = first.feedback.events as {
      type: string;
      upgradeId?: string;
    }[];
    expect(events).toContainEqual({
      type: "EnemyIntentResolve",
      kind: "ATTACK",
      change: 0,
      shieldDamage: 2,
    });
    expect(events).toContainEqual({
      type: "UltimateCast",
      amount: 5,
      damage: 3,
      shieldDamage: 0,
    });
    expect(
      events
        .filter((event) => event.type === "CounterHit")
        .map((event) => event.upgradeId),
    ).toEqual(["R05", "E04"]);
    expect(
      events.filter((event) => event.type === "AnswerCorrect"),
    ).toHaveLength(1);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(first);
    expect((await ref.get()).get("upgradeProgress")).toMatchObject({
      counts: { C04: 0 },
      fortressUsed: true,
    });
    expect((await ref.collection("answers").get()).size).toBe(1);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "restores a burn and clone from Firestore and detonates copied fire once",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("flame-run", "fixture"),
      draft: null,
      wins: 6,
      upgraded: { C01: 3, R02: 2, E01: 1, E02: 1 },
    });
    const { ref, invoke, write } = await seedRun({
      ...run,
      turn: {
        ...run.turn!,
        combat: { ...run.turn!.combat, burnStacks: 1, burnTurns: 2 },
      },
      upgradeProgress: { ...run.upgradeProgress!, cloneCopies: 3 },
    });
    expect((await invoke("getSurvivalV4", {})).run.combat).toMatchObject({
      burnStacks: 1,
      burnTurns: 2,
      cloneCopies: 3,
    });
    const action = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "fire-attack"),
      action: "ATTACK",
    });
    const active = (await ref.get()).get("question");
    const request = {
      ...write(action.version, "fire-answer"),
      questionId: active.id,
      choice: answerChoice(active),
    };
    const first = await invoke("answerSurvivalV4", request);
    expect(first).toMatchObject({
      answers: 1,
      correct: 1,
      combat: { enemyHp: 18, burnStacks: 0, cloneCopies: 2 },
    });
    const events = first.feedback.events as { type: string }[];
    expect(events.filter(({ type }) => type === "BurnBurst")).toHaveLength(1);
    expect(events.filter(({ type }) => type === "AnswerCorrect")).toHaveLength(
      1,
    );
    expect(await invoke("answerSurvivalV4", request)).toEqual(first);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(first);
    expect((await ref.collection("answers").get()).size).toBe(1);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "resumes a missed sense and armed seals and grants the effects only once",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("memory-run", "fixture"),
      draft: null,
      wins: 6,
      answers: 7,
      upgraded: { C08: 2, E06: 1 },
    });
    const { ref, invoke, write } = await seedRun({
      ...run,
      misses: [
        {
          wordId: "book",
          senseId: "meaning-book",
          kind: "MEANING",
          eligibleAfter: 4,
        },
      ],
      upgradeProgress: {
        ...run.upgradeProgress!,
        seals: { war: true, guard: true, wisdom: true, used: false },
      },
    });
    expect((await invoke("getSurvivalV4", {})).run.combat.seals).toMatchObject({
      used: false,
      wisdom: true,
    });
    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "review-action"),
      action: "ATTACK",
    });
    expect(pending.question).toMatchObject({
      id: "q8",
      review: true,
    });
    expect(pending.question.kind).not.toBe("MEANING");
    const issued = (await ref.get()).get("question");
    expect(issued).toMatchObject({ wordId: "book", senseId: "meaning-book" });
    const answer = {
      ...write(pending.version, "review-answer"),
      questionId: issued.id,
      choice: answerChoice(issued),
    };
    const [first, retry] = await Promise.all([
      invoke("answerSurvivalV4", answer),
      invoke("answerSurvivalV4", answer),
    ]);
    expect(retry).toEqual(first);
    expect(first).toMatchObject({
      status: "CHECKPOINT",
      answers: 8,
      energy: 0,
    });
    expect(first.feedback.events).toEqual(
      expect.arrayContaining([
        { type: "MainAttackSuccess", damage: 40, shieldDamage: 0 },
        { type: "EnergyGained", upgradeId: "C08", amount: 1 },
        { type: "EnergyGained", upgradeId: "E06", amount: 1 },
        { type: "SealReleased", upgradeId: "E06" },
        { type: "UltimateCast", amount: 5, damage: 22, shieldDamage: 0 },
      ]),
    );
    const saved = (await ref.get()).data();
    expect(saved).toMatchObject({
      misses: [],
      upgradeProgress: { memoryReady: true, seals: { used: true } },
    });
    expect(saved?.rewardedMemories).toHaveLength(1);
    expect((await ref.collection("answers").get()).size).toBe(1);
    expect(
      (await ref.collection("answers").doc(issued.id).get()).get("reviewState"),
    ).toBe("RESOLVED");
    expect((await invoke("getSurvivalV4", {})).run).toEqual(first);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "reviews the missed meaning with its own context when the word has other recorded meanings",
  async () => {
    const base = newSurvivalV4Run(
      "same-word-senses",
      seedForKind("MEANING", 7, 0),
    );
    const run = beginSurvivalV4Encounter({
      ...base,
      draft: null,
      answers: 7,
      misses: [
        { wordId: "book", senseId: "reserve", kind: "WORD", eligibleAfter: 7 },
      ],
    });
    const { ref, invoke, write } = await seedRun(run);
    const example = "We book our seats early.";
    const batch = db.batch();
    batch.update(db.doc("words/book/versions/1"), {
      meanings: [
        {
          id: "volume",
          text: "cuốn sách",
          example: "The book is on the desk.",
        },
        { id: "reserve", text: "đặt chỗ", example },
      ],
    });
    for (const senseId of ["volume", "reserve"]) {
      batch.set(
        ref.parent.parent!.collection("vocabularyEncounters").doc(senseId),
        {
          wordId: "book",
          senseId,
          encounteredAt: new Date(),
        },
      );
    }
    await batch.commit();
    const locked = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "sense-action"),
      action: "ATTACK",
    });
    expect(locked.question).toMatchObject({
      id: "q8",
      kind: "MEANING",
      prompt: "book",
      clue: example,
      review: true,
    });
    expect(locked.question.options).not.toContain("cuốn sách");
    expect(locked.question).not.toHaveProperty("senseId");
    expect(locked.question).not.toHaveProperty("explanation");
    expect((await ref.get()).get("question.explanation")).toMatchObject({
      spelling: "book",
      phonetic: "/test-book/",
      example,
    });
    expect((await invoke("getSurvivalV4", {})).run.question).toEqual(
      locked.question,
    );
    const choice = locked.question.options.indexOf("đặt chỗ");
    const answered = await invoke("answerSurvivalV4", {
      ...write(locked.version, "sense-answer"),
      choice,
      questionId: "q8",
    });
    expect(answered.feedback.correct).toBe(true);
    expect(answered.feedback).not.toHaveProperty("explanation");
    expect(
      (await ref.collection("answers").doc("q8").get()).data(),
    ).toMatchObject({
      wordId: "book",
      senseId: "reserve",
      correct: true,
    });
    expect((await ref.get()).get("misses")).toEqual([]);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "keeps a locked question and its summary pinned across dictionary releases",
  async () => {
    const initial = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("release-switch", seedForKind("MEANING", 0, 0)),
      draft: null,
      heroHp: 3,
    });
    const { ref, invoke, write } = await seedRun(initial);
    const locked = await invoke("chooseSurvivalV4Action", {
      ...write(initial.version, "lock-release-one"),
      action: "ATTACK",
    });
    const question = (await ref.get()).get("question") as SurvivalV4Question;
    expect(question.kind).toBe("MEANING");
    expect(question.wordVersion).toBe(1);
    expect(locked.question.options).toContain(question.meaning);

    const oldRelease = db.doc("dictionaryReleases/test-release");
    const newRelease = db.doc("dictionaryReleases/test-release-two");
    const wordRef = db.doc(`words/${question.wordId}`);
    const oldWord = (
      await wordRef.collection("versions").doc("1").get()
    ).data()!;
    const oldSense = oldWord.meanings.find(
      (sense: { id: string }) => sense.id === question.senseId,
    );
    const updatedMeaning = "Nghĩa từ bản cập nhật";
    const publication = db.batch();
    publication.update(oldRelease, { state: "RETIRED" });
    publication.set(newRelease, {
      ...(await oldRelease.get()).data(),
      state: "PUBLISHED",
      entryCount: 1,
    });
    publication.set(wordRef.collection("versions").doc("2"), {
      ...oldWord,
      version: 2,
      meanings: [
        { id: "new-sense", text: "Nghĩa mới chưa học" },
        { ...oldSense, text: updatedMeaning, example: "A new example." },
      ],
    });
    publication.set(newRelease.collection("entries").doc(question.wordId), {
      wordId: question.wordId,
      wordVersion: 2,
      active: true,
    });
    publication.update(db.doc("config/dictionary"), {
      activeReleaseId: newRelease.id,
      version: 2,
    });
    await publication.commit();

    expect((await invoke("getSurvivalV4", {})).run.question).toEqual(
      locked.question,
    );
    const answer = {
      ...write(locked.version, "grade-release-one"),
      questionId: question.id,
      choice: answerChoice(question),
    };
    const [finished, replay] = await Promise.all([
      invoke("answerSurvivalV4", answer),
      invoke("answerSurvivalV4", answer),
    ]);
    expect(finished).toMatchObject({
      status: "LOST",
      heroHp: 0,
      answers: 1,
      correct: 1,
      feedback: { correct: true, meaning: question.meaning },
    });
    expect(replay).toEqual(finished);
    const saved = await ref.collection("answers").get();
    expect(saved.size).toBe(1);
    expect(saved.docs[0].data()).toMatchObject({
      wordId: question.wordId,
      wordVersion: 1,
      senseId: question.senseId,
      correct: true,
      wordCopy: {
        spelling: oldWord.spelling,
        meaning: oldSense.text,
        example: oldSense.example,
      },
    });
    const summary = () => invoke("getSurvivalV4Summary", { runId: initial.id });
    const oldSummary = await summary();
    expect(oldSummary.words).toMatchObject([
      {
        wordId: question.wordId,
        senseId: question.senseId,
        meaning: oldSense.text,
        example: oldSense.example,
        correct: 1,
        needsReview: false,
      },
    ]);
    await wordRef.collection("versions").doc("1").delete();
    expect(await summary()).toEqual(oldSummary);

    const restarted = await invoke("startSurvivalV4", {
      commandId: "start-release-two",
    });
    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      runId: restarted.id,
      expectedVersion: restarted.version,
      commandId: "upgrade-release-two",
      upgradeId: restarted.draft.options[0].id,
    });
    const battle = await invoke("beginSurvivalV4Encounter", {
      runId: restarted.id,
      expectedVersion: upgraded.version,
      commandId: "begin-release-two",
    });
    const next = await invoke("chooseSurvivalV4Action", {
      runId: restarted.id,
      expectedVersion: battle.version,
      commandId: "lock-release-two",
      action: "ATTACK",
    });
    expect(next.question).toMatchObject({
      kind: "SPELLING",
      prompt: updatedMeaning,
    });
    const newRun = await ref.parent.doc(restarted.id).get();
    expect(newRun.get("question")).toMatchObject({
      wordId: question.wordId,
      wordVersion: 2,
      senseId: question.senseId,
    });
    expect(await summary()).toEqual(oldSummary);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "prioritizes the missed sense even when another sense of the same word was answered correctly",
  async () => {
    const seed = Array.from(
      { length: 500 },
      (_, index) => `sense-band-${index}`,
    ).find(
      (candidate) =>
        survivalV4VocabularyBands(candidate, 0)[0] === "REVIEW" &&
        survivalV4QuestionKinds(candidate, 0, 0)[0] === "SPELLING",
    )!;
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("sense-band", seed),
      draft: null,
    });
    const { ref, invoke, write } = await seedRun(run, undefined, []);
    const owner = ref.parent.parent!;
    const encounters = owner.collection("vocabularyEncounters");
    const batch = db.batch();
    batch.update(db.doc("words/book/versions/1"), {
      meanings: [
        { id: "meaning-book", text: "Cuốn sách" },
        { id: "reserve", text: "Đặt chỗ" },
      ],
    });
    batch.set(encounters.doc("meaning-book"), {
      wordId: "book",
      senseId: "meaning-book",
      lastAnswerCorrect: true,
      encounteredAt: new Date(10),
    });
    batch.set(encounters.doc("reserve"), {
      wordId: "book",
      senseId: "reserve",
      lastAnswerCorrect: false,
      encounteredAt: new Date(1),
    });
    await batch.commit();

    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(run.version, "choose-missed-sense"),
      action: "GUARD",
    });
    expect(pending.question).toMatchObject({
      kind: "SPELLING",
      prompt: "Đặt chỗ",
    });
    expect((await ref.get()).get("question")).toMatchObject({
      wordId: "book",
      senseId: "reserve",
    });
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "uses due SRS and remembered ratings to prioritize vocabulary from the owner history",
  async () => {
    const seed = Array.from(
      { length: 100 },
      (_, index) => `band-${index}`,
    ).find(
      (candidate) => survivalV4VocabularyBands(candidate, 0)[0] === "REVIEW",
    )!;
    const initial = newSurvivalV4Run("srs-band", seed);
    const { ref, invoke, write } = await seedRun({ ...initial, draft: null });
    const owner = ref.parent.parent!;
    const batch = db.batch();
    batch.update(owner.collection("wordProgress").doc("book"), {
      lastChoice: "REMEMBERED",
      lastRatedAt: new Date("2020-01-01"),
    });
    batch.update(owner.collection("wordProgress").doc("journey"), {
      lastChoice: "REMEMBERED",
      lastRatedAt: new Date("2020-01-02"),
    });
    for (const wordId of ["book", "journey"]) {
      batch.set(owner.collection("personalWords").doc(wordId), {
        wordId,
        active: wordId === "book",
        addedAt: new Date("2020-01-01"),
        membershipVersion: 1,
      });
      batch.set(owner.collection("srsSchedules").doc(wordId), {
        wordId,
        cycleId: `cycle-${wordId}`,
        level: 1,
        version: 1,
        dueDate: "2020-01-01",
      });
    }
    await batch.commit();
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      write(initial.version, "begin"),
    );
    const chosen = await invoke("chooseSurvivalV4Action", {
      ...write(battle.version, "choose"),
      action: "ATTACK",
    });
    expect((await ref.get()).get("question")).toMatchObject({ wordId: "book" });
    expect(
      await invoke("chooseSurvivalV4Action", {
        ...write(battle.version, "choose"),
        action: "ATTACK",
      }),
    ).toEqual(chosen);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "keeps the seeded Elite intent across a locked answer and a retried write",
  async () => {
    const initial: SurvivalV4Run = {
      ...newSurvivalV4Run("elite-intent-order", "intent-a"),
      wins: 2,
      draft: null,
    };
    const { ref, invoke, write } = await seedRun(initial);
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      write(initial.version, "begin"),
    );
    expect(battle.combat.intent).toBe("ATTACK");
    const locked = await invoke("chooseSurvivalV4Action", {
      ...write(battle.version, "choose"),
      action: "GUARD",
      lookedUpWordIds: wordIds,
    });
    expect((await invoke("getSurvivalV4", {})).run).toEqual(locked);
    const saved = (await ref.get()).data() as SurvivalV4Run;
    expect(saved.intentOrderVersion).toBe(1);
    expect(saved.turn?.intent.kind).toBe("ATTACK");
    if (!saved.question) throw new Error("Missing persisted question.");
    const request = {
      ...write(locked.version, "answer"),
      questionId: saved.question.id,
      choice: answerChoice(saved.question),
    };
    const next = await invoke("answerSurvivalV4", request);
    expect(next.combat).toMatchObject({ intent: "DRAIN", intentAmount: 1 });
    expect(await invoke("answerSurvivalV4", request)).toEqual(next);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(next);
    expect((await ref.collection("answers").get()).size).toBe(1);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "commits one Boss victory when two devices submit different commands for the same turn",
  async () => {
    const initial = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("concurrent-victory", "seed"),
      wins: 11,
      draft: null,
    });
    const turn = initial.turn!;
    const { ref, invoke, write, failure } = await seedRun({
      ...initial,
      turn: { ...turn, combat: { ...turn.combat, enemyHp: 1 } },
    });
    const owner = ref.parent.parent!;
    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(initial.version, "choose-attack"),
      action: "ATTACK",
    });
    const question: SurvivalV4Question = (await ref.get()).get("question");
    const answers = ["device-first", "device-second"].map((commandId) => ({
      ...write(pending.version, commandId),
      questionId: question.id,
      choice: answerChoice(question),
    }));
    const attempts = await Promise.all(
      answers.map((answer) => failure("answerSurvivalV4", answer)),
    );
    expect(attempts.filter((code) => code === undefined)).toHaveLength(1);
    expect(attempts.filter((code) => code === "CONFLICT")).toHaveLength(1);
    const winner = answers[attempts.indexOf(undefined)];
    const loser = answers[attempts.indexOf("CONFLICT")];

    const finished = (await invoke("getSurvivalV4", {})).run;
    expect(finished).toMatchObject({
      status: "WON",
      wins: 12,
      version: pending.version + 1,
      answers: 1,
      correct: 1,
    });
    const receipt = await invoke("getCommandStatus", {
      commandId: winner.commandId,
    });
    expect(receipt).toMatchObject({ status: "SUCCEEDED", receipt: finished });
    expect(
      await invoke("getCommandStatus", { commandId: loser.commandId }),
    ).toMatchObject({ status: "ABSENT" });
    expect((await ref.collection("answers").get()).size).toBe(1);
    const days = await owner.collection("learningDays").get();
    expect(days.size).toBe(1);
    expect(
      await invoke("getDayActivity", { dayKey: days.docs[0].id }),
    ).toMatchObject({ survivalCount: 1 });
    const summary = await invoke("getSurvivalV4Summary", { runId: ref.id });
    expect(summary).toMatchObject({
      bossDefeated: true,
      words: [
        {
          wordId: question.wordId,
          senseId: question.senseId,
          correct: 1,
          incorrect: 0,
        },
      ],
    });
    expect(summary.rewards).toEqual({ firstBossDefeated: true });
    expect((await ref.get()).get("rewards")).toEqual({
      firstBossDefeated: true,
    });

    const restarted = await invoke("startSurvivalV4", {
      commandId: "new-after-boss",
    });
    expect(restarted.id).not.toBe(finished.id);
    expect(await invoke("answerSurvivalV4", winner)).toEqual(finished);
    expect(await failure("answerSurvivalV4", loser)).toBe("CONFLICT");
    expect((await invoke("getSurvivalV4", {})).run).toEqual(restarted);
    expect(await invoke("getSurvivalV4Summary", { runId: ref.id })).toEqual(
      summary,
    );
    const rewardRef = owner.collection("survivalV4Progress").doc("bossReward");
    expect((await rewardRef.get()).data()).toEqual({ runId: finished.id });

    const secondRef = ref.parent.doc(restarted.id);
    await secondRef.update({
      wins: 11,
      draft: null,
      status: "BATTLE",
      turn: { ...turn, combat: { ...turn.combat, enemyHp: 1 } },
    });
    const second = await invoke("chooseSurvivalV4Action", {
      runId: restarted.id,
      expectedVersion: restarted.version,
      commandId: "second-boss-attack",
      action: "ATTACK",
    });
    const secondQuestion: SurvivalV4Question = (await secondRef.get()).get(
      "question",
    );
    await invoke("answerSurvivalV4", {
      runId: restarted.id,
      expectedVersion: second.version,
      commandId: "second-boss-win",
      questionId: secondQuestion.id,
      choice: answerChoice(secondQuestion),
    });
    const secondSummary = await invoke("getSurvivalV4Summary", {
      runId: restarted.id,
    });
    expect(secondSummary.rewards).toEqual({ firstBossDefeated: false });
    expect((await rewardRef.get()).data()).toEqual({ runId: finished.id });
    expect(
      await invoke("getSurvivalV4Summary", { runId: finished.id }),
    ).toEqual(summary);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "keeps Endless separate, crosses Fire Worm and records a personal best only on defeat",
  async () => {
    const story = newSurvivalV4Run("saved-journey", "story-seed");
    const { ref, invoke, failure } = await seedRun(story);
    const mode = "ENDLESS";
    expect(await invoke("getSurvivalV4", { mode })).toEqual({
      run: null,
      endlessRecord: 0,
    });
    const started = await invoke("startSurvivalV4", {
      mode,
      commandId: "endless-start",
    });
    expect(started).toMatchObject({ mode, wins: 0, status: "CHECKPOINT" });
    const endless = ref.parent.doc(started.id);
    const record = ref.parent
      .parent!.collection("survivalV4Progress")
      .doc("endlessRecord");
    const boss = beginSurvivalV4Encounter({
      ...newSurvivalV4Run(started.id, "endless-seed", [], mode),
      wins: 11,
      draft: null,
    });
    await endless.set({
      ...boss,
      turn: { ...boss.turn!, combat: { ...boss.turn!.combat, enemyHp: 2 } },
    });

    const command = (run: { version: number }, commandId: string) => ({
      runId: endless.id,
      expectedVersion: run.version,
      commandId,
    });
    const answer = async (
      run: { version: number },
      key: string,
      correct: boolean,
    ) => {
      const pending = await invoke("chooseSurvivalV4Action", {
        ...command(run, `choose-${key}`),
        action: "ATTACK",
      });
      const question: SurvivalV4Question = (await endless.get()).get(
        "question",
      );
      const request = {
        ...command(pending, `answer-${key}`),
        questionId: question.id,
        choice: answerChoice(question, correct),
      };
      const result = await invoke("answerSurvivalV4", request);
      expect(await invoke("answerSurvivalV4", request)).toEqual(result);
      return result;
    };

    const checkpoint = await answer(boss, "boss", true);
    expect(checkpoint).toMatchObject({
      mode,
      wins: 12,
      status: "CHECKPOINT",
      rest: true,
      encounter: { number: 13, stage: 5, background: "FOREST" },
    });
    expect(checkpoint.endlessResult).toBeUndefined();
    expect((await record.get()).exists).toBe(false);
    const rarities = new Set(
      checkpoint.draft.options.map(
        (option: { rarity: string }) => option.rarity,
      ),
    );
    expect(rarities.size).toBe(1);
    expect(
      await failure("startSurvivalV4", command(checkpoint, "wrong-mode")),
    ).toBe("CONFLICT");
    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      ...command(checkpoint, "upgrade"),
      upgradeId: checkpoint.draft.options[0].id,
    });
    const rested = await invoke("chooseSurvivalV4Rest", {
      ...command(upgraded, "rest"),
      choice: "TOKEN",
    });
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      command(rested, "next"),
    );
    expect(battle).toMatchObject({
      mode,
      status: "BATTLE",
      encounter: { number: 13 },
    });
    expect(battle.combat.enemyMaxHp).toBeGreaterThan(26);
    expect((await invoke("getSurvivalV4", {})).run.id).toBe(story.id);
    expect(await invoke("getSurvivalV4", { mode })).toEqual({
      run: battle,
      endlessRecord: 0,
    });
    expect((await ref.get()).data()).toEqual(story);

    const saved: SurvivalV4Run = (await endless.get()).data() as SurvivalV4Run;
    await endless.update({
      heroHp: 1,
      turn: { ...saved.turn!, combat: { ...saved.turn!.combat, heroHp: 1 } },
    });
    const lost = await answer(battle, "loss", false);
    expect(lost).toMatchObject({
      status: "LOST",
      heroHp: 0,
      wins: 12,
      endlessResult: { record: 12, newRecord: true },
    });
    expect((await record.get()).get("wins")).toBe(12);
    const replay = await invoke("startSurvivalV4", {
      mode,
      commandId: "endless-replay",
    });
    expect(replay).toMatchObject({ mode, wins: 0 });
    expect(replay.endlessResult).toBeUndefined();
    expect((await record.get()).get("wins")).toBe(12);
    expect(await invoke("getSurvivalV4", { mode })).toEqual({
      run: replay,
      endlessRecord: 12,
    });
    expect((await invoke("getSurvivalV4", {})).run.id).toBe(story.id);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "recognizes the earliest completed Boss run for accounts with legacy results",
  async () => {
    const initial: SurvivalV4Run = {
      ...newSurvivalV4Run("legacy-first-win", "seed"),
      wins: 12,
      status: "WON",
      draft: null,
    };
    const { ref, invoke } = await seedRun(initial);
    const later = ref.parent.doc("legacy-second-win");
    await later.set({ ...initial, id: later.id });
    const laterSummary = await invoke("getSurvivalV4Summary", {
      runId: later.id,
    });
    expect(laterSummary.rewards).toEqual({ firstBossDefeated: false });
    const firstSummary = await invoke("getSurvivalV4Summary", {
      runId: ref.id,
    });
    expect(firstSummary.rewards).toEqual({ firstBossDefeated: true });

    await ref.update({ rewards: { xp: 1000, firstBossDefeated: true } });
    expect(await invoke("getSurvivalV4Summary", { runId: ref.id })).toEqual(
      firstSummary,
    );
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "persists a winning 12-encounter journey through Firebase",
  async () => {
    const initial = newSurvivalV4Run("full-journey", "seed");
    const { ref, invoke, write } = await seedRun(initial);
    const enemies: string[] = [];
    const rests: number[] = [];
    const drafts: number[] = [];
    const priority = ["R08", "C04", "E03", "R01", "C02", "E05", "C06", "R05"];
    let state = (await invoke("getSurvivalV4", {})).run;

    async function step(name: string, data: object = {}) {
      const version = state.version;
      state = await invoke(name, {
        ...write(version, `step-${version}`),
        ...data,
      });
      expect(state.version).toBe(version + 1);
    }

    for (let command = 0; command < 200 && state.status !== "WON"; command++) {
      expect(state.status).not.toBe("LOST");
      if (state.draft) {
        drafts.push(state.wins);
        const offered: string[] = state.draft.options.map(
          (option: { id: string }) => option.id,
        );
        await step("chooseSurvivalV4Upgrade", {
          upgradeId: priority.find((id) => offered.includes(id)) ?? offered[0],
        });
      } else if (state.rest) {
        rests.push(state.wins);
        await step("chooseSurvivalV4Rest", {
          choice: state.heroHp < state.heroMaxHp ? "HEAL" : "TOKEN",
        });
      } else if (state.status === "CHECKPOINT") {
        await step("beginSurvivalV4Encounter");
        enemies.push(state.encounter.enemy);
      } else if (!state.question) {
        await step("chooseSurvivalV4Action", {
          action: "ATTACK",
          lookedUpWordIds: wordIds,
        });
      } else {
        const { question } = (await ref.get()).data() as SurvivalV4Run;
        if (!question) throw new Error("Missing persisted question");
        expect(question.id).toBe(state.question.id);
        await step("answerSurvivalV4", {
          questionId: question.id,
          choice: answerChoice(question),
        });
      }
    }

    expect(state).toMatchObject({
      status: "WON",
      wins: 12,
      draft: null,
      rest: false,
    });
    expect(state.answers).toBe(state.correct);
    expect(enemies).toEqual(survivalV4Encounters.map(({ enemy }) => enemy));
    expect(enemies.at(-1)).toBe("FIRE_WORM");
    expect(drafts).toEqual([0, 2, 4, 6, 8, 10]);
    expect(rests).toEqual([3, 6, 9]);
    expect((await ref.collection("answers").get()).size).toBe(state.answers);
    const input = { runId: initial.id };
    const summary = await invoke("getSurvivalV4Summary", input);
    expect(summary.bossDefeated).toBe(true);
    expect(await invoke("getSurvivalV4Summary", input)).toEqual(summary);
    const { words } = summary;
    expect(words.length).toBeGreaterThan(0);
    expect(
      words.reduce(
        (total: number, row: { correct: number }) => total + row.correct,
        0,
      ),
    ).toBe(state.correct);
    expect(
      words.every((row: { incorrect: number }) => row.incorrect === 0),
    ).toBe(true);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(state);
  },
  120_000,
);

it.skipIf(!callableRoot)(
  "restores an armed Bắt Bài and commits its Guard reward and boosted strike once",
  async () => {
    const run = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("intent-read", "fixture"),
      draft: null,
      wins: 2,
      upgraded: { R07: 1 },
    });
    const { ref, invoke, write } = await seedRun(run);
    async function action(version: number, skill: "ATTACK" | "GUARD") {
      const pending = await invoke("chooseSurvivalV4Action", {
        ...write(version, `choose-${skill}`),
        action: skill,
      });
      const question = (await ref.get()).get("question") as SurvivalV4Question;
      return {
        ...write(pending.version, `answer-${skill}`),
        questionId: question.id,
        choice: answerChoice(question),
      };
    }

    expect((await invoke("getSurvivalV4", {})).run.combat.intentRead).toBe(
      "WAITING",
    );
    const guard = await action(run.version, "GUARD");
    const [armed, guardRetry] = await Promise.all([
      invoke("answerSurvivalV4", guard),
      invoke("answerSurvivalV4", guard),
    ]);
    expect(guardRetry).toEqual(armed);
    expect(armed).toMatchObject({
      energy: 4,
      answers: 1,
      combat: { intentRead: "READY" },
    });
    expect(armed.feedback.events).toContainEqual({
      type: "EnergyGained",
      upgradeId: "R07",
      amount: 1,
    });
    const recovered = (await invoke("getSurvivalV4", {})).run;
    expect(recovered).toEqual(armed);
    const attack = await action(recovered.version, "ATTACK");
    const spent = await invoke("answerSurvivalV4", attack);
    expect(spent).toMatchObject({
      status: "CHECKPOINT",
      answers: 2,
      energy: 0,
    });
    expect((await ref.get()).get("upgradeProgress.intentRead")).toBe("SPENT");
    expect(spent.feedback.events).toContainEqual({
      type: "MainAttackSuccess",
      damage: 24,
      shieldDamage: 0,
    });
    expect(await invoke("answerSurvivalV4", attack)).toEqual(spent);
    expect((await ref.collection("answers").get()).size).toBe(2);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "restores the rerolled high-quality draft and applies the ticket reward once at a shared checkpoint",
  async () => {
    const initial: SurvivalV4Run = {
      ...newSurvivalV4Run("draft-rest-tickets", "seed"),
      wins: 6,
      tokens: 2,
      rest: true,
      upgraded: { C07: 1 },
      draft: { quality: "HIGH", revision: 0, options: ["C07", "C04", "R05"] },
    };
    const { ref, invoke, write, failure } = await seedRun(initial);
    const before = (await invoke("getSurvivalV4", {})).run;
    expect(before.restRewards).toEqual({
      healedHp: 100,
      ticketsAfter: 2,
      maxTickets: 2,
    });
    expect(before.upgrades).toMatchObject([
      {
        id: "C07",
        level: 1,
        description: expect.stringContaining("mỗi 2 hành động quái"),
      },
    ]);
    const priorOptions = new Set<string>(
      before.draft.options.map(({ id }: { id: string }) => id),
    );
    const tiers = new Set(
      before.draft.options.map(({ rarity }: { rarity: string }) => rarity),
    );
    expect(tiers.size).toBe(1);
    expect(before.draft.canReroll).toBe(true);
    const input = write(initial.version, "reroll");
    const [rerolled, retry] = await Promise.all([
      invoke("rerollSurvivalV4Draft", input),
      invoke("rerollSurvivalV4Draft", input),
    ]);
    expect(rerolled).toEqual(retry);
    expect(rerolled).toMatchObject({
      version: initial.version + 1,
      tokens: 1,
      heroHp: 100,
      rest: true,
      restRewards: { healedHp: 100, ticketsAfter: 2, maxTickets: 2 },
      draft: { quality: "HIGH" },
    });
    const options: { id: string; rarity: string }[] = rerolled.draft.options;
    expect(new Set(options.map(({ id }) => id)).size).toBe(3);
    expect(new Set(options.map(({ rarity }) => rarity))).toEqual(tiers);
    expect(options.some(({ id }) => priorOptions.has(id))).toBe(false);
    expect((await invoke("getSurvivalV4", {})).run).toEqual(rerolled);
    expect((await ref.get()).get("draft.revision")).toBe(1);
    expect(
      await failure("rerollSurvivalV4Draft", write(initial.version, "stale")),
    ).toBe("CONFLICT");

    const picked = await invoke("chooseSurvivalV4Upgrade", {
      ...write(rerolled.version, "pick"),
      upgradeId: options[0].id,
    });
    expect(picked).toMatchObject({ tokens: 1, rest: true, draft: null });
    const token = { ...write(picked.version, "rest"), choice: "TOKEN" };
    const rested = await invoke("chooseSurvivalV4Rest", token);
    expect(rested).toMatchObject({
      tokens: 2,
      rest: false,
      restRewards: null,
      heroHp: 100,
      upgrades: picked.upgrades,
    });
    expect(await invoke("chooseSurvivalV4Rest", token)).toEqual(rested);
    expect(
      await failure("chooseSurvivalV4Rest", {
        ...write(rested.version, "second-reward"),
        choice: "TOKEN",
      }),
    ).toBe("CONFLICT");
    expect((await invoke("getSurvivalV4", {})).run).toEqual(rested);
    expect((await ref.collection("answers").get()).empty).toBe(true);
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "continues from a rest when HP and ticket storage are both full",
  async () => {
    const initial: SurvivalV4Run = {
      ...newSurvivalV4Run("full-rest", "fixture"),
      wins: 9,
      tokens: 2,
      rest: true,
      draft: null,
    };
    const { invoke, write, failure } = await seedRun(initial);
    for (const choice of ["HEAL", "TOKEN"]) {
      expect(
        await failure("chooseSurvivalV4Rest", {
          ...write(initial.version, `full-${choice}`),
          choice,
        }),
      ).toBe("VALIDATION_FAILED");
    }
    const continued = await invoke("chooseSurvivalV4Rest", {
      ...write(initial.version, "pass"),
      choice: "PASS",
    });
    expect(continued).toMatchObject({
      rest: false,
      heroHp: 100,
      tokens: 2,
      wins: 9,
    });
    expect((await invoke("getSurvivalV4", {})).run).toEqual(continued);
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      write(continued.version, "begin"),
    );
    expect(battle).toMatchObject({
      status: "BATTLE",
      encounter: { number: 10 },
      tokens: 2,
    });
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "records a fatal turn once and resets combat on restart while retaining learning data",
  async () => {
    const base = newSurvivalV4Run("defeat-restart", "defeat-fixture");
    const { ref, invoke, write } = await seedRun({
      ...base,
      draft: null,
      wins: 4,
      heroHp: 3,
      energy: 4,
      tokens: 2,
      upgraded: { C02: 2 },
      upgradeProgress: { ...base.upgradeProgress!, counts: { C02: 2 } },
    });
    const owner = ref.parent.parent!;
    const plan = owner.collection("srsSchedules").doc("book");
    await plan.set({
      wordId: "book",
      cycleId: "cycle-book",
      level: 2,
      dueDate: "2020-01-01",
      version: 3,
    });
    const memory = owner.collection("wordProgress").doc("book");
    const membership = owner.collection("personalWords").doc("book");
    await membership.set({
      wordId: "book",
      active: true,
      addedAt: new Date("2020-01-01"),
      membershipVersion: 1,
    });
    const learningRefs = [plan, memory, membership];
    const learningBefore = (await db.getAll(...learningRefs)).map((doc) =>
      doc.data(),
    );
    const battle = await invoke(
      "beginSurvivalV4Encounter",
      write(base.version, "begin"),
    );
    const pending = await invoke("chooseSurvivalV4Action", {
      ...write(battle.version, "attack"),
      action: "ATTACK",
    });
    const question: SurvivalV4Question = (await ref.get()).get("question");
    const answer = {
      ...write(pending.version, "fatal"),
      questionId: question.id,
      choice: answerChoice(question, false),
    };
    const lost = await invoke("answerSurvivalV4", answer);
    expect(lost).toMatchObject({
      status: "LOST",
      heroHp: 0,
      energy: 4,
      tokens: 2,
      wins: 4,
      answers: 1,
      combat: null,
    });
    expect(await invoke("answerSurvivalV4", answer)).toEqual(lost);
    const summary = await invoke("getSurvivalV4Summary", { runId: ref.id });
    expect(summary.rewards).toEqual({ firstBossDefeated: false });
    expect(summary.words).toMatchObject([
      {
        wordId: question.wordId,
        senseId: question.senseId,
        correct: 0,
        incorrect: 1,
      },
    ]);
    const old = (await ref.get()).data();
    const days = await owner.collection("learningDays").get();
    expect(days.docs.map((doc) => doc.get("survivalCount"))).toEqual([1]);

    const command = { commandId: "restart" };
    const [started, replay] = await Promise.all([
      invoke("startSurvivalV4", command),
      invoke("startSurvivalV4", command),
    ]);
    expect(started).toEqual(replay);
    expect(started.id).not.toBe(ref.id);
    expect(started).toMatchObject({
      status: "CHECKPOINT",
      version: 1,
      heroHp: 100,
      energy: 2,
      tokens: 0,
      wins: 0,
      answers: 0,
      upgrades: [],
      rest: false,
      combat: null,
      encounter: { number: 1 },
    });
    expect(started.draft.options).toHaveLength(3);
    expect(await invoke("getSurvivalV4", {})).toEqual({ run: started });
    const saved = (
      await owner.collection("survivalV4Runs").doc(started.id).get()
    ).data()!;
    expect(saved.seed).not.toBe(old?.seed);
    expect(saved.upgradeProgress.counts).toEqual({});
    expect(saved.misses).toMatchObject([
      { wordId: question.wordId, senseId: question.senseId, eligibleAfter: 0 },
    ]);
    expect((await ref.get()).data()).toEqual(old);
    expect((await ref.collection("answers").get()).size).toBe(1);
    expect(await invoke("getSurvivalV4Summary", { runId: ref.id })).toEqual(
      summary,
    );
    expect((await days.docs[0].ref.get()).data()).toEqual(days.docs[0].data());
    expect((await db.getAll(...learningRefs)).map((doc) => doc.data())).toEqual(
      learningBefore,
    );
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "backfills an evicted sense from graded history and restores it on a new journey",
  async () => {
    const remembered = { wordId: "book", senseId: "meaning-book" };
    const initial = beginSurvivalV4Encounter({
      ...newSurvivalV4Run("review-overflow", "seed"),
      draft: null,
      heroHp: 1,
      answers: 32,
      misses: [
        { ...remembered, kind: "MEANING", eligibleAfter: 4 },
        ...Array.from({ length: 31 }, (_, index) => ({
          wordId: `word-${index}`,
          senseId: "sense",
          kind: "MEANING" as const,
          eligibleAfter: index + 5,
        })),
      ],
    });
    const question: SurvivalV4Question = {
      id: "q33",
      kind: "MEANING",
      wordId: "journey",
      wordVersion: 1,
      senseId: "meaning-journey",
      prompt: "journey",
      options: ["Nghĩa 2", "Nghĩa 1", "Nghĩa 3", "Nghĩa 4"],
      letters: [],
      solution: "Nghĩa 2",
      correctChoice: 0,
      meaning: "Nghĩa 2",
    };
    const { ref, invoke, write } = await seedRun({
      ...initial,
      turn: issueSurvivalV4Question(
        chooseSurvivalV4Action(initial.turn!, "ATTACK"),
        question.id,
      ),
      question,
    });
    const answers = ref.collection("answers");
    const batch = db.batch();
    const encounters = ref.parent.parent!.collection("vocabularyEncounters");
    const olderMiss = encounters.doc(hash(remembered));
    batch.set(olderMiss, {
      ...remembered,
      encounteredAt: new Date(2000),
      lastAnswerCorrect: true,
      encounterCount: 2,
    });
    const olderRun = ref.parent.doc("older-v4-journey");
    const reviewRun = ref.parent.doc("later-review-journey");
    for (const run of [olderRun, reviewRun]) batch.set(run, { status: "LOST" });
    batch.set(olderRun.collection("answers").doc("q1"), {
      ...remembered,
      wordVersion: 1,
      kind: "MEANING",
      correct: false,
      answeredAt: new Date(500),
    });
    const resolvedBefore = {
      wordId: "available",
      senseId: "meaning-available",
      wordVersion: 1,
      kind: "WORD",
    };
    batch.set(olderRun.collection("answers").doc("q2"), {
      ...resolvedBefore,
      correct: false,
      reviewState: "PENDING",
      answeredAt: new Date(550),
    });
    batch.set(reviewRun.collection("answers").doc("q1"), {
      ...resolvedBefore,
      correct: true,
      reviewState: "RESOLVED",
      answeredAt: new Date(900),
    });
    batch.set(answers.doc("q1"), {
      ...remembered,
      wordVersion: 1,
      correct: false,
      reviewState: "PENDING",
      answeredAt: new Date(1000),
    });
    batch.set(answers.doc("q10"), {
      ...remembered,
      wordVersion: 1,
      correct: true,
      answeredAt: new Date(2000),
    });
    await batch.commit();

    const payload = {
      ...write(initial.version, "last-answer"),
      questionId: question.id,
      choice: 1,
    };
    const lost = await invoke("answerSurvivalV4", payload);
    expect(lost).toMatchObject({ status: "LOST", answers: 33, heroHp: 0 });
    expect(await invoke("answerSurvivalV4", payload)).toEqual(lost);
    const run = (await ref.get()).data() as SurvivalV4Run;
    expect(run.misses).toHaveLength(32);
    expect(run.misses).not.toContainEqual(expect.objectContaining(remembered));
    expect((await answers.doc(question.id).get()).get("reviewState")).toBe(
      "PENDING",
    );
    expect((await answers.get()).size).toBe(3);
    const result = await invoke("getSurvivalV4Summary", { runId: ref.id });
    expect(result.words).toMatchObject([
      { ...remembered, correct: 1, incorrect: 1, needsReview: true },
      { wordId: "journey", correct: 0, incorrect: 1, needsReview: true },
    ]);

    const newMiss = encounters.doc(
      hash({ wordId: "journey", senseId: "meaning-journey" }),
    );
    expect((await newMiss.get()).data()).toMatchObject({
      survivalV4MissKind: "MEANING",
      encounterCount: 1,
    });
    const started = await invoke("startSurvivalV4", {
      commandId: "restart-after-overflow",
    });
    expect(
      await invoke("startSurvivalV4", { commandId: "restart-after-overflow" }),
    ).toEqual(started);
    expect((await olderMiss.get()).data()).toMatchObject({
      survivalV4MissKind: "MEANING",
      encounterCount: 2,
      lastAnswerCorrect: true,
    });
    expect(
      (
        await encounters
          .doc(hash({ wordId: "available", senseId: "meaning-available" }))
          .get()
      ).exists,
    ).toBe(false);
    const restarted = ref.parent.doc(started.id);
    expect((await restarted.get()).get("misses")).toEqual([
      { ...remembered, kind: "MEANING", eligibleAfter: 0 },
      {
        wordId: "journey",
        senseId: "meaning-journey",
        kind: "MEANING",
        eligibleAfter: 0,
      },
    ]);
    const upgraded = await invoke("chooseSurvivalV4Upgrade", {
      runId: started.id,
      expectedVersion: started.version,
      commandId: "upgrade-after-overflow",
      upgradeId: started.draft.options[0].id,
    });
    const battle = await invoke("beginSurvivalV4Encounter", {
      runId: started.id,
      expectedVersion: upgraded.version,
      commandId: "begin-after-overflow",
    });
    const issued = await invoke("chooseSurvivalV4Action", {
      runId: started.id,
      expectedVersion: battle.version,
      commandId: "review-after-overflow",
      action: "ATTACK",
    });
    const review = (await restarted.get()).get(
      "question",
    ) as SurvivalV4Question;
    expect(review).toMatchObject({ ...remembered, review: true });
    expect(review.kind).not.toBe("MEANING");
    await invoke("answerSurvivalV4", {
      runId: started.id,
      expectedVersion: issued.version,
      commandId: "resolve-after-overflow",
      questionId: review.id,
      choice: answerChoice(review),
    });
    expect((await olderMiss.get()).get("survivalV4MissKind")).toBeUndefined();
    expect((await olderMiss.get()).get("lastAnswerCorrect")).toBe(true);
    expect((await newMiss.get()).get("survivalV4MissKind")).toBe("MEANING");
    expect(await invoke("getSurvivalV4Summary", { runId: ref.id })).toEqual(
      result,
    );
  },
  60_000,
);

it.skipIf(!callableRoot)(
  "keeps answer counts and separates pending from resolved review in a lost journey",
  async () => {
    const initial: SurvivalV4Run = {
      ...newSurvivalV4Run("summary-journey", "seed"),
      status: "LOST",
      heroHp: 0,
      draft: null,
      answers: 3,
      correct: 1,
      misses: [
        {
          wordId: "journey",
          senseId: "meaning-journey",
          kind: "MEANING",
          eligibleAfter: 5,
        },
      ],
    };
    const { ref, invoke } = await seedRun(initial);
    const batch = db.batch();
    batch.update(db.doc("words/journey/versions/1"), {
      meanings: [
        { id: "other-meaning", text: "Nghĩa khác", example: "Another sense." },
        { id: "meaning-journey", text: "Nghĩa 2", example: " A journey. " },
      ],
    });
    batch.set(db.doc("words/journey/versions/2"), {
      spelling: "journey",
      meanings: [
        {
          id: "meaning-journey",
          text: "Nghĩa mới",
          example: "A later example.",
        },
      ],
    });
    for (const [questionId, wordId, correct, reviewState] of [
      ["q2", "book", false, "PENDING"],
      ["q3", "journey", false, undefined],
      ["q10", "book", true, "RESOLVED"],
    ] as const) {
      batch.set(ref.collection("answers").doc(questionId), {
        wordId,
        wordVersion: 1,
        senseId: `meaning-${wordId}`,
        correct,
        answeredAt: new Date(1000),
        ...(reviewState && { reviewState }),
      });
    }
    await batch.commit();
    const input = { runId: initial.id };
    const result = await invoke("getSurvivalV4Summary", input);
    expect(result.bossDefeated).toBe(false);
    expect(result.words).toEqual([
      {
        wordId: "book",
        spelling: "book",
        senseId: "meaning-book",
        meaning: "Nghĩa 1",
        example: "A book.",
        correct: 1,
        incorrect: 1,
        needsReview: false,
      },
      {
        wordId: "journey",
        spelling: "journey",
        senseId: "meaning-journey",
        meaning: "Nghĩa 2",
        example: "A journey.",
        correct: 0,
        incorrect: 1,
        needsReview: true,
      },
    ]);
    expect(await invoke("getSurvivalV4Summary", input)).toEqual(result);
    await ref.update({ misses: [] });
    const resolved = await invoke("getSurvivalV4Summary", input);
    expect(
      resolved.words.map((word: { needsReview: boolean }) => word.needsReview),
    ).toEqual([false, false]);
  },
  60_000,
);

it.skipIf(!callableRoot)("refills Endless with applicable exact lookups and adapts from topic recall evidence", async () => {
  await seedV4Fixture();
  const account = await learner();
  const actor = { uid: account.uid, contentAdmin: false, authTime: 0 };
  const owner = db.doc("users/" + account.uid);
  const release = db.doc("dictionaryReleases/test-release");
  const start = await request(
    "startSurvivalV4",
    {
      commandId: randomUUID(),
      mode: "ENDLESS",
    },
    account.idToken,
  );
  expect(start.error).toBeUndefined();
  const runId = start.result.id;
  const packet = owner
    .collection("survivalV4Runs")
    .doc(runId)
    .collection("vocabulary")
    .doc("discovery");
  const topicProgress = owner.collection("topicProgress").doc("travel");
  await Promise.all([
    db
      .doc("config/dictionary")
      .update({ learningCatalogReleaseId: release.id }),
    release.update({
      hasLearningCatalog: true,
      localKalaTopicEdition: "full-test",
    }),
    release
      .collection("localTopicCatalogs")
      .doc("full-test")
      .collection("learningTopics")
      .doc("travel")
      .set({ title: "Du lịch", position: 0 }),
    owner.set({ englishLevel: { cefrLevel: "A2" } }, { merge: true }),
    owner
      .collection("vocabularyEncounters")
      .doc("book")
      .set({ wordId: "book", senseId: "meaning-book" }),
    owner
      .collection("topicMeanings")
      .doc("meaning-reservation")
      .set({ learnedAt: new Date().toISOString() }),
  ]);
  const recommend = vi.fn();
  const originalFetch = globalThis.fetch;
  vi.stubEnv("FUNCTIONS_EMULATOR", "true");
  vi.stubEnv("FALLEN_KALA_RECOMMENDER_PORT", "8786");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    const address = String(url);
    if (!address.startsWith("http://127.0.0.1:8786/"))
      return originalFetch(url, options);
    const body = JSON.parse(String(options?.body));
    if (address.endsWith("/recommend")) {
      recommend(body);
      return Response.json({
        indexSize: wordIds.length,
        support: { travel: 1 },
        groups: [
          {
            topicId: "travel",
            support: 1,
            scores: {
              "meaning-journey": 0.9,
              "meaning-station": 0.8,
              "meaning-reservation": 0.7,
            },
          },
        ],
      });
    }
    return Response.json(
      body.meaningIds.map((meaningId: string) => {
        const spelling = meaningId.slice("meaning-".length);
        return {
          meaningId,
          spelling,
          cefr: spelling === "station" ? "A1" : "A2",
          topicIds: [spelling === "arrival" ? "different-topic" : "travel"],
        };
      }),
    );
  });
  try {
    const input = { runId, interestTopicIds: ["travel"], cefrLevel: "A1" };
    const recentQueries = ["ticket", "arrival", "book"];
    const rankedWords = async () => {
      const data = (await packet.get()).data();
      return data?.items.map((item: { wordId: string }) => item.wordId);
    };
    expect(
      await survivalV4Handlers.prepareDiscovery(actor, {
        ...input,
        recentQueries,
      }),
    ).toEqual({ ready: 3 });
    expect(recommend).toHaveBeenLastCalledWith(
      expect.objectContaining({ queries: recentQueries }),
    );
    expect(await rankedWords()).toEqual(["ticket", "journey", "station"]);

    await packet.delete();
    const today = dayKey();
    await topicProgress.set({
      lastActivityDay: today,
      reviews: ["first", "second", "third"].map((meaningId, index) => ({
        meaningId,
        cefr: "A2",
        day: addDays(today, -index),
        remembered: false,
      })),
    });
    expect(
      await survivalV4Handlers.prepareDiscovery(actor, {
        ...input,
        recentQueries,
      }),
    ).toEqual({ ready: 3 });
    expect(await rankedWords()).toEqual(["station", "ticket", "journey"]);

    await packet.delete();
    expect(await survivalV4Handlers.prepareDiscovery(actor, input)).toEqual({
      ready: 2,
    });
    expect(recommend).toHaveBeenLastCalledWith(
      expect.objectContaining({ queries: [] }),
    );
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
