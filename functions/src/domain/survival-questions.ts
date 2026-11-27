import type { SourceWord } from "./dictionary/source.js";
import { normalizeAnswer } from "./game-rules.js";
import { hash } from "../shared/values.js";

export interface SurvivalWord {
  id: string;
  spelling: string;
  meaning: string;
  spellings: string[];
  meanings: string[];
}

export type SurvivalDirection = "MEANING" | "WORD";
export interface SurvivalQuestion {
  id: string;
  wordId: string;
  direction: SurvivalDirection;
  options: string[];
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

export function survivalWords(source: SourceWord[]): SurvivalWord[] {
  return source.flatMap(({ wordId, word, entry }) => {
    const spelling =
      typeof word.spelling === "string" ? word.spelling.trim() : "";
    const senses = Array.isArray(word.meanings) ? word.meanings : [];
    const focus = senses.find((sense) => sense?.id === entry?.focusMeaningId);
    const meaning = (focus ?? senses[0])?.text;
    if (!spelling || typeof meaning !== "string" || !meaning.trim()) return [];
    return [
      {
        id: wordId,
        spelling,
        meaning: meaning.trim(),
        spellings: labels([
          spelling,
          ...(Array.isArray(word.otherSpellings) ? word.otherSpellings : []),
        ]),
        meanings: labels(senses.map((sense) => sense?.text)),
      },
    ];
  });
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
