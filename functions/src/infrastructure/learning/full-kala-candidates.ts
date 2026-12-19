import type { TopicCandidate } from "../../contracts/learning/topic-catalog.js";
import { normalizeKey } from "../../domain/dictionary/search-key.js";
import { hash } from "../../shared/values.js";
import { db } from "../firebase/runtime.js";
import { readKalaLabels } from "./recent-kala-search.js";

export async function readFullKalaCandidates(
  releaseId: string,
  meaningIds: string[],
): Promise<TopicCandidate[]> {
  const ids = [...new Set(meaningIds)];
  if (!ids.length) return [];
  const matches = await readKalaLabels(ids);
  const keys = [
    ...new Set(matches.map(({ spelling }) => normalizeKey(spelling))),
  ];
  const release = db.collection("dictionaryReleases").doc(releaseId);
  const canonical = new Map<string, string>();
  for (let start = 0; start < keys.length; start += 200) {
    const chunk = keys.slice(start, start + 200);
    const docs = await db.getAll(
      ...chunk.map((key) => release.collection("keys").doc(hash(key))),
      { fieldMask: ["wordId"] },
    );
    docs.forEach((doc, i) => {
      const id = doc.get("wordId");
      if (typeof id === "string") canonical.set(chunk[i], id);
    });
  }
  return matches.flatMap(({ meaningId, spelling, topicIds, cefr }) => {
    const wordId = canonical.get(normalizeKey(spelling));
    return wordId
      ? [
          {
            wordId,
            meaningId,
            topicIds,
            cefr,
            scores: Object.fromEntries(topicIds.map((topicId) => [topicId, 1])),
          },
        ]
      : [];
  });
}
