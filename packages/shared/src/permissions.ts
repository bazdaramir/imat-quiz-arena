/**
 * Staff roles and permissions (ADMIN-DASHBOARD.md §3). The API enforces these; the dashboard only uses
 * them to hide controls.
 */
export const STAFF_ROLES = ["SUPER_ADMIN", "ADMIN", "MODERATOR", "EDITOR", "ANALYST"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const PERMISSIONS = [
  "stats.read",
  "question.read",
  "question.write",
  "question.publish",
  "question.import",
  "question.export",
  "submission.read",
  "submission.review",
  "submission.decide",
  "user.read",
  "user.moderate",
  "settings.manage",
  "role.manage",
  "audit.read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<StaffRole, ReadonlySet<Permission>> = {
  SUPER_ADMIN: ALL,
  ADMIN: new Set<Permission>(PERMISSIONS.filter((p) => p !== "role.manage")),
  MODERATOR: new Set<Permission>([
    "stats.read",
    "question.read",
    "question.write",
    "question.publish",
    "question.import",
    "question.export",
    "submission.read",
    "submission.review",
    "submission.decide",
    "user.read",
  ]),
  EDITOR: new Set<Permission>([
    "stats.read",
    "question.read",
    "question.write",
    "question.export",
    "submission.read",
  ]),
  ANALYST: new Set<Permission>(["stats.read", "question.read", "question.export", "submission.read"]),
};

export function permissionsOf(roles: readonly StaffRole[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r] ?? []) out.add(p);
  return out;
}

/** Stage 1 `admins.role` → staff role. */
export function legacyRoleToStaff(role: string): StaffRole | null {
  if (role === "OWNER") return "SUPER_ADMIN";
  if (role === "ADMIN") return "ADMIN";
  if (role === "MODERATOR") return "MODERATOR";
  return null;
}
