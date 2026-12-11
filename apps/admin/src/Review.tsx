import { useCallback, useEffect, useState } from "react";
import {
  api,
  ApiError,
  type ActionBody,
  type Me,
  type Payload,
  type SubmissionDetail,
  type Topic,
} from "./api.ts";
import { statusPill } from "./Queue.tsx";

const LETTERS = "ABCDEFG";
const REJECT_REASONS = [
  "Duplicate of an existing question",
  "The correct answer is wrong or ambiguous",
  "Not related to IMAT subjects",
  "Too unclear or incomplete",
  "Copied without permission",
];

function fmt(ms: number) {
  return new Date(ms).toLocaleString();
}

export function Review({ id, me, onBack }: { id: string; me: Me; onBack: () => void }) {
  const [s, setS] = useState<SubmissionDetail | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [draft, setDraft] = useState<Payload | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState(REJECT_REASONS[0]!);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api.submission(id);
      setS(d);
      setDraft(structuredClone(d.payload));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.problem.title : "Could not load the submission.");
    }
  }, [id]);

  useEffect(() => {
    void load();
    api
      .topics()
      .then(setTopics)
      .catch(() => undefined);
  }, [load]);

  if (error && !s) return <p className="alert">{error}</p>;
  if (!s || !draft) return <div className="empty">Loading…</div>;

  const mine = s.assignee === me.tg;
  const underReview = s.status === "UNDER_REVIEW";
  const editable = s.canReview && (s.status === "PENDING_REVIEW" || (underReview && mine));
  const dirty = JSON.stringify(draft) !== JSON.stringify(s.payload);

  const act = async (body: ActionBody, done: string) => {
    setBusy(true);
    setIssues([]);
    setError(null);
    try {
      const r = await api.act(s.id, body);
      setToast(r.publishedQuestion ? `${done} — published as ${r.publishedQuestion}` : done);
      setTimeout(() => setToast(null), 3500);
      setMessage("");
      setNote("");
      await load();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.problem.title);
        const list = (e.problem.issues ?? []) as ({ message: string } | string)[];
        setIssues(list.map((i) => (typeof i === "string" ? i : i.message)));
      } else setError("Request failed.");
    } finally {
      setBusy(false);
    }
  };

  const set = <K extends keyof Payload>(k: K, v: Payload[K]) => setDraft({ ...draft, [k]: v });
  const setOption = (i: number, v: string) =>
    set(
      "options",
      draft.options.map((o, j) => (j === i ? v : o)),
    );

  return (
    <>
      <div className="actions" style={{ marginBottom: 8 }}>
        <button className="btn" onClick={onBack}>
          ← Queue
        </button>
      </div>
      <h1>
        <span className="mono" style={{ fontSize: 24 }}>
          {s.publicId}
        </span>{" "}
        {statusPill(s.status)}
      </h1>
      <p className="meta">
        By {s.author.username ? `@${s.author.username}` : s.author.name} · submitted{" "}
        {s.submittedAt ? fmt(s.submittedAt) : "—"}
        {s.assignee ? ` · reviewer ${s.assignee === me.tg ? "you" : s.assignee}` : ""}
        {s.publishedQuestion ? ` · published as ${s.publishedQuestion}` : ""}
      </p>

      {error && <p className="alert">{error}</p>}
      {issues.length > 0 && (
        <ul className="alert">
          {issues.map((i, k) => (
            <li key={k}>{i}</li>
          ))}
        </ul>
      )}
      {!s.canReview && (
        <p className="alert info">
          {s.authorTg === me.tg
            ? "This is your own submission — another moderator must review it."
            : "You can view this submission but not review it."}
        </p>
      )}

      <div className="review">
        <section className="cards" aria-label="Card preview">
          <img src={api.cardUrl(s.id, "question", s.revision)} alt="Question card preview" />
          <img src={api.cardUrl(s.id, "reveal", s.revision)} alt="Answer card preview" />
          <p className="meta">Previews show the last saved version. Save edits to refresh them.</p>
        </section>

        <section className="stack">
          <div className="card panel stack">
            <h2>Question</h2>
            {s.issues.length > 0 && (
              <ul className="alert">
                {s.issues.map((i, k) => (
                  <li key={k}>{i.message}</li>
                ))}
              </ul>
            )}
            <label>
              Topic
              <select
                value={draft.topicId ?? ""}
                disabled={!editable}
                onChange={(e) => set("topicId", e.target.value || null)}
              >
                <option value="">—</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {"  ".repeat(t.path.split(".").length - 1)}
                    {t.name}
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
                value={draft.text}
                disabled={!editable}
                rows={5}
                onChange={(e) => set("text", e.target.value)}
              />
            </label>
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="meta">Options — select the correct one</legend>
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
                    value={o}
                    disabled={!editable}
                    aria-label={`Option ${LETTERS[i]}`}
                    onChange={(e) => setOption(i, e.target.value)}
                  />
                </div>
              ))}
              {editable && draft.options.length < 7 && (
                <button className="btn" onClick={() => set("options", [...draft.options, ""])}>
                  + Add option
                </button>
              )}
            </fieldset>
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
              Source
              <input
                dir="auto"
                value={draft.sourceRef ?? ""}
                disabled={!editable}
                onChange={(e) => set("sourceRef", e.target.value || null)}
              />
            </label>
            {editable && (
              <div className="actions">
                <button
                  className="btn primary"
                  disabled={!dirty || busy}
                  onClick={() =>
                    act(
                      { action: "staff_edit", payload: draft, revision: s.revision, note: note || undefined },
                      "Changes saved",
                    )
                  }
                >
                  Save edits
                </button>
                <button
                  className="btn"
                  disabled={!dirty || busy}
                  onClick={() => setDraft(structuredClone(s.payload))}
                >
                  Discard edits
                </button>
              </div>
            )}
          </div>

          <div className="card panel stack">
            <h2>Decision</h2>
            {s.canReview && s.status === "PENDING_REVIEW" && (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => act({ action: "claim" }, "Claimed")}
              >
                Claim for review
              </button>
            )}
            {s.canReview && underReview && !mine && (
              <p className="alert info">Another moderator is reviewing this submission.</p>
            )}
            {underReview && (mine || me.permissions.includes("user.moderate")) && s.canReview && (
              <>
                <label>
                  Message to the contributor (required for revision / rejection)
                  <textarea
                    dir="auto"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Explain what to change or why it isn't accepted."
                  />
                </label>
                <label>
                  Rejection reason
                  <select value={reason} onChange={(e) => setReason(e.target.value)}>
                    {REJECT_REASONS.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
                <div className="actions">
                  <button
                    className="btn ok"
                    disabled={busy || dirty || !s.canDecide}
                    title={dirty ? "Save or discard your edits first" : ""}
                    onClick={() => act({ action: "approve", note: note || undefined }, "Approved")}
                  >
                    ✓ Approve &amp; publish
                  </button>
                  <button
                    className="btn"
                    disabled={busy || !message.trim()}
                    onClick={() =>
                      act(
                        { action: "request_revision", message, note: note || undefined },
                        "Revision requested",
                      )
                    }
                  >
                    ✎ Request revision
                  </button>
                  <button
                    className="btn bad"
                    disabled={busy || !s.canDecide}
                    onClick={() =>
                      act(
                        {
                          action: "reject",
                          message: message.trim() ? `${reason}. ${message}` : reason,
                          note: note || undefined,
                        },
                        "Rejected",
                      )
                    }
                  >
                    ✕ Reject
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => act({ action: "unclaim" }, "Released")}
                  >
                    Release
                  </button>
                </div>
              </>
            )}
            <label>
              Internal note (never shown to the contributor)
              <input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {s.canReview && (
              <div className="actions">
                <button
                  className="btn"
                  disabled={busy || !note.trim()}
                  onClick={() => act({ action: "note", note }, "Note added")}
                >
                  Add note
                </button>
              </div>
            )}
          </div>

          <div className="card panel stack">
            <h2>Similar questions</h2>
            {s.similar.length ? (
              <p className="alert">Possible duplicates: {s.similar.join(", ")}</p>
            ) : (
              <p className="meta">No similar questions found.</p>
            )}
            <h2>Contributor</h2>
            <div className="stats">
              {(["approved", "pending", "rejected", "total"] as const).map((k) => (
                <div className="stat" key={k}>
                  <b>{s.contributor[k]}</b>
                  <span className="meta">{k}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card panel">
            <h2>History</h2>
            <ul className="timeline">
              {s.events.map((e) => (
                <li key={e.id}>
                  <b>{e.action.replace(/_/g, " ")}</b> by {e.actorName ?? "system"} ·{" "}
                  <span className="meta">{fmt(e.at)}</span>
                  {e.publicMessage && <div className="note">💬 {e.publicMessage}</div>}
                  {e.internalNote && <div className="note">🔒 {e.internalNote}</div>}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
