import { useState } from "react";
import { useMutation } from "../../app/contexts";
import { Notice, TextField } from "../../components/Ui";
import { useQuery } from "../../hooks/useQuery";
import type {
  AnswerOption,
  AssessmentEditorData,
  AssessmentQuestion,
} from "../../models/admin-edits";
import { api } from "../../services/api";

const options = ["a", "b", "c", "d"] as const;
const levels = ["A1", "A2", "B1"] as const;

export function Assessments({
  onDirty,
}: {
  onDirty: (dirty: boolean) => void;
}) {
  const query = useQuery(() => api("getAdminAssessment", {}), []);
  return (
    <>
      <h1>Đề kiểm tra trình độ đầu vào</h1>
      {query.error && (
        <Notice tone="error">
          {query.error.message} <button onClick={query.reload}>Tải lại</button>
        </Notice>
      )}
      {query.loading && <p role="status">Đang tải đề…</p>}
      {query.data && (
        <AssessmentEditor
          key={query.data.draft.version}
          data={query.data}
          reload={query.reload}
          onDirty={onDirty}
        />
      )}
    </>
  );
}

function AssessmentEditor({
  data,
  reload,
  onDirty,
}: {
  data: AssessmentEditorData;
  reload: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const mutation = useMutation();
  const [questions, setQuestions] = useState(
    data.draft.questions ?? data.active.questions,
  );
  const [dirty, setDirty] = useState(false);
  const busy = mutation.phase === "saving" || mutation.phase === "unknown";
  function change(next: AssessmentQuestion[]) {
    setQuestions(next);
    setDirty(true);
    onDirty(true);
  }
  function patch(id: string, next: Partial<AssessmentQuestion>) {
    change(
      questions.map((question) =>
        question.id === id ? { ...question, ...next } : question,
      ),
    );
  }
  const expectedVersion = data.draft.version;
  function finished() {
    setDirty(false);
    onDirty(false);
    reload();
  }
  return (
    <>
      <p>
        Đề hiện hành <strong>{data.active.assessmentVersion}</strong> ·{" "}
        {data.active.questions.length} câu
      </p>
      <form
        data-dirty-form
        onSubmit={(event) => {
          event.preventDefault();
          void mutation.execute(
            (commandId) =>
              api("saveAdminAssessment", {
                commandId,
                expectedVersion,
                questions,
              }),
            finished,
          );
        }}
      >
        <fieldset disabled={busy}>
          <legend>Bản nháp đề từ vựng</legend>
          <p className="muted">
            Mỗi câu có bốn lựa chọn. Để phát hành, mỗi mức A1, A2 và B1 cần ít
            nhất ba câu.
          </p>
          {questions.map((question, index) => (
            <fieldset key={question.id}>
              <legend>
                Câu {index + 1} · {question.cefrLevel}
              </legend>
              <label>
                Mức CEFR{" "}
                <select
                  value={question.cefrLevel}
                  onChange={(e) =>
                    patch(question.id, {
                      cefrLevel: e.target
                        .value as AssessmentQuestion["cefrLevel"],
                    })
                  }
                >
                  {levels.map((level) => (
                    <option key={level}>{level}</option>
                  ))}
                </select>
              </label>
              <div className="columns two">
                <TextField
                  label="Từ đích"
                  value={question.target}
                  onChange={(target) => patch(question.id, { target })}
                  required
                />
                <TextField
                  label="Câu ngữ cảnh"
                  value={question.context}
                  onChange={(context) => patch(question.id, { context })}
                  required
                />
              </div>
              <div className="columns two">
                {options.map((option) => (
                  <TextField
                    key={option}
                    label={`Lựa chọn ${option.toUpperCase()}`}
                    value={question.options[option]}
                    onChange={(value) =>
                      patch(question.id, {
                        options: { ...question.options, [option]: value },
                      })
                    }
                    required
                  />
                ))}
              </div>
              <label>
                Đáp án đúng{" "}
                <select
                  value={question.correct}
                  onChange={(e) =>
                    patch(question.id, {
                      correct: e.target.value as AnswerOption,
                    })
                  }
                >
                  {options.map((option) => (
                    <option key={option} value={option}>
                      {option.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() =>
                  change(questions.filter(({ id }) => id !== question.id))
                }
              >
                Xóa câu
              </button>
            </fieldset>
          ))}
          <div className="actions">
            <button
              type="button"
              disabled={questions.length >= 40}
              onClick={() =>
                change([
                  ...questions,
                  {
                    id: crypto.randomUUID(),
                    cefrLevel: "A1",
                    target: "",
                    context: "",
                    options: { a: "", b: "", c: "", d: "" },
                    correct: "a",
                  },
                ])
              }
            >
              Thêm câu
            </button>
            <button className="primary" disabled={!dirty}>
              Lưu bản nháp
            </button>
            <button
              type="button"
              disabled={dirty || !data.draft.questions}
              onClick={() => {
                void mutation.execute(
                  (commandId) =>
                    api("publishAdminAssessment", {
                      commandId,
                      expectedVersion,
                    }),
                  finished,
                );
              }}
            >
              Phát hành đề
            </button>
            <button
              type="button"
              disabled={!data.draft.questions && !dirty}
              onClick={() => {
                if (!window.confirm("Bỏ các thay đổi trong bản nháp đề?"))
                  return;
                if (!data.draft.questions) {
                  setQuestions(data.active.questions);
                  finished();
                  return;
                }
                void mutation.execute(
                  (commandId) =>
                    api("discardAdminAssessment", {
                      commandId,
                      expectedVersion,
                    }),
                  finished,
                );
              }}
            >
              Bỏ bản nháp
            </button>
          </div>
        </fieldset>
      </form>
    </>
  );
}
