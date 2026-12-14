# Performance measurement summary

Measured at 2026-12-12T17:53:18.497Z against local production builds (frontend :3010, API :5001, dev MongoDB).

## Module pages (warm median of 5 runs)

| Route | Ready ms | p95 ms | TTFB | FCP | LCP | API calls | Preflights | Cold JS KB | Transfer KB | Prisma calls | Slowest API | Rating |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| /dashboard | 4572 | 6478 | 32 | 564 | 2880 | 3 | 3 | 355 | 51 | 18 | /api/dashboard/telemetry (1621ms) | slow |
| /analytics/targets | 4012 | 8279 | 50 | 688 | 2204 | 4 | 4 | 0 | 58 | 24 | /api/targets (1036ms) | slow |
| /analytics/territories | 3260 | 3439 | 36 | 324 | 1240 | 3 | 0 | 0 | 58 | 15 | /api/territory-analytics (934ms) | slow |
| /doctors/database | 4272 | 5019 | 44 | 324 | 1552 | 9 | 2 | 0 | 51 | 34 | /api/territories (1131ms) | slow |
| /field-force/visit-logs | 3772 | 6267 | 53 | 824 | 2016 | 7 | 7 | 0 | 49 | 26 | /api/doctors (1097ms) | slow |
| /inventory/ledger | 3598 | 4332 | 47 | 504 | 1904 | 4 | 0 | 0 | 46 | 17 | /api/inventory/stats (1272ms) | slow |
| /inventory/adjustments | 3033 | 3427 | 17 | 320 | 1332 | 5 | 0 | 0 | 48 | 17 | /api/clients (717ms) | slow |
| /logistics/orders | 4101 | 5345 | 36 | 356 | 1440 | 8 | 2 | 0 | 62 | 34 | /api/staff/options (1578ms) | slow |
| /sales/clients | 4110 | 5670 | 13 | 156 | 1176 | 9 | 2 | 0 | 51 | 34 | /api/clients (1257ms) | slow |
| /finance/overview | 2990 | 3149 | 15 | 224 | 1288 | 4 | 0 | 0 | 60 | 21 | /api/finance-overview/metrics (882ms) | acceptable |
| /finance/profit-loss | 3376 | 5503 | 30 | 324 | 2556 | 3 | 3 | 0 | 47 | 15 | /api/profit-loss (911ms) | slow |
| /finance/bank-ledger | 4811 | 5794 | 15 | 320 | 1708 | 8 | 3 | 0 | 79 | 41 | /api/account-ledger/transactions (1423ms) | slow |
| /finance/collections | 2963 | 3200 | 22 | 300 | 1196 | 7 | 0 | 0 | 64 | 29 | /api/staff/options (673ms) | acceptable |
| /finance/supplier-payments | 3122 | 4707 | 30 | 264 | 1084 | 5 | 0 | 0 | 67 | 23 | /api/settlements/open-bills (1316ms) | slow |
| /procurement/orders | 3150 | 3663 | 16 | 240 | 1408 | 8 | 0 | 0 | 55 | 28 | /api/account-ledger/accounts/options (772ms) | slow |
| /finance/payments | 2842 | 3231 | 13 | 204 | 1268 | 5 | 0 | 0 | 47 | 17 | /api/payments/metrics (728ms) | acceptable |
| /hr/staff-directory | 2484 | 2630 | 13 | 152 | 1008 | 5 | 0 | 0 | 51 | 20 | /api/staff (398ms) | acceptable |
| /hr/salary | 2469 | 2762 | 12 | 144 | 928 | 6 | 0 | 0 | 53 | 21 | /api/salary (595ms) | acceptable |
| /settings/rbac | 6350 | 6436 | 13 | 160 | 888 | 6 | 6 | 0 | 89 | 59 | /api/rbac/roles (5062ms) | critical |
| /settings/audit-logs | 3771 | 3852 | 11 | 164 | 900 | 4 | 0 | 0 | 46 | 15 | /api/audit-logs/stats (1718ms) | slow |

## Routes with data-ready timeouts / oddities


## Duplicate API calls per route (warm average)

