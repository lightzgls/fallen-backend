import type {
  SurvivalV4Question,
  SurvivalV4WordRef,
} from "./survival-v4-questions.js";
import { survivalV4SenseKey } from "./survival-v4-questions.js";

export interface SurvivalV4Discovery {
  revision: number;
  releaseId: string;
  items: SurvivalV4WordRef[];
  used: string[];
  retryAfter: number;
}

export function remainingDiscovery(packet?: SurvivalV4Discovery) {
  const used = new Set(packet?.used ?? []);
  return (packet?.items ?? []).filter(
    (item) => !used.has(survivalV4SenseKey(item)),
  );
}

export function refillDiscovery(
  packet: SurvivalV4Discovery | undefined,
  releaseId: string,
  incoming: SurvivalV4WordRef[],
): SurvivalV4Discovery {
  const items = new Map(
    remainingDiscovery(packet).map((item) => [survivalV4SenseKey(item), item]),
  );
  const words = new Set([...items.values()].map((item) => item.wordId));
  for (const item of incoming) {
    if (words.has(item.wordId) || items.size >= 30) continue;
    items.set(survivalV4SenseKey(item), item);
    words.add(item.wordId);
  }
  return {
    revision: (packet?.revision ?? 0) + 1,
    releaseId,
    items: [...items.values()],
    used: [],
    retryAfter: 0,
  };
}

export function consumeDiscovery(
  packet: SurvivalV4Discovery,
  question: SurvivalV4Question,
): SurvivalV4Discovery {
  const keys = new Set(packet.items.map(survivalV4SenseKey));
  const answered = (question.vocabulary ?? [question]).filter(
    (item) =>
      keys.has(survivalV4SenseKey(item)) &&
      ("primary" in item ? item.primary : true),
  );
  if (!answered.some((item) => !packet.used.includes(survivalV4SenseKey(item))))
    return packet;
  return {
    ...packet,
    revision: packet.revision + 1,
    used: [...new Set([...packet.used, ...answered.map(survivalV4SenseKey)])],
  };
}
