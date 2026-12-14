import { AuthUser, isUserSuperAdmin } from "./auth"

export type PermissionAction = "view" | "create" | "edit" | "delete" | "special"

const ACTION_FIELD: Record<string, string> = {
  view: "read",
  read: "read",
  create: "create",
  edit: "edit",
  update: "edit",
  delete: "delete",
  special: "specialGranted",
  specialgranted: "specialGranted",
}

/** Canonical matrix modules, longest route first when resolved. */
export const ROUTE_FEATURES: { prefix: string; feature: string }[] = [
  { prefix: "/settings/audit-logs", feature: "Audit Logs (21 CFR Compliant)" },
  { prefix: "/settings/rbac", feature: "Role Permissions (RBAC)" },
  { prefix: "/analytics/territories", feature: "Territory Sales Breakdown" },
  { prefix: "/analytics/targets", feature: "Target Vs Achievement" },
  { prefix: "/field-force/visit-logs", feature: "Doctor Visit Logs" },
  { prefix: "/field-force/zones", feature: "MIO Zone Allocation" },
  { prefix: "/doctors/database", feature: "Doctors List" },
  { prefix: "/inventory/adjustments", feature: "Stock Adjustments" },
  { prefix: "/inventory/ledger", feature: "Stock Inventory" },
  { prefix: "/procurement/orders", feature: "Wholesale Purchase Orders" },
  { prefix: "/logistics/orders", feature: "Sales Orders" },
  { prefix: "/sales/clients", feature: "Pharmacy Clients" },
  { prefix: "/finance/supplier-payments", feature: "Supplier Payments" },
  { prefix: "/finance/collections", feature: "Delivery Cash Collections" },
  { prefix: "/finance/profit-loss", feature: "Profit & Loss" },
  { prefix: "/finance/bank-ledger", feature: "Bank Accounts Ledger" },
  { prefix: "/finance/expenses", feature: "Payments" },
  { prefix: "/finance/payments", feature: "Payments" },
  { prefix: "/finance/overview", feature: "Treasury Overview" },
  { prefix: "/hr/staff-directory", feature: "Staff Directory & Roles" },
  { prefix: "/hr/salary", feature: "Salary" },
  { prefix: "/dashboard", feature: "Dashboard" },
]

const LEGACY_ALIASES: Record<string, string[]> = {
  dashboard: ["executive dashboard"],
  "target vs achievement": ["target vs achievement"],
  "mio zone allocation": ["mio zone allocations"],
  "doctors list": ["master doctor database"],
  "stock inventory": ["active inventory ledger fefo", "active inventory ledger"],
  "wholesale purchase orders": ["wholesaler purchase orders"],
  "sales orders": ["delivery logistics orders"],
  "treasury overview": ["treasury finance overview"],
  payments: ["expense vendor payments"],
  salary: ["payroll salary"],
  "audit logs 21 cfr compliant": ["audit logs 21 cfr part 11"],
}

export function normalizeModuleName(value: string): string {
  return (value || "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

export function featureForPath(pathname: string): string | null {
  const match = ROUTE_FEATURES.find(
    (entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`)
  )
  return match?.feature ?? null
}

function permissionMatches(moduleName: string, feature: string): boolean {
  const moduleKey = normalizeModuleName(moduleName)
  const featureKey = normalizeModuleName(feature)
  if (!moduleKey || !featureKey) return false
  if (moduleKey === featureKey) return true
  const aliases = LEGACY_ALIASES[featureKey] || []
  return aliases.some((alias) => normalizeModuleName(alias) === moduleKey)
}

/**
 * Role matrix check.
 * Super administrators (server-provided flag) always pass.
 * An empty matrix denies every catalogued module: the API fails closed, so the
 * UI must too. A role that may see a page must have a permission row for it.
 */
export function userCan(
  user: AuthUser | null | undefined,
  feature: string,
  action: PermissionAction | string
): boolean {
  if (!user) return false
  if (isUserSuperAdmin(user)) return true

  const permissions = Array.isArray(user.permissions) ? user.permissions : []
  if (permissions.length === 0) return false

  const row = permissions.find((permission) =>
    permissionMatches(permission?.module || "", feature)
  )
  if (!row) return false

  const rawAction = String(action || "")
  if (rawAction.toLowerCase().startsWith("overview:")) {
    // A card can only be visible inside a Dashboard the role can read.
    if (!row.read) return false
    const key = rawAction.slice("overview:".length)
    const grants = row.overviewGrants
    if (!grants || typeof grants !== "object" || Array.isArray(grants) || !(key in grants)) {
      return Boolean(row.read || row.specialGranted)
    }
    return Boolean(grants[key])
  }

  const field = ACTION_FIELD[rawAction.toLowerCase()] || "read"
  // Page access is the row's read flag. `overviewGrants` only choose which
  // Dashboard cards render once the page itself is allowed; they must never
  // grant the page when read is false.
  if (field === "read" && normalizeModuleName(feature) === "dashboard") {
    return Boolean(row.read)
  }
  return Boolean(row[field])
}

/**
 * Canonical sidebar order used to choose the first page an operator may open.
 * `/dashboard` is first, so users who can see it still land there; everyone
 * else falls through to the first module their role can view.
 */
export const NAVIGABLE_ROUTES = [
  "/dashboard",
  "/analytics/targets",
  "/analytics/territories",
  "/field-force/zones",
  "/doctors/database",
  "/field-force/visit-logs",
  "/procurement/orders",
  "/inventory/ledger",
  "/inventory/adjustments",
  "/logistics/orders",
  "/sales/clients",
  "/finance/profit-loss",
  "/finance/overview",
  "/finance/bank-ledger",
  "/finance/collections",
  "/finance/supplier-payments",
  "/finance/expenses",
  "/hr/staff-directory",
  "/hr/salary",
  "/settings/rbac",
  "/settings/audit-logs",
] as const

/** Unknown routes stay allowed, matching the app shell's view check. */
export function canAccessPath(
  user: AuthUser | null | undefined,
  pathname: string
): boolean {
  const feature = featureForPath(pathname.split("?")[0])
  return feature ? userCan(user, feature, "view") : true
}

/**
 * First route in sidebar order the operator can open. Returns null only when no
 * catalogued module is granted, so callers can fall back to the access-denied
 * screen instead of redirecting in a loop.
 */
export function firstAccessibleRoute(
  user: AuthUser | null | undefined
): string | null {
  for (const path of NAVIGABLE_ROUTES) {
    const feature = featureForPath(path)
    if (feature && userCan(user, feature, "view")) return path
  }
  return null
}

/**
 * Post-login destination: the page the operator originally requested when
 * allowed, otherwise the first module assigned to their role.
 */
export function resolveLandingRoute(
  user: AuthUser | null | undefined,
  fromUrl?: string | null
): string | null {
  const candidate = (fromUrl || "").trim()
  if (
    candidate.startsWith("/") &&
    !candidate.startsWith("//") &&
    canAccessPath(user, candidate)
  ) {
    return candidate
  }
  return firstAccessibleRoute(user)
}
