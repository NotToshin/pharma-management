const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const jwt = require("jsonwebtoken");

// Isolated app-level tests: no database connection is opened.
process.env.DATABASE_URL = "mongodb://localhost:27017/picker-options-tests";
process.env.JWT_ACCESS_SECRET = "picker-access-secret";
process.env.JWT_REFRESH_SECRET = "picker-refresh-secret";
process.env.JWT_REFRESH_EXPIRES_IN = "30d";
process.env.SESSION_ABSOLUTE_DAYS = "30";
process.env.NODE_ENV = "production";

const clone = (value) => (value === null || value === undefined ? value : structuredClone(value));
const state = { users: new Map(), sessions: new Map(), sequence: 0 };

const matches = (row, where) => {
  for (const [key, expected] of Object.entries(where || {})) {
    if (key === "id" && expected && typeof expected === "object" && "not" in expected) {
      if (row.id === expected.not) return false;
      continue;
    }
    if (key === "revokedAt" && expected === null) {
      if (row.revokedAt) return false;
      continue;
    }
    if (row[key] !== expected) return false;
  }
  return true;
};

const matchesClientWhere = (row, where) => {
  if (!where) return true;
  if (Array.isArray(where.AND) && !where.AND.every((part) => matchesClientWhere(row, part))) return false;
  if (Array.isArray(where.OR) && !where.OR.some((part) => matchesClientWhere(row, part))) return false;
  if (where.assignedMio) {
    const expected = where.assignedMio.equals;
    if (expected !== undefined) {
      return String(row.assignedMio || "").toLowerCase() === String(expected).toLowerCase();
    }
  }
  return true;
};

const staffRows = [
  {
    id: "staff-1",
    empId: "AKP-2026001",
    fullName: "Rahim Uddin",
    phone: "01700000000",
    email: "rahim@example.com",
    address: "Dhaka",
    nidNumber: "1234567890",
    department: "Sales",
    territory: "Dhaka North",
    avatar: "https://res.cloudinary.com/demo/image/upload/a.jpg",
    status: "ACTIVE",
    role: { id: "role-1", name: "Medical Information Officer", code: "MIO" },
    salaries: [{ id: "sal-1", baseSalary: 90000, taxDeduction: 5000 }],
  },
  {
    id: "staff-2",
    empId: "AKP-2026002",
    fullName: "Karim Mia",
    phone: "01800000000",
    email: "karim@example.com",
    address: "Chattogram",
    nidNumber: "9876543210",
    department: "Accounts",
    territory: "Chattogram",
    avatar: null,
    status: "ACTIVE",
    role: { id: "role-2", name: "Finance Controller", code: "FIN_CONTROLLER" },
    salaries: [{ id: "sal-2", baseSalary: 120000, taxDeduction: 9000 }],
  },
];

const clientRows = [
  {
    id: "client-1",
    pharmacyName: "Lazz Pharma",
    phone: "01911111111",
    territory: "Dhaka North",
    assignedMio: "Rahim Uddin",
    status: "Active",
    creditLimitBDT: 500000,
    outstandingBalanceBDT: 120000,
    proprietor: "Owner One",
    drugLicenseNo: "DL-1",
  },
  {
    id: "client-2",
    pharmacyName: "Other Chemist",
    phone: "01922222222",
    territory: "Chattogram",
    assignedMio: "Karim Mia",
    status: "Active",
    creditLimitBDT: 100000,
    outstandingBalanceBDT: 0,
    proprietor: "Owner Two",
    drugLicenseNo: "DL-2",
  },
];

const inventoryRows = [
  {
    id: "batch-1",
    brandName: "Napa",
    genericName: "Paracetamol",
    skuCode: "SKU-1",
    category: "General",
    batchNumber: "B-001",
    mfgDate: "2026-01-01",
    expiryDate: "2027-01-01",
    availableUnits: 120,
    unitPrice: 45.5,
    warehouseBin: "A-1",
    storageCondition: "Controlled Ambient (<25°C)",
  },
  {
    id: "batch-2",
    brandName: "Seclo",
    genericName: "Omeprazole",
    skuCode: "SKU-2",
    category: "General",
    batchNumber: "B-002",
    mfgDate: "2026-02-01",
    expiryDate: "2027-02-01",
    availableUnits: 80,
    unitPrice: 90,
    warehouseBin: "A-2",
    storageCondition: "Controlled Ambient (<25°C)",
  },
];

const applySelect = (row, select) =>
  Object.fromEntries(
    Object.entries(select || {}).map(([key, value]) => {
      if (value === true) return [key, row[key] ?? null];
      if (value && typeof value === "object" && row[key] && typeof row[key] === "object") {
        return [key, applySelect(row[key], value.select ?? value)];
      }
      return [key, row[key] ?? null];
    })
  );

