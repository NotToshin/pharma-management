/**
 * Single source of truth for security constants.
 *
 * Super-admin is exactly one role code. Nothing else — no email matching, no
 * role-name contains, no module-grant fallback — may grant it.
 */
export const SUPER_ADMIN_ROLE_CODE = "SUPER_ADMIN";

/** Legacy code migrated to SUPER_ADMIN. Recognised only by the migration script. */
export const LEGACY_SUPER_ADMIN_ROLE_CODE = "SUPERADMIN";

/** HR job titles may never mint a privileged SystemRole. */
export const RESERVED_ROLE_CODES = [SUPER_ADMIN_ROLE_CODE, LEGACY_SUPER_ADMIN_ROLE_CODE];

export const PASSWORD_MIN_LENGTH = 12;

/** Failed logins before an identifier is locked out. */
export const LOGIN_MAX_ATTEMPTS = 5;
/** Lockout duration after too many failed logins. */
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
/** Window used to count failures. */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export const isSuperAdminCode = (code?: string | null): boolean =>
  (code || "").trim().toUpperCase() === SUPER_ADMIN_ROLE_CODE;
