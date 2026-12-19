import type { SourceWord } from "./dictionary/source.js";
import { normalizeAnswer } from "./game-rules.js";
import {
  eligibleSurvivalWords,
  makeSurvivalQuestion,
  safeWordHint,
  survivalChallenge,
  survivalLabel,
  survivalWords,
  type SurvivalWord,
} from "./survival-questions.js";
import { fail } from "../shared/errors.js";
import { hash } from "../shared/values.js";

const questionGroups = [
  ["MEANING"],
  ["WORD", "SPELLING"],
  ["BLANK", "SYNONYM"],
  ["LISTEN"],
] as const;
type Kind = (typeof questionGroups)[number][number];
export type SurvivalV4VocabularyBand = "REVIEW" | "NEW" | "REINFORCE";

function weightedOrder<T>(
  remaining: { value: T; weight: number }[],
  entropyFor: (count: number) => string,
) {
  const order: { value: T; entropy: string }[] = [];
  while (remaining.length) {
    const total = remaining.reduce((sum, item) => sum + item.weight, 0);
    const entropy = entropyFor(remaining.length);
    let roll = parseInt(entropy.slice(0, 8), 16) % total;
    const index = remaining.findIndex(({ weight }) => (roll -= weight) < 0);
    const [{ value }] = remaining.splice(index, 1);
    order.push({ value, entropy });
  }
  return order;
}

export function survivalV4QuestionKinds(
  seed: string,
  sequence: number,
  wins: number,
): Kind[] {
  const weights =
    wins < 3
      ? [55, 15, 20, 10]
      : wins < 9
        ? [35, 25, 25, 15]
        : [25, 30, 30, 15];
  return weightedOrder(
    questionGroups.map((value, index) => ({ value, weight: weights[index] })),
    (group) => hash({ seed, sequence, group }),
  ).flatMap(({ value, entropy }): Kind[] =>
    parseInt(entropy.slice(8, 16), 16) % 2 === 1
      ? [...value].reverse()
      : [...value],
  );
}

export function survivalV4VocabularyBands(
  seed: string,
  sequence: number,
): SurvivalV4VocabularyBand[] {
  return weightedOrder<SurvivalV4VocabularyBand>(
    [
      { value: "REVIEW", weight: 50 },
      { value: "NEW", weight: 30 },
      { value: "REINFORCE", weight: 20 },
    ],
    (band) => hash({ seed, sequence, band }),
  ).map(({ value }) => value);
}

export interface QuestionBag {
  openingWins: number;
  answered: Kind[];
  last: Kind;
}

export function questionOrder(
  seed: string,
  sequence: number,
  wins: number,
  bag?: QuestionBag,
) {
  const stage = bag?.answered.length ? bag.openingWins : wins;
  const counts: Record<Kind, number> = {
    MEANING: stage < 3 ? 3 : stage < 9 ? 2 : 1,
    WORD: stage < 9 ? 2 : 1,
    SYNONYM: stage < 3 ? 1 : stage < 9 ? 2 : 3,
    BLANK: stage < 9 ? 2 : 3,
    LISTEN: 2,
    SPELLING: 2,
  };
  for (const kind of bag?.answered ?? []) counts[kind]--;
  return survivalV4QuestionKinds(seed, sequence, stage).sort(
    (a, b) =>
      Number(counts[b] > 0) - Number(counts[a] > 0) ||
      Number(a === bag?.last) - Number(b === bag?.last) ||
      counts[b] - counts[a],
  );
}

export function recordKind(
  bag: QuestionBag | undefined,
  kind: Kind,
  wins: number,
): QuestionBag {
  const answered = [...(bag?.answered ?? []), kind];
  return {
    openingWins: bag?.answered.length ? bag.openingWins : wins,
    answered: answered.length === 12 ? [] : answered,
    last: kind,
  };
}

export interface SurvivalV4Vocabulary {
  words: SourceWord[];
  synonyms?: Map<string, string[]>;
  speech?: Map<string, string>;
  bands?: ReadonlyMap<string, SurvivalV4VocabularyBand>;
  discoveryKeys?: ReadonlySet<string>;
}