- /doctors/database: GET /api/territories x3, GET /api/doctors x3
- /field-force/visit-logs: GET /api/visit-logs x2
- /sales/clients: GET /api/clients x6
- /finance/overview: GET /api/finance-overview/metrics x2
- /finance/bank-ledger: GET /api/account-ledger/accounts x2, GET /api/account-ledger/transactions x2, GET /api/account-ledger/metrics x2
- /hr/staff-directory: GET /api/staff x2
- /hr/salary: GET /api/salary x2

## API endpoints (median of 5, warm)

| Endpoint | Status | Median ms | p95 ms | Payload KB | Items | Prisma queries | DB ms |
|---|---|---|---|---|---|---|---|
| /api/auth/me | 200 | 261.3 | 268.4 | 11.0 | — | 3 | 257.8 |
| /api/dashboard/telemetry | 200 | 389.0 | 407.7 | 7.4 | — | 11 | 693.9 |
| /api/orders?limit=25 | 200 | 284.5 | 288.6 | 6.2 | 9 | 8 | 529.9 |
| /api/orders/stats | 200 | 286.3 | 296.7 | 0.2 | — | 6 | 428.7 |
| /api/clients?limit=25 | 200 | 286.7 | 296.2 | 0.7 | 1 | 4 | 335.1 |
| /api/clients/options | 200 | 283.3 | 291.8 | 0.3 | 1 | 3 | 276.3 |
| /api/doctors?limit=25 | 200 | 280.1 | 290.4 | 1.3 | 2 | 4 | 330.1 |
| /api/visit-logs?limit=25 | 200 | 281.1 | 285.5 | 0.2 | 0 | 4 | 330.7 |
| /api/inventory?limit=25 | 200 | 386.1 | 389.2 | 1.8 | 3 | 5 | 377.9 |
| /api/inventory/stats | 200 | 378.4 | 385.3 | 0.4 | — | 5 | 368.1 |
| /api/inventory/options | 200 | 277.8 | 279.7 | 0.9 | 3 | 3 | 272.8 |
| /api/stock-adjustments?limit=25 | 200 | 276.9 | 329.3 | 2.0 | 4 | 4 | 322.5 |
| /api/targets?limit=25 | 200 | 331.9 | 348.2 | 1.2 | — | 9 | 692.8 |
| /api/territory-analytics?limit=25 | 200 | 296.0 | 308.4 | 10.1 | — | 8 | 592.9 |
| /api/territories?limit=25 | 200 | 332.5 | 353.1 | 4.5 | 25 | 4 | 326.5 |
| /api/audit-logs?limit=25 | 200 | 550.0 | 668.0 | 73.5 | 25 | 5 | 706.5 |
| /api/salary?limit=25 | 200 | 380.3 | 392.7 | 4.2 | 3 | 4 | 420.6 |
| /api/staff?limit=25 | 200 | 387.0 | 407.2 | 2.9 | 3 | 5 | 428.8 |
| /api/staff/options | 200 | 330.6 | 336.6 | 0.6 | 3 | 3 | 331.4 |
| /api/rbac/roles | 200 | 5067.9 | 5197.7 | 30.0 | 2 | 39 | 4975.9 |
| /api/rbac/users?limit=25 | 200 | 386.2 | 395.2 | 3.0 | 6 | 6 | 555.4 |
| /api/finance-overview/metrics | 200 | 399.8 | 422.2 | 7.2 | — | 7 | 626.8 |
| /api/profit-loss | 200 | 346.0 | 347.4 | 4.5 | — | 8 | 581.1 |
| /api/account-ledger/accounts | 200 | 288.9 | 293.4 | 2.6 | 5 | 9 | 621.1 |
| /api/account-ledger/transactions?limit=25 | 200 | 384.2 | 405.3 | 18.8 | 23 | 4 | 423.2 |
| /api/collections?limit=25 | 200 | 338.6 | 353.1 | 6.8 | 9 | 5 | 385.9 |
| /api/collections/metrics | 200 | 288.3 | 298.6 | 0.5 | — | 8 | 557.1 |
| /api/payments?limit=25 | 200 | 286.9 | 294.0 | 0.2 | 0 | 4 | 350.6 |
| /api/procurement/orders?limit=25 | 200 | 300.3 | 362.5 | 6.9 | 5 | 5 | 397.9 |
| /api/wholesalers | 200 | 272.5 | 276.5 | 1.2 | 2 | 3 | 262.7 |
| /api/purchase-orders?limit=25 | 200 | 277.5 | 283.6 | 6.9 | 5 | 5 | 370 |

