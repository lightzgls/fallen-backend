import { useState } from "react";
import { useMutation } from "../../app/contexts";
import { Notice, TextField } from "../../components/Ui";
import { useQuery } from "../../hooks/useQuery";
import type {
  DictionaryChange,
  DictionaryEditorData,
  DictionaryEntry,
} from "../../models/admin-edits";
import type { Meaning } from "../../models";
import { api, apiError, uploadAsset } from "../../services/api";
import { StoredImage } from "../../components/StoredImage";

const newMeaning = (): Meaning => ({
  id: crypto.randomUUID(),
  partOfSpeech: "",
  text: "",
});

export function DictionaryManager({
  wordId,
  navigate,
  onDirty,
}: {
  wordId?: string;
  navigate: (path: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  return wordId ? (
    <WordEditorLoader
      key={wordId}
      wordId={wordId}
      navigate={navigate}
      onDirty={onDirty}
    />
  ) : (
    <DictionaryList navigate={navigate} />
  );
}

function DictionaryList({ navigate }: { navigate: (path: string) => void }) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [after, setAfter] = useState<string>();
  const drafts = useQuery(
    () => api("listDictionaryEdits", after ? { after } : {}),
    [after],
  );
  const catalog = useQuery(
    () =>
      search
        ? api("findWords", { query: search, pageSize: 30 })
        : Promise.resolve(null),
    [search],
  );
  function open(id: string) {
    navigate(`/dictionary/${encodeURIComponent(id)}`);
  }
  return (
    <>
      <h1>Quản lý từ điển</h1>
      <div className="actions">
        <button className="primary" onClick={() => open(crypto.randomUUID())}>
          Thêm mục từ
        </button>
      </div>
      <form
        className="columns search-form"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(input.trim());
        }}
      >
        <TextField
          label="Tìm từ hoặc cụm từ"
          value={input}
          onChange={setInput}
        />
        <button disabled={!input.trim()}>Tìm trong từ điển</button>
      </form>
      {catalog.error && <Notice tone="error">{catalog.error.message}</Notice>}
      {catalog.data && (
        <section>
          <h2>Kết quả tra cứu</h2>
          {catalog.data.items.length ? (
            <ul>
              {catalog.data.items.map((word) => (
                <li key={word.wordId}>
                  <button className="link" onClick={() => open(word.wordId)}>
                    {word.spelling}
                  </button>{" "}
                  · bản {word.wordVersion}
                </li>
              ))}
            </ul>
          ) : (
            <p>Không thấy mục từ phù hợp.</p>
          )}
        </section>
      )}
      <section>
        <h2>Thay đổi chờ phát hành từ điển</h2>
        <p className="muted">
          Bản nháp được phát hành cùng bản từ điển mới qua quy trình phát hành
          của dự án.
        </p>
        {drafts.error && (
          <Notice tone="error">
            {drafts.error.message}{" "}
            <button onClick={drafts.reload}>Tải lại</button>
          </Notice>
        )}
        {drafts.loading && <p role="status">Đang tải bản nháp…</p>}
        {drafts.data && (
          <ul>
            {drafts.data.items.map((draft) => (
              <li key={draft.wordId}>
                <button className="link" onClick={() => open(draft.wordId)}>
                  {draft.operation === "UPSERT"
                    ? draft.entry.spelling
                    : draft.wordId}
                </button>
                {" · "}
                {draft.operation === "RETIRE"
                  ? "Gỡ khỏi bản mới"
                  : "Thêm hoặc chỉnh sửa"}
              </li>
            ))}
          </ul>
        )}
        {after && (
          <button onClick={() => setAfter(undefined)}>Về trang đầu</button>
        )}
        {drafts.data?.after && (
          <button onClick={() => setAfter(drafts.data?.after)}>
            Trang tiếp
          </button>
        )}
      </section>
    </>
  );
}

