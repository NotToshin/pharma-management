/** Canonical fiscal-year label used by quota targets and order attribution. */
export const currentFiscalYearLabel = (date: Date = new Date()): string =>
  `Fiscal Year ${date.getFullYear()}`;

/**
 * Extracts the calendar year from a stored fiscal-year label. Quotas are
 * currently labelled "Fiscal Year YYYY"; older/free-text labels with no year
 * return null and are treated as year-agnostic by the target ledger.
 */
export const fiscalYearNumber = (value?: string | null): number | null => {
  const match = (value || "").match(/\b(\d{4})\b/);
  return match ? Number(match[1]) : null;
};
