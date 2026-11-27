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
  const config = (await db.doc("config/dictionary").get()).data();
  if (config?.activeReleaseId === original.releaseId) {
    const reference = original.sources[0];
    await publishDictionaryManifest(
      {
        ...original,
        releaseId,
        words: [
          ...original.words,
          ...extra.map(([spelling, text, partOfSpeech]) => ({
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
          })),
        ],
      },
      config.version,
      "demo-survival-publish-v1",
    );
  } else if (config?.activeReleaseId !== releaseId) {
    return;
  }

  const wordSetId = "survival-travel";
  const revisionId = "survival-travel-v1";
  const deck = db.doc(`systemDecks/${wordSetId}`);
  const revision = deck.collection("revisions").doc(revisionId);
  const words = [
    ...original.words.map((word) => word.wordId),
    ...extra.map(([word]) => word),
  ];
  const metadata = {
    name: "Hành trình dài",
    topic: "Du lịch",
    description: "30 từ về lên đường, đổi chuyến và đến nơi.",
  };
  await db.runTransaction(async (tx) => {
    if ((await tx.get(deck)).exists) return;
    const now = Timestamp.now();
    tx.create(deck, {
      id: wordSetId,
      ...metadata,
      active: true,
      version: 1,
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
    for (const [position, wordId] of words.entries())
      tx.create(revision.collection("words").doc(wordId), {
        wordSetId,
        revisionId,
        wordId,
        wordVersion: 1,
        position,
        focusMeaningId: `${wordId}-meaning`,
      });
  });
}
