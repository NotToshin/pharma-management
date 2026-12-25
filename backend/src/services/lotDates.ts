import { AppError } from "../errors";

export function calendarTime(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export function validateLot(batch: string, manufactured: string, expires: string) {
  const mfg = calendarTime(manufactured);
  const expiry = calendarTime(expires);
  if (!batch?.trim() || !Number.isFinite(mfg) || !Number.isFinite(expiry)) {
    throw new AppError("Enter the printed batch number and both dates in YYYY-MM-DD format.", 400);
  }
  if (mfg > Date.now() || expiry <= mfg || expiry <= Date.now()) {
    throw new AppError("Manufacture cannot be in the future. Expiry must be after manufacture and today.", 400);
  }
}
