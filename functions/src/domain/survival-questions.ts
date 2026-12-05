import type { SourceWord } from "./dictionary/source.js";
import { normalizeAnswer } from "./game-rules.js";
import { hash } from "../shared/values.js";

export interface SurvivalWord {
  id: string;
  senseId?: string;
  spelling: string;
  meaning: string;
  spellings: string[];
  meanings: string[];
  example?: string;
  blank?: string;
  listen?: boolean;
  synonyms?: string[];
}

export type SurvivalDirection = "MEANING" | "WORD";
export type SurvivalChallenge = "BLANK" | "LISTEN" | "SPELLING" | "SYNONYM";
export type SurvivalMode = "MIXED" | "MIXED_WITH_AUDIO";
export interface SurvivalQuestion {
  id: string;
  wordId: string;
  direction: SurvivalDirection;
  options: string[];
  challenge?: SurvivalChallenge;
  solution?: string;
  letters?: string[];
}

function labels(values: unknown[]): string[] {
  return [
    ...new Set(
      values.flatMap((value) => {
        if (typeof value !== "string") return [];
        const label = normalizeAnswer(value);
        return label ? [label] : [];
      }),
    ),
  ];
}

export function survivalWords(
  source: SourceWord[],
  synonyms?: Map<string, string[]>,
  listenable?: Set<string>,
): SurvivalWord[] {
  return source.flatMap(({ wordId, word, entry }) => {
    const spelling =
      typeof word.spelling === "string" ? word.spelling.trim() : "";
    const senses = Array.isArray(word.meanings) ? word.meanings : [];
    const focus = senses.find((sense) => sense?.id === entry?.focusMeaningId);
    const sense = focus ?? senses[0];
    const meaning = sense?.text;
    if (!spelling || typeof meaning !== "string" || !meaning.trim()) return [];
    const example =
      typeof sense?.example === "string" && sense.example.length <= 150
        ? sense.example.trim()
        : undefined;
    const blank = gap(example, spelling);
    const links = synonyms?.get(wordId);
    return [
      {
        id: wordId,
        ...(typeof sense.id === "string" && { senseId: sense.id }),
        spelling,
        meaning: meaning.trim(),
        spellings: labels([
          spelling,
          ...(Array.isArray(word.otherSpellings) ? word.otherSpellings : []),
        ]),
        meanings: labels(senses.map((sense) => sense?.text)),
        ...(example ? { example } : {}),
        ...(blank ? { blank } : {}),
        ...(listenable?.has(wordId) ? { listen: true } : {}),
        ...(links?.length ? { synonyms: links } : {}),
      },
    ];
  });
}

function gap(example: unknown, spelling: string) {
  if (
    typeof example !== "string" ||
    example.length > 150 ||
    !/^[a-z]+(?:[ -][a-z]+)*$/i.test(spelling)
  )
    return;
  const match = new RegExp(`\\b${spelling}\\b`, "gi");
  if ([...example.matchAll(match)].length === 1)
    return example.replace(match, "___");
}

function spellingTiles(word: string) {
  if (!/^[a-z]{3,12}$/i.test(word)) return null;
  const text = word.toLowerCase();
  const sorted = [...text].sort();
  if (sorted.join("") !== text) return sorted;
  const rotated = [...sorted.slice(1), sorted[0]];
  return rotated.join("") !== text ? rotated : null;
}

export function safeWordHint(word: SurvivalWord): string | undefined {
  const tokens = (value: string) =>
    value
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu)
      ?.join(" ") ?? "";
  const answer = tokens(word.spelling);
  return answer && !` ${tokens(word.meaning)} `.includes(` ${answer} `)
    ? word.meaning
    : undefined;
}

export function survivalChallenge(
  question: SurvivalQuestion,
  word: SurvivalWord,
  kind: SurvivalChallenge,
  bank: SurvivalWord[],
): SurvivalQuestion | undefined {
  if (kind === "BLANK" && word.blank) return { ...question, challenge: kind };
  if ((kind === "LISTEN" || kind === "SPELLING") && !safeWordHint(word)) return;
  if (kind === "LISTEN" && word.listen) return { ...question, challenge: kind };
  if (kind === "SPELLING") {
    const letters = spellingTiles(word.spelling);
    if (letters) return { ...question, challenge: kind, letters };
  }
  if (kind === "SYNONYM" && word.synonyms?.length) {
    const synonym = bank.find((candidate) =>
      word.synonyms?.includes(candidate.id),
    );
    if (!synonym) return;
    const excluded = new Set([word.id, ...(word.synonyms ?? [])]);
    const candidates = distractors(
      synonym,
      bank.filter((candidate) => !excluded.has(candidate.id)),
    );
    if (candidates.length !== 3) return;
    candidates.splice(question.options.indexOf(word.id), 0, synonym.id);
    return {
      ...question,
      challenge: kind,
      options: candidates,
      solution: synonym.id,
    };
  }
}

export function supportsChallenge(word: SurvivalWord, kind: SurvivalChallenge) {
  switch (kind) {
    case "BLANK":
      return Boolean(word.blank);
    case "LISTEN":
      return word.listen === true && !!safeWordHint(word);
    case "SPELLING":
      return !!spellingTiles(word.spelling) && !!safeWordHint(word);
    case "SYNONYM":
      return Boolean(word.synonyms?.length);
  }
}

function distractors(word: SurvivalWord, bank: SurvivalWord[]): string[] {
  const options: string[] = [];
  const meanings = new Set(word.meanings);
  const spellings = new Set(word.spellings);
  for (const candidate of bank) {
    if (
      candidate.meanings.some((label) => meanings.has(label)) ||
      candidate.spellings.some((label) => spellings.has(label))
    )
      continue;
    options.push(candidate.id);
    candidate.meanings.forEach((label) => meanings.add(label));
    candidate.spellings.forEach((label) => spellings.add(label));
    if (options.length === 3) break;
  }
  return options;
}

export function eligibleSurvivalWords(bank: SurvivalWord[]): string[] {
  return bank
    .filter((word) => distractors(word, bank).length === 3)
    .map((word) => word.id);
}

export function makeSurvivalQuestion(
  questionId: string,
  word: SurvivalWord,
  direction: SurvivalDirection,
  bank: SurvivalWord[],
  seed: string,
): SurvivalQuestion {
  const offset =
    parseInt(hash({ seed, questionId }).slice(0, 8), 16) % bank.length;
  const rotated = distractors(word, [
    ...bank.slice(offset),
    ...bank.slice(0, offset),
  ]);
  const options = rotated.length === 3 ? rotated : distractors(word, bank);
  const correctIndex =
    parseInt(hash({ questionId, seed, wordId: word.id }).slice(0, 4), 16) % 4;
  options.splice(correctIndex, 0, word.id);
  return { id: questionId, wordId: word.id, direction, options };
}

export function survivalLabel(
  word: SurvivalWord,
  direction: SurvivalDirection,
): string {
  return direction === "MEANING" ? word.meaning : word.spelling;
}
