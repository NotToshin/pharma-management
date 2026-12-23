import type { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../types/express";
import { AppError } from "../errors";
import { isSuperAdminCode } from "../constants/security";

/**
 * Row-level data scope for the MIO-facing sales screens.
 *
 * - Super administrators and administrators see every row.
 * - An MIO (`MIO_FIELD` / "Medical Information Officer") sees only rows owned
 *   by their login name: `Order.assignedMio`, `Client.assignedMio`,
 *   `TerritoryTarget.mioName`, and `Doctor.assignedMio`.
 * - Every other role keeps the historic unrestricted behaviour. Territory is an
 *   assignment, not an authorization grant.
 * - Expense vouchers use a separate creator scope below: every non-administrator
 *   (including MIO and ordinary operator roles) sees only rows they created.
 *
 * Services receive the resolved scope instead of the request so they stay
 * HTTP-agnostic. Missing scope defaults to unrestricted for internal callers;
 * every HTTP controller resolves it from `req.user` after `requireAuth()`.
 */
export interface DataScope {
  unrestricted: boolean;
  isMio: boolean;
  mioName: string | null;
}

export const UNRESTRICTED_SCOPE: DataScope = {
  unrestricted: true,
  isMio: false,
  mioName: null,
};

export interface CreatorScope {
  unrestricted: boolean;
  ownerName: string | null;
}

export const UNRESTRICTED_CREATOR_SCOPE: CreatorScope = {
  unrestricted: true,
  ownerName: null,
};

export const normalizeOwnerName = (value?: string | null): string =>
  (value || "").trim().replace(/\s+/g, " ").toLowerCase();

const roleKey = (value?: string | null): string =>
  (value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const ADMIN_ROLE_KEYS = new Set([
  "ADMIN",
  "ADMINISTRATOR",
]);

export const isAdministratorUser = (user: AuthenticatedUser): boolean => {
  if (isSuperAdminCode(user.role?.code)) return true;
  const keys = [roleKey(user.role?.code), roleKey(user.role?.name)];
  return keys.some((key) => ADMIN_ROLE_KEYS.has(key));
};

const isMio = (user: AuthenticatedUser): boolean => {
  const keys = [roleKey(user.role?.code), roleKey(user.role?.name)];
  return keys.some(
    (key) => key === "MIO" || key === "MIOFIELD" || key.includes("MEDICALINFORMATION")
  );
};

/**
 * Resolves creator ownership for modules such as expense vouchers.
 * Administrators and super administrators see every row; every other role is
 * limited to rows whose owner name matches the authenticated operator.
 */
export const resolveCreatorScope = (
  user?: AuthenticatedUser | null
): CreatorScope => {
  if (!user) {
    throw new AppError("Authentication required.", 401);
  }

  if (isAdministratorUser(user)) {
    return { unrestricted: true, ownerName: null };
  }

  const name = (user.name || "").trim().replace(/\s+/g, " ");
  if (!name) {
    throw new AppError(
      "This account has no operator name, so its rows cannot be scoped. Contact system administration.",
      403
    );
  }
  return { unrestricted: false, ownerName: name };
};

/**
 * Exact-owner filter for a creator-owned string column (`preparedBy`).
 * Restricted scopes without an identity match nothing instead of everything.
 */
export const creatorOwnerWhere = (
  scope: CreatorScope,
  field: string
): Record<string, any> => {
  if (scope.unrestricted) return {};
  if (!scope.ownerName) return { id: { in: [] } };
  return {
    [field]: { equals: scope.ownerName, mode: "insensitive" },
  };
};

export const creatorOwnsRow = (
  scope: CreatorScope,
  owner?: string | null
): boolean => {
  if (scope.unrestricted) return true;
  if (!scope.ownerName || !owner) return false;
  return normalizeOwnerName(owner) === normalizeOwnerName(scope.ownerName);
};

/** Out-of-scope creator-owned rows return 404 so the API does not disclose them. */
export const assertOwnsCreatorRow = (
  scope: CreatorScope,
  owner: string | null | undefined,
  label: string
): void => {
  if (!creatorOwnsRow(scope, owner)) {
    throw new AppError(`${label} not found`, 404);
  }
};

/**
 * Resolves the caller's row scope. Called only from controllers that already ran
 * `requireAuth()`, so a missing user means the route was wired incorrectly.
 */
export const resolveDataScope = (user?: AuthenticatedUser | null): DataScope => {
  if (!user) {
    throw new AppError("Authentication required.", 401);
  }

  if (isAdministratorUser(user)) {
    return { unrestricted: true, isMio: false, mioName: null };
  }

  if (isMio(user)) {
    const name = (user.name || "").trim().replace(/\s+/g, " ");
    if (!name) {
      throw new AppError(
        "This MIO account has no operator name, so its field data cannot be scoped. Contact system administration.",
        403
      );
    }
    return { unrestricted: false, isMio: true, mioName: name };
  }

  // Managers, finance, and other operational roles keep full visibility.
  return { unrestricted: true, isMio: false, mioName: null };
};

export const isRestricted = (scope: DataScope): boolean => !scope.unrestricted;

/**
 * Exact-owner filter for a string ownership column (`assignedMio`, `mioName`).
 * Restricted scopes without an identity match nothing instead of everything.
 */
export const ownerWhere = (
  scope: DataScope,
  field: "assignedMio" | "mioName"
): Record<string, any> => {
  if (scope.unrestricted) return {};
  if (!scope.mioName) return { id: { in: [] } };
  return {
    [field]: { equals: scope.mioName, mode: "insensitive" },
  };
};

export const ownsRow = (scope: DataScope, owner?: string | null): boolean => {
  if (scope.unrestricted) return true;
  if (!scope.mioName) return false;
  return normalizeOwnerName(owner) === normalizeOwnerName(scope.mioName);
};

export const adminOnlyOwner = (scope: DataScope): string | null =>
  scope.unrestricted ? null : scope.mioName;

/** Out-of-scope rows return 404 so the API does not disclose their existence. */
export const assertOwnsRow = (
  scope: DataScope,
  owner: string | null | undefined,
  label: string
): void => {
  if (!ownsRow(scope, owner)) {
    throw new AppError(`${label} not found`, 404);
  }
};

/** Parses the MIO segment out of the legacy `"<territory> / MIO: <name>"` label. */
export const extractMioName = (territoryAndMio?: string | null): string | null => {
  const value = (territoryAndMio || "").trim();
  if (!value) return null;
  const match = /MIO:\s*(.+)$/i.exec(value);
  const name = match?.[1]?.trim();
  return name ? name : null;
};

/**
 * Doctor ownership is the explicit `assignedMio`, with the legacy combined
 * `territoryAndMio` label as the fallback for rows written before that column.
 */
export const doctorOwnerName = (doctor: {
  assignedMio?: string | null;
  territoryAndMio?: string | null;
}): string | null => {
  const explicit = doctor.assignedMio?.trim();
  return explicit || extractMioName(doctor.territoryAndMio);
};

export const doctorWhereForScope = (scope: DataScope): Prisma.DoctorWhereInput => {
  if (scope.unrestricted) return {};
  if (!scope.mioName) return { id: { in: [] } };

  const name = scope.mioName;
  // `assignedMio` is the explicit owner. Older rows only carry the combined
  // label, so the label match keeps them visible until the backfill runs.
  return {
    OR: [
      { assignedMio: { equals: name, mode: "insensitive" } },
      { territoryAndMio: { contains: `MIO: ${name}`, mode: "insensitive" } },
    ],
  };
};

/** Builds the canonical label written on MIO-created doctors. */
export const doctorTerritoryAndMio = (
  territory: string | null | undefined,
  mioName: string
): string => {
  const cleanTerritory = (territory || "").trim();
  return cleanTerritory ? `${cleanTerritory} / MIO: ${mioName}` : `MIO: ${mioName}`;
};
