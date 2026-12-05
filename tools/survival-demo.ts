import { Timestamp } from "firebase-admin/firestore";
import { db } from "../functions/src/shared/core.js";
import {
  publishDictionaryManifest,
  type DictionaryManifest,
} from "./dictionary/publish.js";

const extra = [
  ["aisle", "lối đi giữa các hàng ghế", "noun"],
  ["board", "lên phương tiện", "verb"],
  ["carriage", "toa tàu", "noun"],
  ["delay", "sự chậm trễ", "noun"],
  ["destination", "điểm đến", "noun"],
  ["fare", "giá vé", "noun"],
  ["gate", "cổng lên máy bay", "noun"],
  ["itinerary", "lịch trình", "noun"],
  ["map", "bản đồ", "noun"],
  ["passenger", "hành khách", "noun"],
  ["passport", "hộ chiếu", "noun"],
  ["refund", "hoàn tiền", "verb"],
  ["route", "tuyến đường", "noun"],
  ["seat", "chỗ ngồi", "noun"],
  ["suitcase", "va li", "noun"],
  ["timetable", "bảng giờ chạy", "noun"],
  ["transfer", "đổi chuyến", "verb"],
  ["visa", "thị thực", "noun"],
] as const;

export async function seedSurvivalDeck(original: DictionaryManifest) {
  const releaseId = "demo-survival-v1";
  const challengeRelease = "demo-survival-v2";
  const config = (await db.doc("config/dictionary").get()).data();
  const reference = original.sources[0];
  const extras = extra.map(([spelling, text, partOfSpeech]) => ({
    wordId: spelling,
    version: 1,
    spelling,
    otherSpellings: [],
    meanings: [{ id: `${spelling}-meaning`, text, partOfSpeech }],
    dictionaryRefs: [
      {
        sourceId: reference.sourceId,
        sourceEntryId: spelling,
        sourceVersion: reference.version,
      },
    ],
    active: true,
    listenAllowed: true,
  }));
  const words = [...original.words, ...extras];
  if (config?.activeReleaseId === original.releaseId) {
    await publishDictionaryManifest(
      { ...original, releaseId, words },
      config.version,
      "demo-survival-publish-v1",
    );
  } else if (
    config?.activeReleaseId !== releaseId &&
    config?.activeReleaseId !== challengeRelease
  ) {
    return;
  }

  await publishDeck(words, "survival-travel-v1");
  const samples = new Map([
    [
      "passport",
      [
        "Keep your passport in your bag.",
        "Hãy giữ hộ chiếu trong túi của bạn.",
      ],
    ],
    [
      "itinerary",
      [
        "Check the itinerary before you leave.",
        "Hãy kiểm tra lịch trình trước khi khởi hành.",
      ],
    ],
  ]);
  const updatedWords = words.map((word) => {
    const sample = samples.get(word.wordId);
    if (!sample) return word;
    const [example, exampleTranslation] = sample;
    return {
      ...word,
      version: 2,
      meanings: [{ ...word.meanings[0], example, exampleTranslation }],
    };
  });
  const suitcase = extras.find((word) => word.wordId === "suitcase")!;
  const caseWord = {
    ...suitcase,
    wordId: "travel-case",
    spelling: "travel case",
    meanings: [
      {
        id: "travel-case-meaning",
        text: "va li đựng đồ đi xa",
        partOfSpeech: "noun",
      },
    ],
    dictionaryRefs: [
      { ...suitcase.dictionaryRefs[0], sourceEntryId: "travel-case" },
    ],
  };
  const challengeWords = [...updatedWords, caseWord];
  const latest = (await db.doc("config/dictionary").get()).data();
  if (latest?.activeReleaseId === releaseId) {
    await publishDictionaryManifest(
      {
        ...original,
        releaseId: challengeRelease,
        words: challengeWords,
        connections: [
          {
            sourceWordId: suitcase.wordId,
            sourceWordVersion: 1,
            sourceMeaningId: suitcase.meanings[0].id,
            targetWordId: caseWord.wordId,
            targetWordVersion: 1,
            targetMeaningId: caseWord.meanings[0].id,
            type: "SYNONYM",
            dictionaryRefs: suitcase.dictionaryRefs,
          },
        ],
      },
      latest.version,
      "demo-survival-publish-v2",
    );
  }
  await publishDeck(challengeWords, "survival-travel-v2");
}

async function publishDeck(
  words: DictionaryManifest["words"],
  revisionId: string,
) {
  const wordSetId = "survival-travel";
  const deck = db.doc(`systemDecks/${wordSetId}`);
  const revision = deck.collection("revisions").doc(revisionId);
  const metadata = {
    name: "Hành trình dài",
    topic: "Du lịch",
    description: `${words.length} từ về lên đường, đổi chuyến và đến nơi.`,
  };
  await db.runTransaction(async (tx) => {
    const [existing, published] = await tx.getAll(deck, revision);
    if (published.exists) return;
    const now = Timestamp.now();
    tx.set(deck, {
      id: wordSetId,
      ...metadata,
      active: true,
      version: (existing.data()?.version ?? 0) + 1,
      publishedRevisionId: revisionId,
      wordCount: words.length,
    });
    tx.create(revision, {
      id: revisionId,
      wordSetId,
      ...metadata,
      state: "PUBLISHED",
      version: 1,
      createdBy: "demo-admin",
      createdAt: now,
      publishedAt: now,
    });
    for (const [position, word] of words.entries()) {
      const wordId = word.wordId;
      tx.create(revision.collection("words").doc(wordId), {
        wordSetId,
        revisionId,
        wordId,
        wordVersion: word.version,
        position,
        focusMeaningId: word.meanings[0].id,
      });
    }
  });
}
