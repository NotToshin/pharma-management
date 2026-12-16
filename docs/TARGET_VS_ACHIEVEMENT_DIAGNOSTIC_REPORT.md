# Target vs. Achievement — Diagnostic Report

**Date:** 16 Dec 2026  
**Scope:** Target vs. Achievement screen (`/analytics/targets`), its API, permissions, and the data behind the "one MIO appears multiple times" report.  
**Status:** Fixed on 16 Dec 2026. Sections 3 and 6 describe the pre-fix code (line references are to that snapshot); see [section 7](#7-resolution-implemented-16-dec-2026) for the implementation and verification.

## 1. Bottom line

The screen is built on **quota rows** (`TerritoryTarget`: one row per MIO × territory × fiscal year), but the ledger, KPI labels, and chart present it as a list of **MIOs**. Nothing groups those quota rows by MIO, and nothing guarantees that a quota is unique per MIO/territory/year. Therefore:

1. **The repeated MIO is expected from the current data model.** A MIO with quotas in two territories, quotas in two fiscal years, or duplicate quota rows is rendered once per row in the ledger, again per row in the chart, and counted once per row in the KPI cards. The same orders can also be counted in more than one row.
2. **MIO logins currently cannot use the feature at all.** In the configured database the MIO role has `Target Vs Achievement` `read = false`, so the API denies the request and the app shell treats the page as inaccessible.
3. **Even if that permission is granted, an MIO sees different achievement totals than an administrator.** For the only target in the configured database, the administrator view shows **৳27,000** achieved from 2 orders, while the MIO login for the same person shows **৳0**. This is reproducible and is a code defect in the order-scope logic, not a display issue.
4. Several secondary defects make the feature unreliable: all fiscal years are shown together, achievements ignore fiscal-year boundaries, the saved "Realized Baseline" is silently discarded once any order exists, and sums/chart counts are per quota row rather than per officer/order.

The duplicate-row symptom is **not present in the currently configured local database** (there is exactly one quota row). The mechanisms that create it are in the code and will appear as soon as more target rows exist.

## 2. What was verified

| Check | Result |
| --- | --- |
| Quota targets in the configured database | 1 (`Yeasin`, `Dhaka North`, target ৳50,000, `Fiscal Year 2026`, baseline ৳0) |
| Duplicate target signatures (MIO + territory + fiscal year) | None |
| Staff / MIO zone allocations / orders / clients | 3 / 0 / 9 / 1 |
| MIO system users | 2 (`Yeasin`, `Rohim`) |
| Direct service call, unrestricted (admin) scope | 1 row, target ৳50,000, achieved **৳27,000**, 2 matching orders, 54% |
| Direct service call, `Yeasin` MIO scope | 1 row, target ৳50,000, achieved **৳0**, 0 matching orders, 0% |
| Orders that make up the ৳27,000 | 2 `Delivered & Invoiced` orders of ৳18,000 + ৳9,000 in Dhaka North, both with `assignedMio = "General MIO"` |
| MIO role permission row for `Target Vs Achievement` | `read = false`, `create/edit/delete = false`; overview grants are `true` |
| Local runtime at inspection time | Frontend listening on `:3000`; API on `:5000` not listening, while the frontend API URL points to `http://localhost:5000/api` |

If the page is currently failing to load with a network toast, the API process not running is the immediate cause of that particular symptom.

## 3. Findings

### F1 — The ledger is quota-row based, not MIO based (primary cause of repeated MIO)

`getAllTargets` loads every matching `TerritoryTarget` document (no grouping or distinct MIO step) and maps each document to one row with `id: target.id` (`backend/src/services/territoryTargetService.ts:60-65`, `130-194`, `265-290`). The frontend renders that array directly (`frontend/app/analytics/targets/page.tsx:1294-1454`).

The same per-row model is used for the outputs that are labelled as MIO/officer metrics:

- Chart: one bar per quota row, labelled with only the first word of the MIO name (`territoryTargetService.ts:255-263`).
- "Behind Quota Target" card: labelled "Officers", but the count is a count of quota rows (`territoryTargetService.ts:250`; `targets/page.tsx:1007-1025`).
- `totalCount` / `activeZonesCount`: quota-row counts (`territoryTargetService.ts:278-279`).
- Top performer: selected among quota rows, not MIOs (`territoryTargetService.ts:246-249`).

A quota is created per MIO + territory + fiscal year. The duplicate check in `createTarget` only compares rows with the **same territory, same MIO, and same fiscal year** (`territoryTargetService.ts:449-459`). It intentionally allows the same MIO to have quotas in different territories and different years. Each of those rows will show the MIO again.

**This is the most likely explanation of "one MIO user is showing multiple times":** multiple quota rows for that MIO (multiple territories and/or years), not duplicate display logic. The chart labels can make this look worse because multiple rows for one MIO (or different "Md. …" MIOs) show the same short label.

### F2 — Duplicate quota rows are not prevented

There is no database uniqueness constraint on `TerritoryTarget` (`backend/prisma/schema.prisma:748-762`). Duplicate rows for the same MIO + territory + fiscal year can therefore be created by:

- Two concurrent create requests: `createTarget` does a non-atomic `findFirst` followed by `create` (`territoryTargetService.ts:449-504`).
- `updateTarget` changing the MIO, territory, or fiscal year onto an existing quota: it performs no collision check (`territoryTargetService.ts:526-578`).
- Any seed/import/manual write that bypasses the service.

Each duplicate document has its own `id`, so the ledger displays both and the achievement calculation counts the same orders once per duplicate. If duplicates do exist in the live deployment, this is the direct cause of repeated rows even for one territory.

### F3 — MIO and administrator scopes compute different achievements

Orders are filtered **before** MIO attribution is resolved:

```ts
prisma.order.findMany({
  where: ownerWhere(scope, "assignedMio"),
  ...
})
```

(`territoryTargetService.ts:66-78`). `ownerWhere` for an MIO is an exact (case-insensitive) match on `Order.assignedMio` (`backend/src/services/dataScopeService.ts:90-99`). The fallback attribution (`resolveOrderMio` using clients, zone allocations and target owners) only runs afterwards. That means an order with a legacy/placeholder value such as `General MIO` or `Unassigned` is:

- included for an administrator and attributed to the MIO via the fallback, but
- completely invisible to the MIO's own session before the fallback is ever applied.

Verified on current data:

| Scope | Matching orders | Achieved |
| --- | --- | --- |
| Administrator | 2 (`General MIO` orders in Dhaka North, ৳18,000 + ৳9,000) | ৳27,000 |
| MIO `Yeasin` | 0 | ৳0 |

This makes the MIO's Target vs. Achievement page disagree with the administrator's view for the same target. It also means MIO-side KPI cards and chart under-report. A fix must keep row-level security intact: attribute orders first, then restrict to the MIO's resolved ownership, or backfill explicit owner names on the placeholder orders/clients.

### F4 — The MIO role currently cannot read Target vs. Achievement

The configured database has this permission row for the `MIO_FIELD` role:

- `read = false`, `create/edit/delete = false`
- `overviewGrants` = `grossQuota`, `realizedAchieved`, `topMio`, `behindQuota`, `varianceChart` all `true`

`GET /api/targets` and `GET /api/targets/options` require `Target Vs Achievement` `read` (`backend/src/routes/territoryTargetRoutes.ts:20-30`). `requirePermission` checks the stored `read` flag (`backend/src/middlewares/authGuard.ts:277-311`). The frontend additionally checks `row.read` before allowing the route and before showing overview cards (`frontend/lib/permissions.ts:87-123`). Consequently the MIO role is blocked from the screen at both layers, despite the overview grants.

The intended maintenance script grants `read: true` for this module (`backend/scripts/grant-mio-scope-permissions.cjs:34-38`). The live row disagrees with that intent, which suggests the role matrix was saved/changed after the script or the script was never applied. This should be corrected through RBAC (or `npm run permissions:mio-scope` after confirming the business wants the MIO role to read this module).

### F5 — Fiscal years are not isolated

- The frontend never sends a `fiscalYear` filter; its list query only has division, territory, and status (`frontend/app/analytics/targets/page.tsx:203-208`, `281-284`). The backend therefore applies the default "all rows" behavior (`territoryTargetService.ts:27-29`).
- The page header is hard-coded to "Fiscal Year 2026" (`targets/page.tsx:703-709`).
- Creation hard-codes `"Fiscal Year 2026"` (`targets/page.tsx:453`), and the edit UI cannot change the year.
- Achievements aggregate every matching order regardless of order date or fiscal year (`territoryTargetService.ts:66-78`, `134-148`).

Once quotas exist for more than one year, the same MIO/territory appears once per year in the same ledger, and every year's row shows the same all-time achievement figure. This is another direct way to see a "duplicate" MIO. It also makes year-over-year quotas incomparable.

### F6 — Summary, chart, and "officer" counts double count

All aggregates are computed by summing quota rows (`territoryTargetService.ts:240-263`):

- `totalAchieved` and `totalMatchingOrders` add each row's achievement. If the same order matches two target rows for one MIO, it is counted twice.
- The matching predicate treats an order with no territory as matching **every** target row for that MIO (`territoryTargetService.ts:135-138`: the `!normalizeAssignment(order.territory)` branch returns true). With multiple targets, that order is included in each row.
- `underperformingCount` / `onTrackCount` count quota rows, while the UI calls them "Officers".
- The chart is one bar per quota row, not one bar per MIO.

Even after the display is grouped by MIO, totals must count distinct order IDs (and distinct MIOs for officer counts) to avoid inflated numbers.

### F7 — The "Realized Baseline" is silently discarded

The achievement rule is:

```ts
const achievedRaw =
  attributableOrders.length > 0 ? ordersRealized : target.achievedAmount || 0;
```

(`territoryTargetService.ts:147-148`).

If there is any attributable order, live delivered-order value replaces the stored baseline entirely. If the only attributable orders are not delivered yet (`attributableOrders.length > 0` but no `Delivered & Invoiced` orders), `ordersRealized` is 0 and the saved baseline is ignored. Only when there are no attributable orders at all does the baseline appear. The add/edit forms label this field "Realized Baseline" (`targets/page.tsx:862-878`, `1541-1552`), so users will see a baseline they entered disappear as soon as an order exists. The business rule needs to be explicit: baseline plus live orders, baseline only when no live orders, or remove the baseline field.

### F8 — Secondary duplication and identity issues

- **MIO picker:** `getTargetOptions` builds its MIO list with a map keyed by the exact trimmed name, without case or internal-whitespace normalization (`territoryTargetService.ts:339-388`). The same person stored as `Md. Karim` and `md. karim` (or with different internal spacing) appears twice in the Add/Edit MIO dropdown. This is a real duplicate-option defect, though it does not create ledger rows.
- **Chart labels:** the chart uses only the first word of the MIO name (`territoryTargetService.ts:255-263`), so different MIOs sharing a prefix (commonly `Md.`) produce visually repeated chart labels.
- **Profile enrichment:** `empId` and `phone` are looked up only in Staff and MioZoneAllocation (`territoryTargetService.ts:159-160`), not in the login account. A target for a login that has no Staff row (as with `Yeasin` in the current data) shows no employee ID/phone and the generic "Field Force" label.
- **Order status:** achievement counts only the exact status `Delivered & Invoiced` (`territoryTargetService.ts:139-140`). Finance Overview counts both `Delivered & Invoiced` and `Settled` as settled sales (`backend/src/services/financeOverviewService.ts:90`, `128`). If `Settled` is a legitimate post-delivery state in this workflow, those orders silently drop out of achievement. Confirm the intended status list.

## 4. Recommended fix order

### P0 — required for correct behavior

1. **Decide the ledger grain and enforce it server-side.**
   - If this screen is about MIOs (current titles, KPI copy, and chart say so), aggregate quota rows into one row per MIO per fiscal year: sum the territory quotas, attribute each order once, and produce one chart point per MIO.
   - If quota-level rows are required for operations, keep one row per MIO × territory but group them under an MIO heading, label them as quotas, and rename the officer KPI counts to "quotas". In either case, the summary's officer counts must count distinct MIOs.
2. **Make "one quota per MIO + territory + fiscal year" enforceable.**
   - Add a canonical, normalized MIO owner key and a unique constraint with territory and fiscal year, or an equivalent DB-enforced key.
   - Run a read-only duplicate report before cleanup; deduplicate deliberately, keeping the intended row and recording an audit trail. Do not run a full `prisma db push` — the project has known schema/index drift; use a targeted migration for this index.
   - Add the same collision check to `updateTarget`, and wrap create/update collision handling so concurrent writes cannot create duplicates.
3. **Fix MIO/admin achievement parity.**
   - Load the relevant orders, run `resolveOrderMio`, then apply the MIO scope on the resolved owner (or backfill explicit `assignedMio` values on placeholder orders/clients/targets so the existing pre-filter is correct).
   - Ensure each order is counted once across the whole response, including in `totalMatchingOrders` and the `Settled` status question.
   - Add a regression test comparing admin and MIO results for the same target.
4. **Restore MIO read access deliberately.** Review the RBAC matrix and apply `npm run permissions:mio-scope` (or grant via the UI) so the MIO role has `read` on Target Vs Achievement. The current overview grants alone are insufficient.
5. **Add fiscal-year scoping end to end.** Provide a year selector (or default to the current year), send it to the API, use it to filter targets and orders, and replace the hard-coded year in the header/create payload.

### P1 — correctness/quality follow-ups

6. Compute summary and chart from **distinct order IDs** and **distinct MIOs**; label the chart with the full MIO name, optionally qualifying the territory.
7. Define and implement the baseline rule, and make the form text match it.
8. Normalize MIO names in the picker and in lookup maps (case, surrounding/internal whitespace); include the login account in profile enrichment.
9. Add tests for: duplicate prevention, multi-territory MIO aggregation, fiscal-year filtering, admin/MIO parity, blank-territory orders, and baseline behavior.

## 5. How to confirm the live duplicate data

Run this read-only check against the deployment database (or the database the affected user is on) before changing data:

```js
// backend, read-only
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const norm = (v) => (v || "").trim().replace(/\s+/g, " ").toLowerCase();

const targets = await prisma.territoryTarget.findMany();
const groups = new Map();
for (const t of targets) {
  const key = [norm(t.mioName), t.territoryId || norm(t.territory), norm(t.fiscalYear)].join("|");
  groups.set(key, [...(groups.get(key) || []), t]);
}
console.log([...groups.entries()].filter(([, rows]) => rows.length > 1));

await prisma.$disconnect();
```

Also check the MIO role row:

```js
const role = await prisma.systemRole.findFirst({ where: { code: "MIO_FIELD" } });
const perm = await prisma.rolePermission.findUnique({
  where: { roleId_module: { roleId: role.id, module: "Target Vs Achievement" } },
});
console.log(perm.read, perm.overviewGrants);
```

If `groups` contains a MIO with multiple rows, compare the row IDs/territories/years with the user's report: those are the rows making the MIO appear repeatedly. If the rows are legitimately separate territories, the fix is the UI/API aggregation choice in P0-1; if they have the same territory and year, it is a duplicate-data problem covered by P0-2.

## 6. Evidence index

| File | Relevant lines | What it shows |
| --- | --- | --- |
| `backend/src/services/territoryTargetService.ts` | 22-36, 60-65 | Per-scope target query; no MIO grouping |
| `backend/src/services/territoryTargetService.ts` | 66-78, 130-148 | Orders pre-filtered by owner; attribution and achievement calculation |
| `backend/src/services/territoryTargetService.ts` | 162-194, 255-290 | Row payload, chart, and summary aggregation |
| `backend/src/services/territoryTargetService.ts` | 339-388 | Case-sensitive MIO option map |
| `backend/src/services/territoryTargetService.ts` | 449-459, 526-578 | Create duplicate check; update without collision check |
| `backend/prisma/schema.prisma` | 748-762 | `TerritoryTarget` has no unique constraint |
| `backend/src/services/dataScopeService.ts` | 90-99 | `ownerWhere` exact `assignedMio` filter |
| `backend/src/routes/territoryTargetRoutes.ts` | 20-30 | Target routes require `read` |
| `backend/src/middlewares/authGuard.ts` | 277-311 | Permission enforcement |
| `frontend/lib/permissions.ts` | 87-123 | Page access requires the row's `read` flag |
| `frontend/app/analytics/targets/page.tsx` | 203-208, 281-284 | List query has no fiscal-year filter |
| `frontend/app/analytics/targets/page.tsx` | 453, 703-709 | Hard-coded fiscal year |
| `frontend/app/analytics/targets/page.tsx` | 1294-1454 | One table row per API target record |
| `backend/scripts/grant-mio-scope-permissions.cjs` | 34-38 | Intended MIO read grant |
| `backend/src/services/financeOverviewService.ts` | 90, 128 | Finance treats `Settled` as settled sales |

The live database had only one target row when this report was written, so the repeated-MIO symptom could not be reproduced from current local data; the report identifies the exact code paths and data conditions that produced it and how to confirm them on the affected environment.

## 7. Resolution (implemented 16 Dec 2026)

1. **One ledger row per MIO per fiscal year.** `getAllTargets` now resolves order attribution before MIO scoping, groups quota documents by normalized MIO + fiscal year, nests territory quotas in `quotas`, and computes summary cards and the chart from the grouped rows. The frontend shows the territory breakdown and routes edit/delete actions to the individual quota.
2. **Quota uniqueness.** `TerritoryTarget` has a unique `(mioName, territory, fiscalYear)` index. `createTarget` still updates an existing quota, `updateTarget` now rejects a collision, and `npm run targets:indexes` checks duplicate groups and creates only that index (dry-run default).
3. **MIO/admin parity.** Orders are attributed with the shared fallback before the MIO owner filter; `General MIO`/`Unassigned` orders now count for the same MIO on both screens. Verified against the live data: administrator and MIO `Yeasin` both report ৳27,000 from 2 orders for the Dhaka North target.
4. **MIO access.** The MIO role grant was applied; `Target Vs Achievement` now has `read = true` and all five overview cards remain granted.
5. **Fiscal year.** The list supports a fiscal-year filter, the UI has a year selector defaulting to the current year, create uses the selected year, and achievement only counts orders dated in the target year. Fiscal-year labels are no longer hard-coded.
6. **Baseline and totals.** The stored `achievedAmount` is an additive offline baseline on top of live `Delivered & Invoiced`/`Settled` orders. Distinct order IDs are counted once across grouped quotas; `Settled` orders are included. The UI labels the baseline and shows it in the total.
7. **Cleanup.** MIO options collapse case/whitespace variants and exclude placeholder owners. The chart uses the full MIO name. Regression tests were added in `backend/scripts/test-target-accounting.cjs`.
8. **Verification run:** `npm run test:targets` (7 passing), `npm run test:territories` (40 passing), `npm run test:orders` (20 passing), `npm run test:routes` (216 endpoints, 0 unguarded), backend `tsc --noEmit`, frontend `tsc --noEmit`, and a direct live-data service check for admin/MIO parity.