global.prisma = {
  systemUser: {
    findUnique: async ({ where }) => {
      if (where.id) return clone(state.users.get(where.id) ?? null);
      const user = [...state.users.values()].find((entry) => entry.email === where.email);
      return user ? clone(user) : null;
    },
    findMany: async () => [],
    count: async () => 0,
    update: async ({ where, data }) => {
      const user = state.users.get(where.id);
      Object.assign(user, data);
      return clone(user);
    },
  },
  session: {
    create: async ({ data }) => {
      state.sequence += 1;
      const row = {
        id: `session-${state.sequence}`,
        createdAt: new Date(),
        lastUsedAt: new Date(),
        revokedAt: null,
        previousRefreshTokenHash: null,
        previousValidUntil: null,
        ...data,
      };
      state.sessions.set(row.id, row);
      return clone(row);
    },
    findUnique: async ({ where, include }) => {
      const row = state.sessions.get(where.id)
      if (!row) return null
      if (include?.user) {
        const user = state.users.get(row.userId)
        return { ...clone(row), user: user ? clone(user) : null }
      }
      return clone(row)
    },
    update: async ({ where, data }) => {
      Object.assign(state.sessions.get(where.id), data);
      return null;
    },
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const row of state.sessions.values()) {
        if (matches(row, where)) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    },
    deleteMany: async () => ({ count: 0 }),
  },
  loginAttempt: {
    findUnique: async () => null,
    create: async () => ({}),
    updateMany: async () => ({ count: 1 }),
    deleteMany: async () => ({ count: 0 }),
  },
  staff: {
    findMany: async (args = {}) => {
      const rows = staffRows.map(({ salaries, ...rest }) => rest);
      return args.select
        ? clone(rows.map((row) => applySelect(row, args.select)))
        : clone(rows);
    },
    count: async () => staffRows.length,
  },
  client: {
    findMany: async (args = {}) => {
      const rows = clientRows.filter((row) => matchesClientWhere(row, args.where));
      return args.select
        ? clone(rows.map((row) => applySelect(row, args.select)))
        : clone(rows);
    },
    count: async () => clientRows.length,
  },
  inventoryBatch: {
    findMany: async (args = {}) => {
      const rows = clone(inventoryRows);
      return args.select
        ? rows.map((row) => applySelect(row, args.select))
        : rows;
    },
  },
  productBatch: { findMany: async () => [] },
  purchaseOrder: { findMany: async () => [] },
  wholesaler: {
    findMany: async (args = {}) => {
      const rows = [
        {
          id: "ws-1",
          name: "Square Wholesale",
          contactPerson: "Person",
          phone: "01700000000",
          address: "Dhaka",
          tradeLicense: "TL-1",
          paymentTerms: "Net 30",
          rating: 4.5,
        },
      ];
      return args.select
        ? clone(rows.map((row) => applySelect(row, args.select)))
        : clone(rows);
    },
  },
  financialAccount: {
    findMany: async (args = {}) => {
      const rows = [
        {
          id: "acc-1",
          accountTitle: "EBL Main",
          category: "BANK",
          institution: "Eastern Bank",
          accountNumber: "123456789",
          balance: 900000,
        },
      ];
      return args.select
        ? clone(rows.map((row) => applySelect(row, args.select)))
        : clone(rows);
    },
  },
  salary: {
    count: async () => 1,
    findMany: async () =>
      clone([
        {
          id: "sal-1",
          payPeriod: "September 2026",
          baseSalary: 90000,
          netPay: 85000,
          paymentStatus: "PENDING",
          staff: staffRows[0],
        },
      ]),
  },
};

const app = require("../src/app").default;
const { sessionService } = require("../src/services/sessionService");
const { signAccessToken } = require("../src/middlewares/token");

let server;
let baseUrl;

const makeUser = (id, email, roleCode, permissions) => ({
  id,
  name: `User ${id}`,
  email,
  status: "Active",
  avatar: null,
  territory: "Head Office",
  territoryId: null,
  passwordHash: "x",
  lastLogin: "Never",
  roleId: `role-${id}`,
  role: { id: `role-${id}`, code: roleCode, name: roleCode, permissions },
});

const permission = (roleId, module, flags = {}) => ({
  id: `${roleId}-${module}`,
  roleId,
  module,
  category: "Test",
  read: false,
  create: false,
  edit: false,
  delete: false,
  specialGranted: false,
  ...flags,
});

const issue = async (user) => {
  state.users.set(user.id, user);
  const { session, refreshToken } = await sessionService.createSession({ userId: user.id });
  const accessToken = signAccessToken(
    { userId: user.id, email: user.email, role: user.role.code, sessionId: session.id },
    session.expiresAt
  );
  return { accessToken, refreshToken };
};

