import { Decks } from "../features/content/Decks";
import { Catalog } from "../features/dictionary/Catalog";
import { Imports } from "../features/imports/Imports";
import { Assessments } from "../features/assessment/Assessments";
import { DictionaryManager } from "../features/dictionary/DictionaryManager";
import { DraftEditor } from "../features/content/DraftEditor";
import { SpeechPage } from "../features/config/SpeechPage";
import { Reports } from "../features/reports/Reports";
export function FeatureRoute({
  path,
  navigate,
  onDirty,
}: {
  path: string;
  navigate: (path: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [section, id] = path.replace(/^\//, "").split("/");
  switch (section) {
    case "draft":
      return <DraftEditor navigate={navigate} onDirty={onDirty} />;
    case "decks":
      return <Decks navigate={navigate} />;
    case "catalog":
      return <Catalog navigate={navigate} />;
    case "imports":
      return <Imports navigate={navigate} onDirty={onDirty} />;
    case "dictionary":
      return (
        <DictionaryManager
          wordId={id ? decodeURIComponent(id) : undefined}
          navigate={navigate}
          onDirty={onDirty}
        />
      );
    case "speech":
      return (
        <SpeechPage
          key={id}
          wordId={id ? decodeURIComponent(id) : undefined}
          navigate={navigate}
          onDirty={onDirty}
        />
      );
    case "reports":
      return (
        <Reports
          key={id}
          reportId={id ? decodeURIComponent(id) : undefined}
          navigate={navigate}
        />
      );
    default:
      return <Assessments onDirty={onDirty} />;
  }
}