function WordEditorLoader({
  wordId,
  navigate,
  onDirty,
}: {
  wordId: string;
  navigate: (path: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const query = useQuery(() => api("getDictionaryEdit", { wordId }), [wordId]);
  return (
    <>
      <div className="heading-row">
        <h1>Chỉnh sửa mục từ</h1>
        <button onClick={() => navigate("/dictionary")}>Về danh mục</button>
      </div>
      {query.error && (
        <Notice tone="error">
          {query.error.message} <button onClick={query.reload}>Tải lại</button>
        </Notice>
      )}
      {query.loading && <p role="status">Đang tải mục từ…</p>}
      {query.data && (
        <WordEditor
          key={`${query.data.releaseId}:${query.data.draft?.version}`}
          wordId={wordId}
          data={query.data}
          onDirty={onDirty}
          reload={query.reload}
        />
      )}
    </>
  );
}

function WordEditor({
  wordId,
  data,
  reload,
  onDirty,
}: {
  wordId: string;
  data: DictionaryEditorData;
  reload: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const mutation = useMutation();
  const pending = data.draft?.pending ? data.draft : null;
  const stale = pending && pending.releaseId !== data.releaseId;
  const [entry, setEntry] = useState<DictionaryEntry>(
    pending?.operation === "UPSERT"
      ? pending.entry
      : {
          spelling: data.word?.spelling ?? "",
          phonetic: data.word?.phonetic ?? "",
          otherSpellings: data.word?.otherSpellings ?? [],
          meanings: data.word?.meanings.map(
            ({
              id,
              partOfSpeech,
              text,
              example,
              exampleTranslation,
              imageAssetId,
              imageAlt,
            }) => ({
              id,
              partOfSpeech,
              text,
              example,
              exampleTranslation,
              imageAssetId,
              imageAlt,
            }),
          ) ?? [newMeaning()],
        },
  );
  const [aliases, setAliases] = useState(entry.otherSpellings.join("\n"));
  const [uploaded, setUploaded] = useState<string[]>(
    pending?.operation === "UPSERT" ? pending.authorizedImageIds : [],
  );
  const [rights, setRights] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [dirty, setDirty] = useState(false);
  const busy =
    uploading || mutation.phase === "saving" || mutation.phase === "unknown";
  const base = {
    wordId,
    releaseId: data.releaseId,
    baseVersion: data.word?.wordVersion ?? 0,
  };
  function markDirty() {
    setDirty(true);
    onDirty(true);
  }
  function patch(next: Partial<DictionaryEntry>) {
    setEntry((current) => ({ ...current, ...next }));
    markDirty();
  }
  function editMeaning(id: string, fields: Partial<Meaning>) {
    setEntry((current) => ({
      ...current,
      meanings: current.meanings.map((item) =>
        item.id === id ? { ...item, ...fields } : item,
      ),
    }));
    markDirty();
  }
  function save(change: DictionaryChange) {
    void mutation.execute(
      (commandId) =>
        api("saveDictionaryEdit", {
          change,
          commandId,
          expectedVersion: data.draft?.version ?? 0,
        }),
      () => {
        setDirty(false);
        onDirty(false);
        reload();
      },
    );
  }
  async function upload(id: string, file?: File) {
    if (!file || !rights) return;
    setUploading(true);
    setUploadError("");
    try {
      const asset = await uploadAsset(file, "IMAGE");
      const assetId = asset.assetId ?? asset.id;
      if (!assetId) throw new Error("Không nhận được mã ảnh sau khi tải lên.");
      setUploaded((ids) => [...ids, assetId]);
      editMeaning(id, { imageAssetId: assetId });
    } catch (error) {
      setUploadError(apiError(error).message);
    } finally {
      setUploading(false);
    }
  }
  return (
    <>
      <p className="muted">
        Mã từ {wordId} · Bản từ điển {data.releaseId}
        {pending ? " · Đã lưu bản nháp" : ""}
      </p>
      {stale && (
        <Notice tone="error">
          Bản nháp thuộc bản từ điển cũ. Bỏ bản nháp trước khi chỉnh sửa phiên
          bản hiện hành.
        </Notice>
      )}
      {pending?.operation === "RETIRE" && (
        <Notice>Mục từ đang chờ gỡ khi phát hành bản mới.</Notice>
      )}
      {uploadError && <Notice tone="error">{uploadError}</Notice>}
      <form
        data-dirty-form
        onSubmit={(event) => {
          event.preventDefault();
          save({
            ...base,
            operation: "UPSERT",
            authorizedImageIds: uploaded.filter((id) =>
              entry.meanings.some((item) => item.imageAssetId === id),
            ),
            entry: {
              spelling: entry.spelling,
              ...(entry.phonetic?.trim() ? { phonetic: entry.phonetic } : {}),
              otherSpellings: aliases
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean),
              meanings: entry.meanings.map((value) => ({
                id: value.id,
                partOfSpeech: value.partOfSpeech,
                text: value.text,
                ...(value.example?.trim() ? { example: value.example } : {}),
                ...(value.exampleTranslation?.trim()
                  ? { exampleTranslation: value.exampleTranslation }
                  : {}),
                ...(value.imageAssetId
                  ? {
                      imageAssetId: value.imageAssetId,
                      ...(value.imageAlt?.trim()
                        ? { imageAlt: value.imageAlt }
                        : {}),
                    }
                  : {}),
              })),
            },
          });
        }}
      >
        <fieldset disabled={busy || !!stale}>
          <legend>Nội dung mục từ</legend>
          <div className="columns two">
            <TextField
              label="Cách viết"
              value={entry.spelling}
              onChange={(spelling) => patch({ spelling })}
              required
              maxLength={200}
            />
            <TextField
              label="Phiên âm"
              value={entry.phonetic ?? ""}
              onChange={(phonetic) => patch({ phonetic })}
              maxLength={200}
            />
          </div>
          <TextField
            label="Cách viết khác, mỗi dòng một mục"
            value={aliases}
            onChange={(value) => {
              setAliases(value);
              markDirty();
            }}
            multiline
          />
          <label>
            <input
              type="checkbox"
              checked={rights}
              onChange={(e) => setRights(e.target.checked)}
            />{" "}
            Tôi có quyền phân phối các ảnh tải lên cùng từ điển fallEN.
          </label>
          {entry.meanings.map((meaning, index) => (
            <fieldset key={meaning.id}>
              <legend>Nghĩa {index + 1}</legend>
              <TextField
                label="Từ loại"
                value={meaning.partOfSpeech}
                onChange={(partOfSpeech) =>
                  editMeaning(meaning.id, { partOfSpeech })
                }
                required
                maxLength={100}
              />
              <TextField
                label="Nghĩa"
                value={meaning.text}
                onChange={(text) => editMeaning(meaning.id, { text })}
                required
                maxLength={1000}
              />
              <div className="columns two">
                <TextField
                  label="Ví dụ"
                  value={meaning.example ?? ""}
                  onChange={(example) => editMeaning(meaning.id, { example })}
                  maxLength={1000}
                />
                <TextField
                  label="Bản dịch ví dụ"
                  value={meaning.exampleTranslation ?? ""}
                  onChange={(exampleTranslation) =>
                    editMeaning(meaning.id, { exampleTranslation })
                  }
                  maxLength={1000}
                />
              </div>
              {meaning.imageAssetId && (
                <>
                  <StoredImage
                    assetId={meaning.imageAssetId}
                    alt={meaning.imageAlt ?? "Ảnh minh họa"}
                  />
                  <TextField
                    label="Mô tả ảnh"
                    value={meaning.imageAlt ?? ""}
                    onChange={(imageAlt) =>
                      editMeaning(meaning.id, { imageAlt })
                    }
                    required
                    maxLength={300}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      editMeaning(meaning.id, {
                        imageAssetId: undefined,
                        imageAlt: undefined,
                      })
                    }
                  >
                    Gỡ ảnh
                  </button>
                </>
              )}
              <label>
                Thay hoặc thêm ảnh{" "}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={!rights}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void upload(meaning.id, file);
                  }}
                />
              </label>
              <button
                type="button"
                disabled={entry.meanings.length <= 1}
                onClick={() =>
                  patch({
                    meanings: entry.meanings.filter(
                      ({ id }) => id !== meaning.id,
                    ),
                  })
                }
              >
                Xóa nghĩa
              </button>
            </fieldset>
          ))}
          <div className="actions">
            <button
              type="button"
              disabled={entry.meanings.length >= 60}
              onClick={() =>
                patch({ meanings: [...entry.meanings, newMeaning()] })
              }
            >
              Thêm nghĩa
            </button>
            <button className="primary" disabled={!dirty}>
              Lưu bản nháp
            </button>
          </div>
        </fieldset>
      </form>
      <div className="actions">
        <button
          disabled={
            busy ||
            !!stale ||
            dirty ||
            !data.word?.active ||
            pending?.operation === "RETIRE"
          }
          onClick={() => {
            if (
              window.confirm(
                "Đưa mục từ vào danh sách gỡ khỏi bản phát hành tiếp theo?",
              )
            )
              save({ ...base, operation: "RETIRE" });
          }}
        >
          Gỡ mục từ
        </button>
        <button
          disabled={busy || !pending}
          onClick={() => {
            if (window.confirm("Bỏ bản nháp thay đổi này?"))
              save({ ...base, operation: "DISCARD" });
          }}
        >
          Bỏ bản nháp
        </button>
      </div>
    </>
  );
}
