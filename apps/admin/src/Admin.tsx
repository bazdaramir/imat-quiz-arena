/** Overview, users, question reports, announcements and the audit log. */
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type AuditRow, type Me, type Overview, type ReportRow, type UserRow } from "./api.ts";

const ROLES = ["SUPER_ADMIN", "ADMIN", "MODERATOR", "EDITOR", "ANALYST"];
const roleLabel = (r: string) => r.toLowerCase().replace(/_/g, " ");
const message = (e: unknown) => (e instanceof ApiError ? e.problem.title : "Something went wrong.");

function useLoad<T>(load: () => Promise<T>): [T | null, string | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    load()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(message(e)));
  }, [load]);
  useEffect(reload, [reload]);
  return [data, error, reload];
}

export function OverviewPage({ me }: { me: Me }) {
  const [data, error] = useLoad<Overview>(api.overview);
  const [text, setText] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const send = async () => {
    if (!window.confirm("Send this announcement to every active group?")) return;
    try {
      const r = await api.announce(text);
      setText("");
      setResult(`Queued for ${r.groups} group(s).`);
    } catch (e) {
      setResult(message(e));
    }
  };

  const tiles: [string, number | undefined][] = [
    ["Players", data?.users],
    ["Active this week", data?.activeWeek],
    ["Published questions", data?.questions],
    ["Drafts", data?.drafts],
    ["Waiting for review", data?.pendingSubmissions],
    ["Open reports", data?.openReports],
    ["Games played", data?.games],
    ["Games this week", data?.gamesWeek],
  ];

  return (
    <>
      <h1>Overview</h1>
      {error && <p className="alert">{error}</p>}
      <div className="stats big">
        {tiles.map(([label, value]) => (
          <div className="stat card" key={label}>
            <b>{value ?? "…"}</b>
            <span className="meta">{label}</span>
          </div>
        ))}
      </div>
      {me.permissions.includes("settings.manage") && (
        <div className="card panel stack" style={{ marginTop: 20 }}>
          <h2>Announcement to groups</h2>
          <textarea dir="auto" maxLength={800} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="actions">
            <button className="btn primary" disabled={text.trim().length < 3} onClick={send}>
              Send
            </button>
            {result && <span className="meta">{result}</span>}
          </div>
        </div>
      )}
    </>
  );
}

export function UsersPage({ me }: { me: Me }) {
  const [q, setQ] = useState("");
  const load = useCallback(() => api.users(q), [q]);
  const [data, error, reload] = useLoad<{ items: UserRow[] }>(load);
  const [failed, setFailed] = useState<string | null>(null);
  const canModerate = me.permissions.includes("user.moderate");
  const canRoles = me.permissions.includes("role.manage");

  const update = async (u: UserRow, body: Parameters<typeof api.updateUser>[1], ask: string) => {
    if (!window.confirm(ask)) return;
    try {
      await api.updateUser(u.tg, body);
      setFailed(null);
      reload();
    } catch (e) {
      setFailed(message(e));
    }
  };

  return (
    <>
      <h1>Users</h1>
      <input placeholder="Search name, username or ID" value={q} onChange={(e) => setQ(e.target.value)} />
      {(error ?? failed) && <p className="alert">{error ?? failed}</p>}
      <div className="list" style={{ marginTop: 12 }}>
        {data?.items.length === 0 && <div className="card empty">No users found.</div>}
        {data?.items.map((u) => (
          <div className="row user" key={u.tg}>
            <div>
              <b dir="auto">{u.name}</b>
              <div className="meta">{u.username ? `@${u.username}` : u.tg}</div>
            </div>
            <div className="actions">
              <span className="pill">
                Lv {u.level} · {u.xp} XP
              </span>
              <span className="pill">{u.games} games</span>
              {u.roles.map((r) => (
                <span className="pill gold" key={r}>
                  {roleLabel(r)}
                </span>
              ))}
              {u.banned && <span className="pill bad">banned</span>}
              {u.restricted && <span className="pill bad">submissions blocked</span>}
              {u.openFlags > 0 && <span className="pill bad">⚑ fast answers</span>}
            </div>
            <div className="actions">
              {canModerate && u.openFlags > 0 && (
                <button className="btn" onClick={() => update(u, { clearFlags: true }, "Clear the flag?")}>
                  Clear flag
                </button>
              )}
              {canModerate && (
                <button
                  className="btn"
                  onClick={() =>
                    update(
                      u,
                      { restricted: !u.restricted },
                      `${u.restricted ? "Allow" : "Block"} question submissions for ${u.name}?`,
                    )
                  }
                >
                  {u.restricted ? "Allow submit" : "Block submit"}
                </button>
              )}
              {canModerate && (
                <button
                  className="btn bad"
                  onClick={() => update(u, { banned: !u.banned }, `${u.banned ? "Unban" : "Ban"} ${u.name}?`)}
                >
                  {u.banned ? "Unban" : "Ban"}
                </button>
              )}
              {canRoles && (
                <select
                  aria-label={`Role of ${u.name}`}
                  style={{ width: "auto" }}
                  value={u.roles[0] ?? ""}
                  onChange={(e) => {
                    const role = e.target.value;
                    void update(
                      u,
                      { roles: role ? [role] : [] },
                      `Set the role of ${u.name} to ${role ? roleLabel(role) : "player"}?`,
                    );
                  }}
                >
                  <option value="">player</option>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export function ReportsPage({ me, onOpen }: { me: Me; onOpen: (id: string) => void }) {
  const [data, error, reload] = useLoad<{ items: ReportRow[] }>(api.reports);
  const [failed, setFailed] = useState<string | null>(null);
  const canAct = me.permissions.includes("question.publish");

  const act = async (id: string, action: "dismiss" | "suspend" | "restore") => {
    try {
      await api.resolveReport(id, action);
      setFailed(null);
      reload();
    } catch (e) {
      setFailed(message(e));
    }
  };

  return (
    <>
      <h1>Question reports</h1>
      {(error ?? failed) && <p className="alert">{error ?? failed}</p>}
      {data?.items.length === 0 && <div className="card empty">No open reports. 🎉</div>}
      <div className="list">
        {data?.items.map((r) => (
          <div className="row" key={r.publicId}>
            <button className="btn mono" onClick={() => onOpen(r.publicId)}>
              {r.publicId}
            </button>
            <div>
              <div className="snippet" dir="auto">
                {r.snippet}
              </div>
              <div className="meta">
                {r.count} report(s): {r.reasons.join(", ")}
                {r.status !== "PUBLISHED" && " · suspended"}
              </div>
            </div>
            {canAct && (
              <div className="actions">
                <button className="btn" onClick={() => act(r.publicId, "dismiss")}>
                  Dismiss
                </button>
                {r.status === "PUBLISHED" ? (
                  <button className="btn bad" onClick={() => act(r.publicId, "suspend")}>
                    Suspend
                  </button>
                ) : (
                  <button className="btn ok" onClick={() => act(r.publicId, "restore")}>
                    Restore
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

export function AuditPage() {
  const [data, error] = useLoad<{ items: AuditRow[] }>(api.audit);
  return (
    <>
      <h1>Audit log</h1>
      {error && <p className="alert">{error}</p>}
      {data?.items.length === 0 && <div className="card empty">No entries yet.</div>}
      <ul className="timeline">
        {data?.items.map((a, i) => (
          <li key={i}>
            <b>{a.actor ?? "system"}</b> · {a.action} <span className="mono">{a.entityId}</span>
            <div className="meta">{new Date(a.at).toLocaleString()}</div>
          </li>
        ))}
      </ul>
    </>
  );
}