OPTIONS preflight: status 204, 3.0ms

## Creation flows (single request, includes auth guard + audit)

| Flow | Status | ms | Prisma queries | DB ms | Cleanup |
|---|---|---|---|---|---|
| client | 201 | 908.7 | 8 | 841.9 | 200 |
| doctor | 201 | 881.5 | 8 | 856.9 | 200 |
| territory | 201 | 813.1 | 7 | 795.6 | 200 |
| staff | 201 | 1520.1 | 10 | 1493.8 | 200 |
| salary | 201 | 1088.8 | 7 | 1070.1 | 200 |

## Database volume

| Collection | Count |
|---|---|
| systemUser | 3 |
| systemRole | 2 |
| rolePermission | 42 |
| session | 2 |
| staff | 3 |
| role | 2 |
| client | 1 |
| doctor | 2 |
| doctorVisitLog | 0 |
| order | 9 |
| inventoryBatch | 3 |
| productBatch | 3 |
| purchaseOrder | 5 |
| wholesaler | 2 |
| financialAccount | 5 |
| journalTransaction | 23 |
| deliveryCollection | 13 |
| expenseVoucher | 1 |
| partySettlement | 6 |
| salary | 8 |
| auditLog | 220 |
| territory | 45 |
| territoryTarget | 1 |
| mioZoneAllocation | 0 |
| stockAdjustment | 4 |

MongoDB: 27 collections, data 0.46 MB, indexes 3.30 MB.

## Index inventory (key fields)

- **SystemUser**: {"_id":1} {"email":1} {"territoryId":1}
- **Session**: {"_id":1}
- **Staff**: {"_id":1} {"empId":1} {"territoryId":1}
- **Client**: {"_id":1} {"clientCode":1} {"territoryId":1}
- **Doctor**: {"_id":1} {"bmdcRegNumber":1} {"territoryId":1}
- **Order**: {"_id":1} {"orderNumber":1} {"territoryId":1}
- **InventoryBatch**: {"_id":1} {"batchNumber":1} {"productId":1} {"brandName":1} {"expiryDate":1}
- **ProductBatch**: {"_id":1} {"expiryDate":1} {"batchNumber":1} {"inventoryBatchId":1} {"productId":1,"batchNumber":1}
- **PurchaseOrder**: {"_id":1} {"poNumber":1} {"status":1} {"wholesalerName":1} {"priority":1}
- **Wholesaler**: {"_id":1} {"wholesalerCode":1} {"name":1} {"territoryId":1}
- **FinancialAccount**: {"_id":1} {"accountTitle":1}
- **JournalTransaction**: {"_id":1} {"refCode":1} {"sourceAccountId":1} {"destinationAccountId":1}
- **DeliveryCollection**: {"_id":1} {"receiptNo":1} {"status":1} {"territory":1} {"chemistName":1} {"invoiceNo":1} {"territoryId":1} {"createdAt":1} {"paymentMethod":1} {"salesRepName":1} {"orderId":1} {"collectionDate":1} {"status":1,"createdAt":1} {"financialAccountId":1}
- **ExpenseVoucher**: {"_id":1} {"voucherNo":1} {"status":1} {"category":1} {"payeeType":1} {"payeeName":1} {"financialAccountId":1}
- **PartySettlement**: {"_id":1} {"paymentNumber":1} {"direction":1} {"partyName":1} {"status":1} {"financialAccountId":1}
- **Salary**: {"_id":1} {"staffId":1,"payPeriod":1}
- **AuditLog**: {"_id":1} {"auditRef":1} {"timestamp":1} {"module":1} {"severity":1} {"actorEmail":1}
- **Territory**: {"_id":1}
- **TerritoryTarget**: {"_id":1} {"territoryId":1}
- **MioZoneAllocation**: {"_id":1} {"territoryId":1}
- **StockAdjustment**: {"_id":1} {"adjustmentRef":1}

## Per-route API call detail (warm run 1)

