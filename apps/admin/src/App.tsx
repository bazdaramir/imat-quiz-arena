import { useCallback, useEffect, useState } from "react";
import { AuditPage, OverviewPage, ReportsPage, UsersPage } from "./Admin.tsx";
import { api, ApiError, setCsrf, type Me } from "./api.ts";
import { Queue } from "./Queue.tsx";
import { QuestionEdit, QuestionList } from "./Questions.tsx";
import { Review } from "./Review.tsx";

/** Minimal path router under /admin/: "/" = queue, "/s/:id" = review. */
function usePath(): [string, (to: string) => void] {
  const read = () => window.location.pathname.replace(/^\/admin/, "") || "/";
  const [path, setPath] = useState(read);
  useEffect(() => {
    const on = () => setPath(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  const go = useCallback((to: string) => {
    window.history.pushState(null, "", `/admin${to}`);
    setPath(to);
    window.scrollTo(0, 0);
  }, []);
  return [path, go];
}

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("imat-theme") ?? "dark";
    } catch {
      return "dark";
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("imat-theme", theme);
    } catch {
      /* private mode */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "anon" | "ready">("loading");
  const [error, setError] = useState<string | null>(null);
  const [path, go] = usePath();
  const [theme, toggleTheme] = useTheme();

  useEffect(() => {
    (async () => {
      // A login link looks like /admin/#login=<token>; exchange it, then drop it from the URL.
      const m = /#login=([\w-]+)/.exec(window.location.hash);
      if (m) {
        window.history.replaceState(null, "", window.location.pathname);
        try {
          await api.exchange(m[1]!);
        } catch (e) {
          setError(e instanceof ApiError ? e.problem.title : "Login failed.");
        }
      }
      try {
        const who = await api.me();
        setCsrf(who.csrf);
        setMe(who);
        setState("ready");
      } catch {
        setState("anon");
      }
    })();
  }, []);

  const logout = async () => {
    await api.logout().catch(() => undefined);
    setMe(null);
    setState("anon");
  };

  if (state === "loading") return <div className="empty">Loading…</div>;

  if (state === "anon" || !me) {
    return (
      <main className="card login">
        <div className="brand" style={{ justifyContent: "center", marginBottom: 12 }}>
          <span className="dot" /> IMAT Quiz Arena <small>Admin</small>
        </div>
        <h1>Log in</h1>
        {error && <p className="alert">{error}</p>}
        <p>
          Send <b>/admin</b> to the bot in a private chat. It replies with a one-time login link valid for 5
          minutes.
        </p>
      </main>
    );
  }

  const reviewMatch = /^\/s\/([\w-]+)$/.exec(path);
  const questionMatch = /^\/q\/([\w-]+)$/.exec(path);

  return (
    <div className="app">
      <header className="topbar">
        <a
          className="brand"
          href="/admin/"
          onClick={(e) => {
            e.preventDefault();
            go("/");
          }}
        >
          <span className="dot" /> IMAT Quiz Arena <small>Admin</small>
        </a>
        <nav className="nav">
          {(
            [
              ["/", "Moderation", "submission.read"],
              ["/overview", "Overview", "stats.read"],
              ["/questions", "Questions", "question.read"],
              ["/reports", "Reports", "submission.review"],
              ["/users", "Users", "user.read"],
              ["/audit", "Audit", "audit.read"],
            ] as const
          )
            .filter(([, , permission]) => me.permissions.includes(permission))
            .map(([to, label]) => (
              <button
                key={to}
                className="tab"
                aria-selected={path === to}
                aria-current={path === to ? "page" : undefined}
                onClick={() => go(to)}
              >
                {label}
              </button>
            ))}
        </nav>
        <span className="spacer" />
        <span className="meta">
          {me.name || me.tg} · {me.roles.join(", ").toLowerCase().replace(/_/g, " ")}
        </span>
        <button className="btn" onClick={toggleTheme} aria-label="Toggle colour theme">
          {theme === "dark" ? "☀" : "☾"}
        </button>
        <button className="btn" onClick={logout}>
          Log out
        </button>
      </header>
      <main className="page">
        {questionMatch ? (
          <QuestionEdit id={questionMatch[1]!} me={me} onBack={() => go("/questions")} />
        ) : path === "/questions" ? (
          <QuestionList onOpen={(id) => go(`/q/${id}`)} />
        ) : path === "/overview" ? (
          <OverviewPage me={me} />
        ) : path === "/reports" ? (
          <ReportsPage me={me} onOpen={(id) => go(`/q/${id}`)} />
        ) : path === "/users" ? (
          <UsersPage me={me} />
        ) : path === "/audit" ? (
          <AuditPage />
        ) : reviewMatch ? (
          <Review id={reviewMatch[1]!} me={me} onBack={() => go("/")} />
        ) : (
          <Queue onOpen={(id) => go(`/s/${id}`)} />
        )}
      </main>
    </div>
  );
}
