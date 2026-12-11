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
  topics: () => request<Topic[]>("GET", "/topics"),
  submissions: (status: string, mine: boolean) =>
    request<{ items: SubmissionSummary[] }>(
      "GET",
      `/submissions?status=${encodeURIComponent(status)}${mine ? "&mine=1" : ""}`,
    ),
  submission: (id: string) => request<SubmissionDetail>("GET", `/submissions/${encodeURIComponent(id)}`),
  act: (id: string, body: ActionBody) =>
    request<ActionResult>("POST", `/submissions/${encodeURIComponent(id)}/actions`, body),
  cardUrl: (id: string, variant: "question" | "reveal", revision: number) =>
    `/api/v1/submissions/${encodeURIComponent(id)}/card.png?variant=${variant}&r=${revision}`,
};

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