### /dashboard
- GET /api/auth/me → 200, 573ms, 926B
- GET /api/clients?limit=1 → 200, 637ms, 925B
- GET /api/dashboard/telemetry → 200, 1187ms, 926B

### /analytics/targets
- GET /api/auth/me → 200, 952ms, 926B
- GET /api/clients?limit=1 → 200, 838ms, 925B
- GET /api/targets?page=1&limit=10&sortBy=territory&sortOrder=asc → 200, 763ms, 2169B
- GET /api/targets/options → 200, 1005ms, 8640B

### /analytics/territories
- GET /api/auth/me → 200, 292ms, 926B
- GET /api/clients?limit=1 → 200, 349ms, 925B
- GET /api/territory-analytics?sortBy=revenue&sortOrder=desc&page=1&limit=10 → 200, 447ms, 926B

### /doctors/database
- GET /api/auth/me → 200, 319ms, 926B
- GET /api/clients?limit=1 → 200, 290ms, 925B
- GET /api/territories → 200, 418ms, 926B
- GET /api/doctors?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 392ms, 925B
- GET /api/staff/options → 200, 485ms, 1636B
- GET /api/territories → 200, 852ms, 926B
- GET /api/doctors?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 396ms, 925B
- GET /api/territories → 200, 539ms, 926B
- GET /api/doctors?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 626ms, 925B

### /field-force/visit-logs
- GET /api/auth/me → 200, 323ms, 926B
- GET /api/clients?limit=1 → 200, 536ms, 925B
- GET /api/territories → 200, 550ms, 926B
- GET /api/visit-logs?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 518ms, 924B
- GET /api/visit-logs?limit=0 → 200, 551ms, 924B
- GET /api/doctors → 200, 545ms, 925B
- GET /api/staff/options?role=mio → 200, 647ms, 1636B

### /inventory/ledger
- GET /api/auth/me → 200, 351ms, 926B
- GET /api/clients?limit=1 → 200, 340ms, 925B
- GET /api/inventory?page=1&limit=10&sortBy=daysToExpiry&sortOrder=asc → 200, 450ms, 925B
- GET /api/inventory/stats → 200, 504ms, 925B

### /inventory/adjustments
- GET /api/auth/me → 200, 370ms, 926B
- GET /api/clients?limit=1 → 200, 492ms, 925B
- GET /api/stock-adjustments?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 351ms, 925B
- GET /api/stock-adjustments/metrics → 200, 302ms, 925B
- GET /api/inventory/options → 200, 332ms, 1883B

### /logistics/orders
- GET /api/auth/me → 200, 377ms, 926B
- GET /api/clients?limit=1 → 200, 365ms, 925B
- GET /api/territories → 200, 397ms, 926B
- GET /api/orders?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 420ms, 7376B
- GET /api/clients/options → 200, 343ms, 1278B
- GET /api/staff/options → 200, 464ms, 1636B
- GET /api/inventory/options → 200, 403ms, 1883B
- GET /api/orders/stats → 200, 954ms, 924B

### /sales/clients
- GET /api/auth/me → 200, 1246ms, 926B
- GET /api/clients?limit=1 → 200, 248ms, 925B
- GET /api/territories → 200, 468ms, 926B
- GET /api/clients?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 307ms, 925B
- GET /api/staff/options → 200, 758ms, 1636B
- GET /api/clients?limit=0 → 200, 484ms, 925B
- GET /api/clients?limit=1 → 200, 360ms, 925B
- GET /api/clients?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 799ms, 925B
- GET /api/clients?limit=1 → 200, 448ms, 925B

### /finance/overview
- GET /api/auth/me → 200, 339ms, 926B
- GET /api/clients?limit=1 → 200, 389ms, 925B
- GET /api/finance-overview/metrics?year=2026&month=11 → 200, 882ms, 926B
- GET /api/finance-overview/metrics?year=2026&month=11&page=1&limit=10&sortBy=date&sortOrder=desc → 200, 529ms, 926B

### /finance/profit-loss
- GET /api/auth/me → 200, 633ms, 926B
- GET /api/clients?limit=1 → 200, 756ms, 925B
- GET /api/profit-loss?from=2026-01-01&to=2026-12-31 → 200, 892ms, 5566B