const request = async (method, endpoint, session, body) => {
  const response = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: {
      ...(session ? { Cookie: `accessToken=${session.accessToken}; refreshToken=${session.refreshToken}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
};

const keysOf = (row) => Object.keys(row).sort();

const FORBIDDEN = [
  "salaries",
  "salary",
  "baseSalary",
  "netPay",
  "creditLimitBDT",
  "outstandingBalanceBDT",
  "unitPrice",
  "purchasePrice",
  "totalValuation",
  "balance",
  "accountNumber",
  "institution",
  "tradeLicense",
];

const assertNoForbidden = (payload, allowedPhone = false, allowedFields = []) => {
  const serialized = JSON.stringify(payload);
  for (const field of FORBIDDEN) {
    if (field === "phone" && allowedPhone) continue;
    if (allowedFields.includes(field)) continue;
    assert.equal(
      serialized.includes(`"${field}"`),
      false,
      `payload must not contain ${field}: ${serialized.slice(0, 300)}`
    );
  }
};

before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.closeAllConnections) server.closeAllConnections();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test("empty-matrix role is denied every full list and every picker", async () => {
  const empty = await issue(makeUser("u-empty", "empty@example.com", "NONE", []));

  for (const endpoint of [
    "/api/staff",
    "/api/clients",
    "/api/inventory",
    "/api/wholesalers",
    "/api/account-ledger/accounts",
    "/api/staff/options",
    "/api/clients/options",
    "/api/inventory/options",
    "/api/wholesalers/options",
    "/api/account-ledger/accounts/options",
    "/api/territories/options",
  ]) {
    const result = await request("GET", endpoint, empty);
    assert.equal(result.status, 403, `${endpoint} must be 403`);
  }
});

test("picker options require an appropriate module grant and stay minimal", async () => {
  const modules = [
    "Sales Orders","Delivery Cash Collections","Payments","Supplier Payments",
    "Treasury Overview","Staff Directory & Roles","Doctors List","Doctor Visit Logs",
    "Pharmacy Clients","Salary","Role Permissions (RBAC)","Stock Adjustments",
    "Stock Inventory","Wholesale Purchase Orders","Bank Accounts Ledger","Profit & Loss","Target Vs Achievement",
  ];
  const picker = await issue(
    makeUser("u-picker", "picker@example.com", "PICKER", modules.map((module) => permission("role-u-picker", module, { read: true })))
  );

  const staff = await request("GET", "/api/staff/options", picker);
  assert.equal(staff.status, 200);
  assert.deepEqual(keysOf(staff.json.data[0]), [
    "avatar",
    "department",
    "empId",
    "fullName",
    "id",
    "roleName",
    "territory",
  ]);
  assertNoForbidden(staff.json.data, true);

  const clients = await request("GET", "/api/clients/options", picker);
  assert.equal(clients.status, 200);
  assert.deepEqual(keysOf(clients.json.data[0]), [
    "assignedMio",
    "id",
    "pharmacyName",
    "phone",
    "status",
    "territory",
  ]);
  assertNoForbidden(clients.json.data, true);

  const inventory = await request("GET", "/api/inventory/options", picker);
  assert.equal(inventory.status, 200);
  assert.deepEqual(keysOf(inventory.json.data[0]), [
    "availableUnits",
    "batchNumber",
    "brandName",
    "expiryDate",
    "genericName",
    "id",
    "skuCode",
    "storageCondition",
    "unitPrice",
    "warehouseBin",
  ]);
  assertNoForbidden(inventory.json.data, false, ["unitPrice"]);
  assert.equal(inventory.json.data[0].unitPrice, 45.5);

  const wholesalers = await request("GET", "/api/wholesalers/options", picker);
  assert.equal(wholesalers.status, 200);
  assert.deepEqual(keysOf(wholesalers.json.data[0]), ["id", "name"]);
  assertNoForbidden(wholesalers.json.data);

  const accounts = await request("GET", "/api/account-ledger/accounts/options", picker);
  assert.equal(accounts.status, 200);
  assert.deepEqual(keysOf(accounts.json.data[0]), ["accountTitle", "category", "id"]);
  assertNoForbidden(accounts.json.data);
});

test("Payments account picker is administrator-only and not reachable through the shared picker", async () => {
  const paymentsOnly = await issue(
    makeUser("u-pay-only", "payments.only@example.com", "PAYMENTS_ONLY", [
      permission("role-u-pay-only", "Payments", { read: true }),
    ])
  );

  const shared = await request("GET", "/api/account-ledger/accounts/options", paymentsOnly);
  assert.equal(shared.status, 403, "Payments read alone must not open the shared account picker");

  const paymentsPicker = await request("GET", "/api/payments/settlement-accounts", paymentsOnly);
  assert.equal(paymentsPicker.status, 403, "non-administrator must not read settlement accounts");

  const admin = await issue(
    makeUser("u-pay-admin", "payments.admin@example.com", "ADMIN", [
      permission("role-u-pay-admin", "Payments", { read: true }),
    ])
  );
  const allowed = await request("GET", "/api/payments/settlement-accounts", admin);
  assert.equal(allowed.status, 200);
  assert.deepEqual(keysOf(allowed.json.data[0]), ["accountTitle", "category", "id"]);
  assertNoForbidden(allowed.json.data);
});

test("RBAC provisioning picker exposes work email only to RBAC readers", async () => {
  const empty = await issue(makeUser("u-empty2", "empty2@example.com", "NONE", []));
  const denied = await request("GET", "/api/staff/provisioning-options", empty);
  assert.equal(denied.status, 403, "empty matrix must not read provisioning emails");

  const rbac = await issue(
    makeUser("u-rbac", "rbac@example.com", "RBAC", [
      permission("role-u-rbac", "Role Permissions (RBAC)", { read: true }),
    ])
  );
  const allowed = await request("GET", "/api/staff/provisioning-options", rbac);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.json.data[0].email, "rahim@example.com");
  assert.equal(JSON.stringify(allowed.json.data).includes("90000"), false);

  const general = await request("GET", "/api/staff/options", rbac);
  assert.equal(general.status, 200);
  const generalPayload = JSON.stringify(general.json.data);
  assert.equal(generalPayload.includes("@example.com"), false, "general staff picker must not expose email");
});

test("MIO client options only return the caller's rows", async () => {
  const mio = await issue(
    makeUser("u-mio", "mio@example.com", "MIO_FIELD", [
      permission("role-u-mio", "Delivery Cash Collections", { read: true }),
    ])
  );
  state.users.get(mioUserId()).name = "Rahim Uddin";

  const result = await request("GET", "/api/clients/options", mio);
  assert.equal(result.status, 200);
  assert.equal(result.json.data.length, 1);
  assert.equal(result.json.data[0].pharmacyName, "Lazz Pharma");
});

function mioUserId() {
  return "u-mio";
}

test("staff endpoints never expose salary fields, even when the row has them", async () => {
  const staffReader = await issue(
    makeUser("u-staff", "staff.reader@example.com", "HR", [
      permission("role-u-staff", "Staff Directory & Roles", { read: true }),
    ])
  );

  const list = await request("GET", "/api/staff", staffReader);
  assert.equal(list.status, 200);
  assert.equal(list.json.data.length, 2);
  assertNoForbidden(list.json.data);
  assert.equal(JSON.stringify(list.json.data).includes("90000"), false);

  const options = await request("GET", "/api/staff/options", staffReader);
  assert.equal(options.status, 200);
  assertNoForbidden(options.json.data);
  assert.equal(JSON.stringify(options.json.data).includes("90000"), false);

  const source = fs.readFileSync(
    path.join(process.cwd(), "src", "services", "staffService.ts"),
    "utf8"
  );
  assert.equal(source.includes("salaries: true"), false, "staffService must not include salaries");
});

test("a role with the Salary grant still receives salary data from the Salary endpoint", async () => {
  const payroll = await issue(
    makeUser("u-payroll", "payroll@example.com", "HR_PAYROLL", [
      permission("role-u-payroll", "Salary", { read: true }),
    ])
  );

  const result = await request("GET", "/api/salary?month=September%202026", payroll);
  assert.equal(result.status, 200);
  assert.equal(result.json.data[0].baseSalary, 90000);
});

test("full lists still work for roles with the matching read grant", async () => {
  const clientReader = await issue(
    makeUser("u-client", "client.reader@example.com", "SALES", [
      permission("role-u-client", "Pharmacy Clients", { read: true }),
    ])
  );
  const clients = await request("GET", "/api/clients", clientReader);
  assert.equal(clients.status, 200);
  assert.equal(clients.json.data.length, 2);
  assert.equal(clients.json.data[0].creditLimitBDT, 500000);

  const inventoryReader = await issue(
    makeUser("u-inv", "inv.reader@example.com", "STORE", [
      permission("role-u-inv", "Stock Inventory", { read: true }),
    ])
  );
  const inventory = await request("GET", "/api/inventory", inventoryReader);
  assert.equal(inventory.status, 200);
  assert.equal(inventory.json.data[0].unitPrice, 45.5);

  const wholesalerReader = await issue(
    makeUser("u-ws", "ws.reader@example.com", "PROC", [
      permission("role-u-ws", "Wholesale Purchase Orders", { read: true }),
    ])
  );
  const wholesalers = await request("GET", "/api/wholesalers", wholesalerReader);
  assert.equal(wholesalers.status, 200);
  assert.equal(wholesalers.json.data[0].tradeLicense, "TL-1");
});
