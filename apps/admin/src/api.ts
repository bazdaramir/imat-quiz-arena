/** Thin client for /api/v1 (same origin, session cookie + CSRF header). */
export interface Me {
  tg: string;
  name: string;
  roles: string[];
  permissions: string[];
  csrf: string;
}

export interface Problem {
  status: number;
  title: string;
  issues?: { field: string; message: string }[] | string[];
}

export class ApiError extends Error {
  constructor(public problem: Problem) {
    super(problem.title);
  }
}

let csrf = "";
export const setCsrf = (v: string) => {
  csrf = v;
};

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${url}`, {
    method,
    credentials: "same-origin",
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(method !== "GET" ? { "x-csrf-token": csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let p: Problem = { status: res.status, title: res.statusText };
    try {
      p = (await res.json()) as Problem;
    } catch {
      /* not JSON */
    }
    throw new ApiError(p);
  }
  return (await res.json()) as T;
}

export const api = {
  exchange: (token: string) => request<{ csrf: string }>("POST", "/auth/exchange", { token }),
  me: () => request<Me>("GET", "/me"),
  logout: () => request<{ ok: boolean }>("POST", "/auth/logout"),
  overview: () => request<Overview>("GET", "/overview"),
  users: (q: string) => request<{ items: UserRow[] }>("GET", `/users?q=${encodeURIComponent(q)}`),
  updateUser: (
    tg: string,
    body: { banned?: boolean; restricted?: boolean; clearFlags?: boolean; roles?: string[] },
  ) => request<{ ok: true }>("POST", `/users/${encodeURIComponent(tg)}`, body),
  reports: () => request<{ items: ReportRow[] }>("GET", "/reports"),
  resolveReport: (id: string, action: "dismiss" | "suspend" | "restore") =>
    request<{ ok: true }>("POST", `/reports/${encodeURIComponent(id)}`, { action }),
  announce: (text: string) => request<{ ok: true; groups: number }>("POST", "/announcements", { text }),
  audit: () => request<{ items: AuditRow[] }>("GET", "/audit"),
  topics: () => request<Topic[]>("GET", "/topics"),
  submissions: (status: string, mine: boolean) =>
    request<{ items: SubmissionSummary[] }>(
      "GET",
      `/submissions?status=${encodeURIComponent(status)}${mine ? "&mine=1" : ""}`,
    ),
  submission: (id: string) => request<SubmissionDetail>("GET", `/submissions/${encodeURIComponent(id)}`),
  act: (id: string, body: ActionBody) =>
    request<ActionResult>("POST", `/submissions/${encodeURIComponent(id)}/actions`, body),
  questions: (q: string, status: string) =>
    request<{ items: QuestionSummary[] }>(
      "GET",
      `/questions?q=${encodeURIComponent(q)}${status ? `&status=${status}` : ""}`,
    ),
  question: (id: string) => request<QuestionDetail>("GET", `/questions/${encodeURIComponent(id)}`),
  saveQuestion: (
    id: string,
    body: { payload: Payload; status: string; title: string | null; tags: string[] },
  ) => request<{ ok: true; unchanged: boolean }>("PUT", `/questions/${encodeURIComponent(id)}`, body),
  questionCardUrl: (id: string, variant: "question" | "reveal", v: number) =>
    `/api/v1/questions/${encodeURIComponent(id)}/card.png?variant=${variant}&r=${v}`,
  cardUrl: (id: string, variant: "question" | "reveal", revision: number) =>
    `/api/v1/submissions/${encodeURIComponent(id)}/card.png?variant=${variant}&r=${revision}`,
};

export interface QuestionSummary {
  publicId: string;
  topicPath: string;
  status: string;
  difficulty: number | null;
  tags: string[];
  snippet: string;
}

export interface QuestionDetail {
  publicId: string;
  topicId: string | null;
  title: string | null;
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
  difficulty: number | null;
  tags: string[];
  sourceRef: string | null;
  status: string;
}

export interface Topic {
  id: string;
  name: string;
  path: string;
  label: string;
}

export interface Payload {
  topicId: string | null;
  difficulty: number | null;
  text: string;
  options: string[];
  correctIndex: number | null;
  explanation: string | null;
  sourceRef: string | null;
  imageAssetId: string | null;
  imageRef: string | null;
}

export interface SubmissionSummary {
  id: string;
  publicId: string;
  status: string;
  author: { name: string; username: string | null };
  topic: string | null;
  snippet: string;
  hasImage: boolean;
  assignee: string | null;
  duplicates: number;
  submittedAt: number | null;
  updatedAt: number;
  revision: number;
}

export interface SubmissionDetail extends SubmissionSummary {
  payload: Payload;
  issues: { field: string; message: string }[];
  authorTg: string;
  publishedQuestion: string | null;
  events: {
    id: string;
    actorName: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    publicMessage: string | null;
    internalNote: string | null;
    at: number;
  }[];
  contributor: { drafts: number; pending: number; approved: number; rejected: number; total: number };
  similar: string[];
  canReview: boolean;
  canDecide: boolean;
}

export interface ActionBody {
  action: "claim" | "unclaim" | "staff_edit" | "request_revision" | "approve" | "reject" | "note" | "archive";
  message?: string;
  note?: string;
  payload?: Payload;
  revision?: number;
}

export interface ActionResult {
  ok: true;
  status: string;
  revision: number;
  publishedQuestion: string | null;
}

export interface Overview {
  users: number;
  activeWeek: number;
  questions: number;
  drafts: number;
  pendingSubmissions: number;
  games: number;
  gamesWeek: number;
  openReports: number;
}

export interface UserRow {
  tg: string;
  name: string;
  username: string | null;
  xp: number;
  level: number;
  games: number;
  banned: boolean;
  restricted: boolean;
  roles: string[];
  openFlags: number;
}

export interface ReportRow {
  publicId: string;
  snippet: string;
  status: string;
  count: number;
  reasons: string[];
}

export interface AuditRow {
  actor: string | null;
  action: string;
  entityType: string;
  entityId: string;
  at: number;
}