export interface SurvivalV4Question {
  id: string;
  kind: Kind;
  prompt: string;
  options: string[];
  letters: string[];
  wordId: string;
  wordVersion: number;
  senseId: string;
  solution: string;
  meaning: string;
  correctChoice: number;
  audioText?: string;
  clue?: string;
  review?: true;
  explanation?: SurvivalV4Explanation;
  vocabulary?: SurvivalV4WordRef[];
}

export interface SurvivalV4WordRef {
  wordId: string;
  wordVersion: number;
  senseId: string;
  primary: boolean;
}

export interface SurvivalV4Explanation {
  spelling: string;
  phonetic?: string;
  example?: string;
  exampleTranslation?: string;
}

export interface SurvivalV4Miss {
  wordId: string;
  senseId: string;
  kind: Kind;
  eligibleAfter: number;
}

export const survivalV4SenseKey = (
  entry: Pick<SurvivalV4Miss, "wordId" | "senseId">,
) => JSON.stringify([entry.wordId, entry.senseId]);

function pronunciationKey(value: unknown) {
  return typeof value === "string"
    ? value.normalize("NFC").replace(/[/[\]\s]/g, "")
    : "";
}

export function nextSurvivalV4Question(
  vocabulary: SurvivalV4Vocabulary,
  seed: string,
  sequence: number,
  wins: number,
  recent: string[],
  misses: SurvivalV4Miss[] = [],
  balanced = false,
  order?: Kind[],
): SurvivalV4Question {
  const { words, synonyms, speech, bands } = vocabulary;
  const sources = new Map<string, SourceWord & { senseId: string }>();
  for (const source of words) {
    const senses = Array.isArray(source.word.meanings)
      ? source.word.meanings
      : [];
    const sense = source.entry?.focusMeaningId
      ? senses.find((item) => item?.id === source.entry?.focusMeaningId)
      : senses[0];
    if (typeof sense?.id !== "string") continue;
    const key = survivalV4SenseKey({
      wordId: source.wordId,
      senseId: sense.id,
    });
    sources.set(key, { ...source, senseId: sense.id });
  }
  const bank = survivalWords(
    [...sources].map(([key, source]) => ({ ...source, wordId: key })),
    synonyms,
    new Set(
      [...sources].flatMap(([key, source]) =>
        speech?.has(source.wordId) ? [key] : [],
      ),
    ),
  );
  const eligible = new Set(eligibleSurvivalWords(bank));
  if (!bank.length) {
    fail("EMPTY_SOURCE", "Hãy học thêm từ để có đủ câu hỏi hợp lệ.");
  }
  const offset = sequence % bank.length;
  const rotated = [...bank.slice(offset), ...bank.slice(0, offset)];
  const seenRecently = new Set(recent);
  const isRecent = (word: SurvivalWord) =>
    seenRecently.has(sources.get(word.id)!.wordId);
  const fresh = rotated.filter((word) => !isRecent(word));
  const repeated = rotated.filter(isRecent);
  const bandOrder = survivalV4VocabularyBands(seed, sequence);
  const id = `q${sequence + 1}`;
  const attempts = survivalV4QuestionKinds(seed, sequence, wins);
  const byId = new Map(bank.map((word) => [word.id, word]));
  const blankCounts = new Map<string, number>();
  for (const { blank } of bank) {
    if (blank) {
      const key = normalizeAnswer(blank);
      blankCounts.set(key, (blankCounts.get(key) ?? 0) + 1);
    }
  }

  function prepare(
    word: SurvivalWord,
    kind: Kind,
    reviewing = false,
  ): SurvivalV4Question | null {
    if (kind !== "SPELLING" && !eligible.has(word.id)) return null;
    if (
      kind === "BLANK" &&
      (!word.blank || blankCounts.get(normalizeAnswer(word.blank)) !== 1)
    )
      return null;
    const source = sources.get(word.id)!;
    const audioText =
      kind === "LISTEN" ? speech?.get(source.wordId) : undefined;
    if (kind === "LISTEN" && !audioText) return null;
    const senses: { text?: unknown; example?: unknown }[] =
      source.word.meanings;
    let clue: string | undefined;
    if (senses.length > 1) {
      if (kind === "LISTEN" && reviewing) return null;
      if (kind === "MEANING" || kind === "BLANK") {
        if (!word.example) return null;
        const example = normalizeAnswer(word.example);
        const matchingExamples = senses.filter(
          (sense) =>
            typeof sense?.example === "string" &&
            normalizeAnswer(sense.example) === example,
        );
        if (matchingExamples.length !== 1) return null;
        if (kind === "MEANING") clue = word.example;
      } else {
        const meaning = normalizeAnswer(word.meaning);
        const matchingGlosses = senses.filter(
          (sense) =>
            typeof sense?.text === "string" &&
            normalizeAnswer(sense.text) === meaning,
        );
        if (matchingGlosses.length !== 1) return null;
      }
    }
    const direction = kind === "MEANING" ? "MEANING" : "WORD";
    const phonetic = source.word.phonetic;
    const pronunciation = audioText ? pronunciationKey(phonetic) : "";
    let optionBank = bank;
    if (kind === "SYNONYM") {
      if (!word.synonyms?.length) return null;
      const linkedSenses = new Set(word.synonyms);
      const excludedWords = new Set([source.wordId]);
      for (const key of linkedSenses) {
        const linked = sources.get(key);
        if (linked) excludedWords.add(linked.wordId);
      }
      optionBank = bank.filter(
        (candidate) =>
          candidate.id === word.id ||
          linkedSenses.has(candidate.id) ||
          !excludedWords.has(sources.get(candidate.id)!.wordId),
      );
    } else if (pronunciation) {
      optionBank = bank.filter(
        (candidate) =>
          candidate.id === word.id ||
          pronunciationKey(sources.get(candidate.id)!.word.phonetic) !==
            pronunciation,
      );
    }
    const base = makeSurvivalQuestion(id, word, direction, optionBank, seed);
    if (kind !== "SPELLING" && base.options.length !== 4) return null;
    const question =
      kind === "MEANING" || kind === "WORD"
        ? base
        : survivalChallenge(base, word, kind, optionBank);
    if (!question) return null;
    const answer = byId.get(question.solution ?? word.id)!;
    const prompt = {
      MEANING: word.spelling,
      WORD: safeWordHint(word),
      BLANK: word.blank,
      SPELLING: safeWordHint(word),
      SYNONYM: `${word.spelling} · ${word.meaning}`,
      LISTEN: "",
    }[kind];
    if (prompt === undefined) return null;
    if (kind === "SYNONYM" && !safeWordHint({ ...answer, meaning: prompt }))
      return null;
    const sense = source.word.meanings.find(
      (item: { id?: string }) => item?.id === source.senseId,
    );
    const example = sense?.example;
    const translation = sense?.exampleTranslation;
    const main = new Set([word.id, answer.id]);
    const vocabulary = [
      ...new Set([word.id, answer.id, ...question.options]),
    ].map((key) => {
      const item = sources.get(key)!;
      return {
        wordId: item.wordId,
        wordVersion: item.wordVersion,
        senseId: item.senseId,
        primary: main.has(key),
      };
    });
    return {
      id,
      kind,
      prompt,
      options:
        kind === "SPELLING"
          ? []
          : question.options.map((key) =>
              survivalLabel(byId.get(key)!, direction),
            ),
      letters: question.letters ?? [],
      wordId: source.wordId,
      wordVersion: source.wordVersion,
      senseId: source.senseId,
      solution: survivalLabel(answer, direction),
      meaning: word.meaning,
      correctChoice: question.options.indexOf(answer.id),
      vocabulary,
      explanation: {
        spelling: word.spelling,
        ...(typeof phonetic === "string" && phonetic.trim()
          ? { phonetic: phonetic.trim() }
          : {}),
        ...(typeof example === "string" && example.trim()
          ? {
              example: example.trim(),
              ...(typeof translation === "string" && translation.trim()
                ? { exampleTranslation: translation.trim() }
                : {}),
            }
          : {}),
      },
      ...(audioText ? { audioText } : {}),
      ...(clue ? { clue } : {}),
    };
  }

  if (order) {
    const due = new Map(
      misses
        .filter((m) => sequence >= m.eligibleAfter)
        .map((m) => [survivalV4SenseKey(m), m]),
    );
    const rank = (word: SurvivalWord) => {
      const band = bands?.get(word.id) ?? "NEW";
      if (!balanced && due.has(word.id)) return -1;
      return (
        bandOrder.indexOf(band) * 2 +
        (due.has(word.id) || vocabulary.discoveryKeys?.has(word.id) ? 0 : 1)
      );
    };
    const candidates = [fresh, repeated].flatMap((group) =>
      group.sort((a, b) => rank(a) - rank(b)),
    );
    for (const kind of order) {
      for (const word of candidates) {
        const miss = due.get(word.id);
        if (miss?.kind === kind) continue;
        const result = prepare(word, kind, !!miss);
        if (result) return miss ? { ...result, review: true } : result;
      }
      for (const word of candidates) {
        const miss = due.get(word.id);
        if (!miss) continue;
        const result = prepare(word, kind);
        if (result)
          return sequence >= miss.eligibleAfter + 3
            ? { ...result, review: true }
            : result;
      }
    }
  }

  function reviewQuestion(candidates = bank): SurvivalV4Question | undefined {
    for (const miss of misses) {
      if (sequence < miss.eligibleAfter) continue;
      const target = byId.get(survivalV4SenseKey(miss));
      if (!target || !candidates.includes(target)) continue;
      for (const kind of attempts) {
        if (kind === miss.kind) continue;
        const question = prepare(target, kind, true);
        if (question) return { ...question, review: true };
      }
      if (sequence >= miss.eligibleAfter + 3) {
        const question = prepare(target, miss.kind, true);
        if (question) return { ...question, review: true };
      }
    }
    return undefined;
  }
  if (balanced) {
    for (const candidates of [fresh, repeated]) {
      for (const band of bandOrder) {
        if (band === "REVIEW") {
          const review = reviewQuestion(candidates);
          if (review) return review;
        }
        const group = candidates.filter(
          (word) => (bands?.get(word.id) ?? "NEW") === band,
        );
        const keys = vocabulary.discoveryKeys;
        const pools =
          band === "NEW" && keys?.size
            ? [
                group.filter((word) => keys.has(word.id)),
                group.filter((word) => !keys.has(word.id)),
              ]
            : [group];
        for (const pool of pools) {
          for (const kind of attempts) {
            for (const word of pool) {
              const question = prepare(word, kind);
              if (question) return question;
            }
          }
        }
      }
    }
    return fail("EMPTY_SOURCE", "Chưa có câu hỏi phù hợp với lịch sử học.");
  }
  const review = reviewQuestion();
  if (review) return review;
  for (const candidates of [fresh, repeated]) {
    const ordered = bandOrder.flatMap((band) =>
      candidates.filter((word) => (bands?.get(word.id) ?? "NEW") === band),
    );
    for (const kind of attempts) {
      for (const word of ordered) {
        const question = prepare(word, kind);
        if (question) return question;
      }
    }
  }
  return fail("EMPTY_SOURCE", "Chưa có câu hỏi phù hợp với lịch sử học.");
}

export function gradeSurvivalV4Question(
  question: SurvivalV4Question,
  choice: number | string,
) {
  if (question.kind === "SPELLING") {
    if (
      typeof choice !== "string" ||
      [...choice.toLowerCase()].sort().join("") !==
        [...question.letters].sort().join("")
    )
      fail("VALIDATION_FAILED");
    return choice.toLowerCase() === question.solution.toLowerCase();
  }
  if (typeof choice !== "number" || !question.options[choice]) {
    fail("VALIDATION_FAILED");
  }
  return choice === question.correctChoice;
}