### /finance/bank-ledger
- GET /api/auth/me → 200, 348ms, 926B
- GET /api/clients?limit=1 → 200, 801ms, 925B
- GET /api/account-ledger/accounts → 200, 1221ms, 925B
- GET /api/account-ledger/transactions?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 856ms, 926B
- GET /api/account-ledger/metrics → 200, 1025ms, 925B
- GET /api/account-ledger/accounts → 200, 788ms, 925B
- GET /api/account-ledger/transactions?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 1002ms, 926B
- GET /api/account-ledger/metrics → 200, 999ms, 925B

### /finance/collections
- GET /api/auth/me → 200, 653ms, 926B
- GET /api/clients?limit=1 → 200, 358ms, 925B
- GET /api/collections?page=1&limit=10 → 200, 424ms, 926B
- GET /api/collections/metrics → 200, 336ms, 1513B
- GET /api/account-ledger/accounts/options → 200, 366ms, 1582B
- GET /api/clients/options?limit=500 → 200, 341ms, 1278B
- GET /api/staff/options → 200, 673ms, 1636B

### /finance/supplier-payments
- GET /api/auth/me → 200, 299ms, 926B
- GET /api/clients?limit=1 → 200, 313ms, 925B
- GET /api/settlements/open-bills?page=1&limit=10&sortOrder=desc&direction=OUTGOING → 200, 851ms, 925B
- GET /api/settlements?page=1&limit=10&sortOrder=desc&direction=OUTGOING → 200, 321ms, 925B
- GET /api/account-ledger/accounts/options → 200, 288ms, 1582B

### /procurement/orders
- GET /api/auth/me → 200, 371ms, 926B
- GET /api/clients?limit=1 → 200, 316ms, 925B
- GET /api/territories → 200, 428ms, 926B
- GET /api/procurement/orders?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 372ms, 926B
- GET /api/procurement/orders/metrics → 200, 409ms, 925B
- GET /api/wholesalers → 200, 454ms, 925B
- GET /api/inventory/options → 200, 282ms, 1883B
- GET /api/account-ledger/accounts/options → 200, 635ms, 1582B

### /finance/payments
- GET /api/auth/me → 200, 293ms, 926B
- GET /api/clients?limit=1 → 200, 330ms, 925B
- GET /api/payments?page=1&limit=10&sortBy=createdAt&sortOrder=desc → 200, 293ms, 924B
- GET /api/payments/metrics → 200, 318ms, 925B
- GET /api/account-ledger/accounts/options → 200, 255ms, 1582B

### /hr/staff-directory
- GET /api/auth/me → 200, 244ms, 926B
- GET /api/clients?limit=1 → 200, 287ms, 925B
- GET /api/roles → 200, 316ms, 925B
- GET /api/staff?limit=all → 200, 386ms, 925B
- GET /api/staff?page=1&limit=10&sortOrder=desc → 200, 359ms, 925B

### /hr/salary
- GET /api/auth/me → 200, 275ms, 926B
- GET /api/clients?limit=1 → 200, 251ms, 925B
- GET /api/staff/options → 200, 360ms, 1636B
- GET /api/salary?month=December%202026 → 200, 270ms, 924B
- GET /api/account-ledger/accounts/options → 200, 265ms, 1582B
- GET /api/salary?month=December%202026&page=1&limit=10&sortOrder=desc → 200, 271ms, 924B

### /settings/rbac
- GET /api/auth/me → 200, 333ms, 12285B
- GET /api/clients?limit=1 → 200, 272ms, 925B
- GET /api/rbac/roles → 200, 5062ms, 31670B
- GET /api/territories → 200, 407ms, 926B
- GET /api/staff/options → 200, 351ms, 1636B
- GET /api/rbac/users?page=1&limit=10 → 200, 457ms, 925B

### /settings/audit-logs
- GET /api/auth/me → 200, 270ms, 926B
- GET /api/clients?limit=1 → 200, 265ms, 925B
- GET /api/audit-logs?page=1&limit=10&sortBy=timestamp&sortOrder=desc → 200, 379ms, 926B
- GET /api/audit-logs/stats → 200, 1718ms, 925B
