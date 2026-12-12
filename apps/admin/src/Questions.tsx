import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Me, type QuestionDetail, type QuestionSummary, type Topic } from "./api.ts";

const LETTERS = "ABCDEFG";

export function QuestionList({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<QuestionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      api
        .questions(q, status)
        .then((r) => {
          setItems(r.items);
          setError(null);
        })
        .catch((e) => setError(e instanceof ApiError ? e.problem.title : "Could not load questions."));
    }, 250);
    return () => clearTimeout(timer);
  }, [q, status]);

  return (
    <>
      <h1>Question bank</h1>
      <div className="stack" style={{ marginBottom: 16 }}>
        <input
          placeholder="Search text, title or Q- id"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Search"
        />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          <option value="PUBLISHED">Published</option>
          <option value="DRAFT">Draft</option>
          <option value="ARCHIVED">Archived</option>
        </select>
      </div>
      {error && <p className="alert">{error}</p>}
      {!items && !error && <div className="empty">Loading…</div>}
      {items && items.length === 0 && <div className="card empty">No questions found.</div>}
      {items && items.length > 0 && (
        <div className="list">
          {items.map((r) => (
            <a
              key={r.publicId}
              className="row"
              href={`/admin/q/${r.publicId}`}
              onClick={(e) => {
                e.preventDefault();
                onOpen(r.publicId);
              }}
            >
              <div>
                <div className="mono">{r.publicId}</div>
                <div className="meta">difficulty {r.difficulty ?? "—"}</div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="snippet" dir="auto">
                  {r.snippet}
                </div>
                <div className="meta">{r.topicPath.replace(/\./g, " › ")}</div>
              </div>
              <span
                className={`pill ${r.status === "PUBLISHED" ? "ok" : r.status === "ARCHIVED" ? "bad" : ""}`}
              >
                {r.status.toLowerCase()}
              </span>
            </a>
          ))}
        </div>
      )}
      {items && items.length === 100 && (
        <p className="meta">Showing the newest 100. Search to narrow down.</p>
      )}
    </>
  );
}

export function QuestionEdit({ id, me, onBack }: { id: string; me: Me; onBack: () => void }) {
  const [draft, setDraft] = useState<QuestionDetail | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(() => {
    api
      .question(id)
      .then(setDraft)
      .catch((e) => setError(e instanceof ApiError ? e.problem.title : "Could not load the question."));
  }, [id]);

  useEffect(() => {
    load();
    api
      .topics()
      .then(setTopics)
      .catch(() => undefined);
  }, [load]);

  if (!draft) return error ? <p className="alert">{error}</p> : <div className="empty">Loading…</div>;

  const editable = me.permissions.includes("question.write");
  const set = <K extends keyof QuestionDetail>(k: K, v: QuestionDetail[K]) => setDraft({ ...draft, [k]: v });

  const save = async (status: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api.saveQuestion(draft.publicId, {
        status,
        title: draft.title,
        tags: draft.tags.filter(Boolean),
        payload: {
          topicId: draft.topicId,
          difficulty: draft.difficulty,
          text: draft.text,
          options: draft.options,
          correctIndex: draft.correctIndex,
          explanation: draft.explanation,
          sourceRef: draft.sourceRef,
          imageAssetId: null,
          imageRef: null,
        },
      });
      setNotice(r.unchanged ? "Saved (content unchanged)" : "Saved as a new version");
      setVersion((v) => v + 1);
      load();
    } catch (e) {
      if (e instanceof ApiError) {
        const list = (e.problem.issues ?? []) as ({ message: string } | string)[];
        setError([e.problem.title, ...list.map((i) => (typeof i === "string" ? i : i.message))].join(" · "));
      } else setError("Request failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="actions" style={{ marginBottom: 8 }}>
        <button className="btn" onClick={onBack}>
          ← Questions
        </button>
      </div>
      <h1>
        <span className="mono" style={{ fontSize: 24 }}>
          {draft.publicId}
        </span>{" "}
        <span className="pill">{draft.status.toLowerCase()}</span>
      </h1>
      {error && <p className="alert">{error}</p>}
      {notice && <p className="alert info">{notice}</p>}
      <div className="review">
        <section className="cards" aria-label="Card preview">
          <img src={api.questionCardUrl(draft.publicId, "question", version)} alt="Question card preview" />
          <img src={api.questionCardUrl(draft.publicId, "reveal", version)} alt="Answer card preview" />
          <p className="meta">Previews show the saved version.</p>
        </section>
        <section className="card panel stack">
          <label>
            Title (internal)
            <input
              value={draft.title ?? ""}
              disabled={!editable}
              onChange={(e) => set("title", e.target.value || null)}
            />
          </label>
          <label>
            Topic
            <select
              value={draft.topicId ?? ""}
              disabled={!editable}
              onChange={(e) => set("topicId", e.target.value || null)}
            >
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Difficulty
            <select
              value={draft.difficulty ?? ""}
              disabled={!editable}
              onChange={(e) => set("difficulty", e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">—</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Statement (Markdown + LaTeX)
            <textarea
              dir="auto"
              rows={6}
              value={draft.text}
              disabled={!editable}
              onChange={(e) => set("text", e.target.value)}
            />
          </label>
          {draft.options.map((o, i) => (
            <div className="option" key={i}>
              <input
                type="radio"
                name="correct"
                aria-label={`Option ${LETTERS[i]} is correct`}
                checked={draft.correctIndex === i}
                disabled={!editable}
                onChange={() => set("correctIndex", i)}
              />
              <input
                dir="auto"
                aria-label={`Option ${LETTERS[i]}`}
                value={o}
                disabled={!editable}
                onChange={(e) =>
                  set(
                    "options",
                    draft.options.map((x, j) => (j === i ? e.target.value : x)),
                  )
                }
              />
            </div>
          ))}
          <label>
            Explanation
            <textarea
              dir="auto"
              value={draft.explanation ?? ""}
              disabled={!editable}
              onChange={(e) => set("explanation", e.target.value || null)}
            />
          </label>
          <label>
            Tags (comma separated)
            <input
              value={draft.tags.join(",")}
              disabled={!editable}
              onChange={(e) =>
                set(
                  "tags",
                  e.target.value.split(",").map((x) => x.trim().toLowerCase()),
                )
              }
            />
          </label>
          <label>
            Source
            <input
              value={draft.sourceRef ?? ""}
              disabled={!editable}
              onChange={(e) => set("sourceRef", e.target.value || null)}
            />
          </label>
          {editable && (
            <div className="actions">
              <button className="btn primary" disabled={busy} onClick={() => save(draft.status)}>
                Save
              </button>
              {draft.status !== "PUBLISHED" && (
                <button className="btn ok" disabled={busy} onClick={() => save("PUBLISHED")}>
                  Publish
                </button>
              )}
              {draft.status !== "ARCHIVED" && (
                <button className="btn bad" disabled={busy} onClick={() => save("ARCHIVED")}>
                  Archive
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
