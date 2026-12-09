import type { Meaning, Word } from "./dictionary";

export type AnswerOption = "a" | "b" | "c" | "d";
export type AssessmentQuestion = {
  id: string;
  cefrLevel: "A1" | "A2" | "B1";
  context: string;
  target: string;
  options: Record<AnswerOption, string>;
  correct: AnswerOption;
};
export type AssessmentEditorData = {
  active: { assessmentVersion: string; questions: AssessmentQuestion[] };
  draft: { version: number; questions: AssessmentQuestion[] | null };
};
export type DictionaryEntry = {
  spelling: string;
  phonetic?: string;
  otherSpellings: string[];
  meanings: Meaning[];
};
export type DictionaryChange = {
  wordId: string;
  releaseId: string;
  baseVersion: number;
} & (
  | {
      operation: "UPSERT";
      entry: DictionaryEntry;
      authorizedImageIds: string[];
    }
  | { operation: "RETIRE" | "DISCARD" }
);
export type DictionaryDraft = DictionaryChange & {
  version: number;
  pending: boolean;
};
export type DictionaryEditorData = {
  releaseId: string;
  draft: DictionaryDraft | null;
  word: (Word & { otherSpellings?: string[]; active: boolean }) | null;
};
export type DraftCommand = { commandId: string; expectedVersion: number };
