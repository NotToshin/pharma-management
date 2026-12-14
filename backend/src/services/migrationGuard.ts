/**
 * Safety gate for database-writing maintenance scripts.
 *
 * The migration script can rename roles and unset a legacy field, so it must
 * refuse to touch anything that looks like production unless the operator
 * passes the explicit acknowledgement flag. The database name is read from
 * DATABASE_URL; the URL itself is never printed.
 */
export const databaseNameFromUrl = (url?: string): string => {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return decodeURIComponent(parsed.pathname.replace(/^\/+/, "")).split("?")[0];
  } catch {
    return "";
  }
};

export const looksLikeProduction = (env: {
  DATABASE_URL?: string;
  NODE_ENV?: string;
}): boolean => {
  if ((env.NODE_ENV || "").trim().toLowerCase() === "production") return true;
  const name = databaseNameFromUrl(env.DATABASE_URL);
  return /(^|[-_.])(prod|production|live)([-_.]|$)/i.test(name);
};

export const assertMigrationAllowed = (
  env: { DATABASE_URL?: string; NODE_ENV?: string },
  options: { iUnderstandProduction?: boolean } = {}
): void => {
  if (!looksLikeProduction(env)) return;
  if (options.iUnderstandProduction) return;

  const name = databaseNameFromUrl(env.DATABASE_URL) || "(unknown database)";
  throw new Error(
    `Refusing to run against a production-like database (${name}). ` +
      "Re-run with --i-understand-production only after a verified backup and a dry-run on a copy."
  );
};

/** Safe label for logs: database name only, never credentials or host details. */
export const describeDatabase = (env: { DATABASE_URL?: string }): string => {
  const name = databaseNameFromUrl(env.DATABASE_URL);
  return name ? `database "${name}"` : "configured database";
};
