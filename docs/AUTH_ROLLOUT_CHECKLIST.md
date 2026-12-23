# Auth Rollout Checklist

Branch `feat/auth-security-hardening`. Code is complete locally and verified against the temporary verification database; nothing is committed, deployed, or written to production. Every production write remains gated by backup, dry-run review, and explicit approval.

## Production schema state (read-only inspection, 14 Dec 2026)

- Database `pharma_management`; 28 collections. `Product`, `ProductBatch`, `Session`, and `LoginAttempt` exist but are empty.
- A failed full `prisma db push` created those four collections but none of their secondary indexes. 31 of 73 expected secondary indexes are present.
- Missing auth indexes: `Session_userId_idx`, `Session_refreshTokenHash_idx`, `LoginAttempt_key_key` (unique), `LoginAttempt_expiresAt_idx`. Both auth collections were empty.
- `DeliveryCollection.receiptNo` still has two duplicate values: `AKP-INV-SO-2026-0001` (×2) and `AKP-INV-SO-2026-0002` (×2). The duplicates are orphan historical register rows; each has exactly one live-order row with the same receipt number.
- Role code is still `SUPERADMIN`; `SystemUser.refreshTokenHash` remains on 9 documents. No session documents exist.
- Backup: `backups/pharma_management-before-auth-migration.archive.gz` (git-ignored) restored into `pharma_management_backup_verify` with matching counts. A fresh pre-index backup was also taken and verified on 14 Dec 2026: `backups/pharma_management-before-auth-index-apply-2026-12-14.archive.gz` (45,096 bytes, SHA-256 `db137f1727e947f814609bfbfd3def04521e37be541d0c71e76cc31b4448d463`); all 16 compared collections matched (Session/LoginAttempt/Product/ProductBatch 0; SystemUser 10, Client 23, Order 27, DeliveryCollection 29, AuditLog 102).

## Release split

### This release — auth-only schema step

Do **not** run a full `prisma db push`, seed, or legacy-field cleanup.

1. Take a fresh backup and restore it to a separate verification database.
2. Run the auth-index script dry-run (`npm run auth:indexes`) and review the four definitions/counts.
3. Only after approval run `npm run auth:indexes -- --apply --i-understand-production` (writes exactly the four auth indexes).
4. Rename the role only inside the deploy window, immediately before deploying the API that requires `SUPER_ADMIN`:
   `npm run auth:migrate -- --rename-role --apply --i-understand-production`.
5. Verify counts unchanged and the four indexes present.

The auth release only requires the two empty auth collections and the four indexes above; it does not depend on the other 38 missing indexes or on `Product`/`ProductBatch` indexes.

### Later release(s)

- Duplicate receipt-number correction (`npm run collections:fix-receipts`, dry-run preview) after business approval; never delete or alter financial amounts automatically.
- Full index release for the remaining 38 indexes after reviewing duplicate checks and write cost.
- Legacy cleanup: `npm run auth:migrate -- --cleanup-legacy-field --apply --i-understand-production` only after new sessions are proven in production.

## Remaining schema-drift plan (38 non-auth indexes)

At inspection, 38 of the 42 missing indexes are not auth-required:

| Collection | Missing | Unique constraints needing data review |
|---|---:|---|
| DeliveryCollection | 13 | `receiptNo` — **blocked by duplicates** |
| ExpenseVoucher | 5 | `voucherNo` — no duplicates |
| FinancialAccount | 1 | `accountTitle` — no duplicates |
| JournalTransaction | 3 | `refCode` — no duplicates |
| Product | 2 | `skuCode` — empty collection |
| ProductBatch | 4 | `productId + batchNumber` — empty collection |
| PartySettlement | 1 | — |
| Wholesaler | 1 | — |
| SystemUser | 1 | — |
| AuditLog | 5 | `auditRef` — no duplicates |
| MioZoneAllocation | 1 | — |
| TerritoryTarget | 1 | — |

