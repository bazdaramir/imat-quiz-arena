import { useEffect, useState } from "react";
import { api, ApiError, type SubmissionSummary } from "./api.ts";

export const STATUS_LABEL: Record<string, string> = {
  PENDING_REVIEW: "Pending",
  UNDER_REVIEW: "Under review",
  NEEDS_REVISION: "Needs revision",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  ARCHIVED: "Archived",
};

const TABS: { key: string; label: string; status: string; mine?: boolean }[] = [
  { key: "queue", label: "Queue", status: "PENDING_REVIEW,UNDER_REVIEW" },
  { key: "mine", label: "Assigned to me", status: "UNDER_REVIEW", mine: true },
  { key: "revision", label: "Needs revision", status: "NEEDS_REVISION" },
  { key: "approved", label: "Approved", status: "APPROVED" },
  { key: "rejected", label: "Rejected", status: "REJECTED" },
];

export function statusPill(status: string) {
  const cls =
    status === "APPROVED" ? "ok" : status === "REJECTED" ? "bad" : status === "UNDER_REVIEW" ? "gold" : "";
  return <span className={`pill ${cls}`}>{STATUS_LABEL[status] ?? status}</span>;
}

function age(ms: number | null): string {
  if (!ms) return "—";
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} d`;
}

export function Queue({ onOpen }: { onOpen: (id: string) => void }) {
  const [tab, setTab] = useState(() => {
    try {
      return sessionStorage.getItem("imat-tab") ?? "queue";
    } catch {
      return "queue";
    }
  });
  const [items, setItems] = useState<SubmissionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem("imat-tab", tab);
    } catch {
      /* ignore */
    }
    const t = TABS.find((x) => x.key === tab) ?? TABS[0]!;
    setItems(null);
    api
      .submissions(t.status, !!t.mine)
      .then((r) => setItems(r.items))
      .catch((e) => setError(e instanceof ApiError ? e.problem.title : "Could not load the queue."));
  }, [tab]);

  return (
    <>
      <h1>Moderation center</h1>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            className="tab"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {error && <p className="alert">{error}</p>}
      {!items && !error && <div className="empty">Loading…</div>}
      {items && items.length === 0 && <div className="card empty">Nothing here. 🎉</div>}
      {items && items.length > 0 && (
        <div className="list">
          {items.map((s) => (
            <a
              key={s.id}
              className="row"
              href={`/admin/s/${s.publicId}`}
              onClick={(e) => {
                e.preventDefault();
                onOpen(s.publicId);
              }}
            >
              <div>
                <div className="mono">{s.publicId}</div>
                <div className="meta">{age(s.submittedAt)} ago</div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="snippet" dir="auto">
                  {s.snippet || "—"}
                </div>
                <div className="meta">
                  {s.topic ?? "No topic"} · by {s.author.username ? `@${s.author.username}` : s.author.name}
                  {s.hasImage ? " · 🖼" : ""}
                </div>
              </div>
              <div className="actions">
                {s.duplicates > 0 && <span className="pill bad">≈ {s.duplicates} similar</span>}
                {statusPill(s.status)}
              </div>
            </a>
          ))}
        </div>
      )}
    </>
  );
}