- **Safe additive indexes (31 non-unique):** DeliveryCollection (12), ExpenseVoucher (4), JournalTransaction (2), Product (1), ProductBatch (3), PartySettlement (1), Wholesaler (1), SystemUser (1), AuditLog (4), MioZoneAllocation (1), TerritoryTarget (1).
- **Unique indexes (7):** all except DeliveryCollection and ProductBatch currently have no duplicate data; Product/ProductBatch are empty. DeliveryCollection receiptNo remains unsafe until the correction script is approved.
- **Performance benefit:** removes COLLSCAN/SORT on list filters, MIO scope, dates and statuses; the largest expected wins are Order/Client/Doctor/Staff/Salary/Territory lists and AuditLog queries.
- **Write cost:** additive indexes increase write cost and M0 storage; DeliveryCollection's 13 indexes (and AuditLog's five) should be reviewed for redundancy before the index release. Do not mix the full index release with the auth deploy.
- **Recommendation:** auth indexes now; remaining indexes in a separate, reviewed index release (or a bounded `prisma db push` only after the duplicate correction and full schema diff review).

## Local verification (branch state)

| Check | Result |
|---|---|
| Backend `npm run build` / frontend `npm run typecheck` / `npm run build` | ✅ pass |
| `test:auth` | 17/17 (includes production fail-closed throttle test) |
| `test:options` | 8/8 (empty matrix 403 on all pickers, minimal keys, MIO scope, RBAC email picker, administrator-only settlement accounts) |
| `test:migration`, `test:not-found`, `test:staff`, `test:orders`, `test:collections`, `test:profit-loss`, `test:territories` | 5/9/11/20/10/6/40 pass |
| `test:routes` | 218 endpoints · 216 authenticated · 212 permissioned · 2 public · 4 auth-only · 0 unguarded |
| Frontend lint | ESLint 10 toolchain crash fixed by pinning ESLint 9 (compatible with `eslint-plugin-react`); lint now runs and reports **228 pre-existing errors / 133 warnings** (mostly `no-explicit-any` and `react-hooks/set-state-in-effect`); not fixed in this release |
| Real-Mongo verification (temporary `pharma_management_backup_verify`, role rename applied to the copy only) | session rotate/grace/reuse, second-device revoke-all, absolute expiry, throttle lock + concurrent CAS = pass; `Session` stores `revokedAt: null` (required for CAS on Mongo) |
| Real-browser checks (production builds, temporary copy, CSP without bypass) | Super login, HttpOnly/Secure/SameSite cookies, no JS-visible tokens, expiry + missing-access renewal, second-device independence, UI logout, empty-matrix login blocked with no-module message, MIO scope (own client visible/others hidden), avatar `w_96,h_96` transform loaded, upload signature 200 — all pass; CSP had one Zod `Function("")` probe violation fixed by `z.config({ jitless: true })`, then zero violations on tested pages. Live Cloudinary asset upload not executed (would write production media). |
| RBAC role listing | 39 → 3 Prisma queries, 5.07 s → ~1.1 s on the remote DB; still above 500 ms locally due to ~90 ms/query round trips |
| Auth `/me` | duplicate session read removed; session+user+role+permissions include measured at 4 Prisma queries on Mongo |
| Production auth-index dry-run | 4 indexes missing, counts 0/0, no writes |
| Duplicate-receipt dry-run | 2 orphan rows identified for renumbering, no writes |
| Post-fix performance harness | 5-run medians: Dashboard 2.68 s (was 4.57), RBAC 3.10 s (was 6.35), Clients 2.02 s (was 4.11), Finance Overview 2.01 s (was 2.99), Profit & Loss 2.26 s (was 3.38), Bank Ledger 2.45 s (was 4.81), Doctors 3.00 s (was 4.27). API counts: Doctors 9→5, Clients 9→6 (`/clients` duplicates 6→2: sidebar count + page list), Bank Ledger 8→5, Finance Overview 4→3, Staff 5 with no duplicate (client/staff aggregate endpoints added). Salary still makes two `/api/salary` calls (overview + page). |

Safari/Firefox/Incognito device checks, live Cloudinary upload, staging smoke, and serverless cold/region measurements still need a real deployment/operator. Production writes remain blocked on explicit approval.

## Known residuals (not blockers for the auth release)

- Salary still loads the full month list for KPIs/assigned-employee state alongside the paged table; add a `/api/salary/stats` projection and fetch the full list only on export.
- Audit hash-chain write still scans `auditRef` values; keep for this release and move to an atomic sequence next.
- Settlement open-bills loads all clients/wholesalers plus bills; paginate/aggregate in a later release.
- The full list/filter/sort index release remains separate; Production `Product`/`ProductBatch` are empty and unused by the auth flow. A full `prisma db push` rehearsal after receipt correction was not run.
- Frontend lint now runs but reports legacy lint debt (228 errors); frontend Safari/Firefox/Incognito and live Cloudinary upload checks remain for an operator.
