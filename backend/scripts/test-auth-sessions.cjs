const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const express = require("express");
const cookieParser = require("cookie-parser");

// Isolated stubs: no MongoDB connection and no real credentials.
process.env.DATABASE_URL = "mongodb://localhost:27017/auth-session-tests";
process.env.JWT_ACCESS_SECRET = "auth-test-access-secret";
process.env.JWT_REFRESH_SECRET = "auth-test-refresh-secret";
process.env.JWT_ACCESS_EXPIRES_IN = "5m";
process.env.JWT_REFRESH_EXPIRES_IN = "30d";
process.env.SESSION_ABSOLUTE_DAYS = "30";
process.env.REFRESH_GRACE_SECONDS = "45";
process.env.NODE_ENV = "test";

// --- in-memory Prisma stub -------------------------------------------------
const clone = (value) => (value === null || value === undefined ? value : structuredClone(value));

const state = {
  users: new Map(),
  sessions: new Map(),
  attempts: new Map(),
  sequence: 0,
};

const matches = (row, where) => {
  for (const [key, expected] of Object.entries(where || {})) {
    if (key === "id" && expected && typeof expected === "object" && "not" in expected) {
      if (row.id === expected.not) return false;
      continue;
    }
    if (key === "revokedAt" && expected === null) {
      // Match MongoDB/Prisma semantics: an omitted field is not null and does
      // not satisfy `revokedAt: null` in an updateMany filter.
      if (row.revokedAt !== null) return false;
      continue;
    }
    if (row[key] !== expected) return false;
  }
  return true;
};

global.prisma = {
  systemUser: {
    findUnique: async ({ where }) => {
      const user = state.users.get(where.id);
      return user ? clone(user) : null;
    },
    update: async ({ where, data }) => {
      const user = state.users.get(where.id);
      Object.assign(user, data);
      return clone(user);
    },
    count: async ({ where }) => {
      const roleCode = where?.role?.code;
      const status = where?.status;
      return [...state.users.values()].filter(
        (user) =>
          (!roleCode || user.role.code === roleCode) &&
          (!status || user.status === status)
      ).length;
    },
  },
  loginAttempt: {
    create: async ({ data }) => {
      if ([...state.attempts.values()].some((row) => row.key === data.key)) {
        throw new Error("duplicate key");
      }
      state.sequence += 1;
      const row = {
        id: `attempt-${state.sequence}`,
        failures: 0,
        lockedUntil: null,
        ...data,
      };
      state.attempts.set(row.id, row);
      return clone(row);
    },
    findUnique: async ({ where }) => {
      if (where.id) return clone(state.attempts.get(where.id) ?? null);
      const row = [...state.attempts.values()].find((entry) => entry.key === where.key);
      return row ? clone(row) : null;
    },
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const row of state.attempts.values()) {
        if (matches(row, where)) {
          Object.assign(row, data);
          count += 1;
        }
      }
      return { count };
    },
    deleteMany: async ({ where } = {}) => {
      let count = 0;
      for (const [id, row] of state.attempts) {
        if (!where || matches(row, where)) {
          state.attempts.delete(id);
          count += 1;
        }
      }
      return { count };
    },
  },
  session: {
    create: async ({ data }) => {
      state.sequence += 1;
      const row = {
        id: `session-${state.sequence}`,
        createdAt: new Date(),
        lastUsedAt: new Date(),
        previousRefreshTokenHash: null,
        previousValidUntil: null,
        userAgent: null,
        ipAddress: null,
        ...data,
      };
      state.sessions.set(row.id, row);
      return clone(row);
    },
    findUnique: async ({ where, include }) => {
      const row = state.sessions.get(where.id);
      if (!row) return null;
      if (include?.user) {
        const user = state.users.get(row.userId);
        return { ...clone(row), user: user ? clone(user) : null };
      }
      return clone(row);
    },
    update: async ({ where, data }) => {
      const row = state.sessions.get(where.id);
      if (!row) throw new Error("session not found");
      Object.assign(row, data);
      return clone(row);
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
    deleteMany: async ({ where }) => {
      let count = 0;
      for (const [id, row] of state.sessions) {
        if (matches(row, where)) {
          state.sessions.delete(id);
          count += 1;
        }
      }
      return { count };
    },
  },
};

const {
  sessionService,
} = require("../src/services/sessionService");
const {
  signAccessToken,
  verifyRefreshToken,
  hashToken,
  JWT_ISSUER,
  JWT_AUDIENCE,
  CSRF_COOKIE,
} = require("../src/middlewares/token");
const { authGuard, requirePermission } = require("../src/middlewares/authGuard");
const { csrfProtection } = require("../src/middlewares/csrfProtection");
const { loginRateLimit, resetLoginRateLimit } = require("../src/middlewares/loginRateLimit");

// --- helpers ---------------------------------------------------------------
const makeUser = (overrides = {}) => ({
  id: "user-1",
  name: "Analyst One",
  email: "analyst@example.com",
  status: "Active",
  avatar: null,
  territory: "Head Office",
  territoryId: null,
  passwordHash: "x",
  lastLogin: "Never",
  roleId: "role-1",
  role: {
    id: "role-1",
    code: "ANALYST",
    name: "Analyst",
    permissions: [
      {
        id: "perm-1",
        roleId: "role-1",
        module: "Sales Orders",
        category: "Sales & Deliveries",
        read: true,
        create: false,
        edit: false,
        delete: false,
        specialGranted: false,
      },
    ],
  },
  ...overrides,
});

const makeApp = () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(csrfProtection);

  app.get("/health", (req, res) => {
    res.json({ ok: true });
  });

  app.get("/protected", authGuard, (req, res) => {
    res.json({ email: req.user.email, role: req.user.role.code });
  });
  app.get("/orders", authGuard, requirePermission("Sales Orders", "read"), (req, res) => {
    res.json({ ok: true });
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    res.status(err.statusCode || 500).json({ message: err.message });
  });
  return app;
};

let server;
let baseUrl;

const start = async () => {
  server = http.createServer(makeApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
};

const stop = async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
};

const expiredAccessToken = (user, sessionId) =>
  jwt.sign(
    {
      sub: user.id,
      userId: user.id,
      email: user.email,
      role: user.role.code,
      sessionId,
    },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: -10, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }
  );

const cookieHeader = (accessToken, refreshToken) =>
  [
    accessToken ? `accessToken=${accessToken}` : null,
    refreshToken ? `refreshToken=${refreshToken}` : null,
  ]
    .filter(Boolean)
    .join("; ");

const getSetCookies = (response) =>
  typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [];

const createLogin = async (user = makeUser()) => {
  state.users.set(user.id, user);
  const { session, refreshToken } = await sessionService.createSession({
    userId: user.id,
    userAgent: "node-test",
    ipAddress: "127.0.0.1",
  });
  const accessToken = signAccessToken(
    {
      userId: user.id,
      email: user.email,
      role: user.role.code,
      sessionId: session.id,
    },
    session.expiresAt
  );
  return { user, session, refreshToken, accessToken };
};

// --- tests -----------------------------------------------------------------
beforeEach(async () => {
  state.users.clear();
  state.sessions.clear();
  state.attempts.clear();
  state.sequence = 0;
  await resetLoginRateLimit();
  await start();
});

afterEach(async () => {
  await stop();
});


test("production refuses the in-process login throttle when LoginAttempt is missing", () => {
  const { spawnSync } = require("node:child_process");
  const script = [
    "global.prisma = {};",
    "const { loginThrottle } = require('./src/middlewares/loginRateLimit');",
    "loginThrottle.getLock('127.0.0.1|test@example.com').then(() => { console.error('fallback was used'); process.exit(1); }).catch((error) => { if (error && error.statusCode === 503) process.exit(0); console.error(error && error.message); process.exit(1); });",
  ].join(" ");
  const result = spawnSync(process.execPath, ["--require", "tsx/cjs", "-e", script], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "production" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("rejects a request with no session cookies", async () => {
  const response = await fetch(`${baseUrl}/protected`);
  assert.equal(response.status, 401);
});

test("accepts a valid access cookie and attaches the database user", async () => {
  const { accessToken, refreshToken } = await createLogin();

  const response = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    email: "analyst@example.com",
    role: "ANALYST",
  });
});

test("renews an expired access cookie transparently and rotates the refresh token", async () => {
  const { user, session, accessToken, refreshToken } = await createLogin();
  state.sessions.get(session.id).expiresAt = new Date(Date.now() + 60000);
  const expired = expiredAccessToken(user, session.id);
  assert.ok(expired);

  const response = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(expired, refreshToken) },
  });

  assert.equal(response.status, 200);
  const cookies = getSetCookies(response);
  assert.ok(cookies.some((cookie) => cookie.startsWith("accessToken=")));
  assert.ok(cookies.some((cookie) => cookie.startsWith("refreshToken=")));

  const rotated = cookies.find((cookie) => cookie.startsWith("refreshToken="));
  const newRefresh = rotated.split(";")[0].split("=").slice(1).join("=");
  assert.notEqual(newRefresh, refreshToken);

  const stored = state.sessions.get(session.id);
  assert.equal(stored.refreshTokenHash, hashToken(newRefresh));
  assert.ok(stored.expiresAt.getTime() > Date.now() + 29 * 86400000);
  assert.equal(stored.revokedAt, null);
});

test("does not renew when the access token signature is invalid", async () => {
  const { accessToken, refreshToken } = await createLogin();

  const response = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(`${accessToken}tampered`, refreshToken) },
  });

  assert.equal(response.status, 401);
  assert.equal(getSetCookies(response).length, 0);
});

test("parallel renewals with the same refresh token both succeed", async () => {
  const { user, session, refreshToken } = await createLogin();
  const expired = expiredAccessToken(user, session.id);

  const [first, second] = await Promise.all([
    fetch(`${baseUrl}/protected`, {
      headers: { Cookie: cookieHeader(expired, refreshToken) },
    }),
    fetch(`${baseUrl}/protected`, {
      headers: { Cookie: cookieHeader(expired, refreshToken) },
    }),
  ]);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(state.sessions.get(session.id).revokedAt, null);
});

test("reusing a refresh token after the grace window revokes the session", async () => {
  const { user, session, refreshToken } = await createLogin();
  const expired = expiredAccessToken(user, session.id);

  const renewed = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(expired, refreshToken) },
  });
  assert.equal(renewed.status, 200);

  // The old token is now `previousRefreshTokenHash`; force the window shut.
  const stored = state.sessions.get(session.id);
  stored.previousValidUntil = new Date(Date.now() - 1000);

  const replay = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(expired, refreshToken) },
  });

  assert.equal(replay.status, 401);
  assert.notEqual(state.sessions.get(session.id).revokedAt, null);
});

test("a revoked session is rejected even with a valid access token", async () => {
  const { session, accessToken, refreshToken } = await createLogin();
  await sessionService.revoke(session.id);

  const response = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });

  assert.equal(response.status, 401);
});

test("an expired absolute session is rejected and cannot be refreshed", async () => {
  const { session, accessToken, refreshToken } = await createLogin();
  state.sessions.get(session.id).expiresAt = new Date(Date.now() - 1000);

  const response = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });

  assert.equal(response.status, 401);
  assert.notEqual(state.sessions.get(session.id).revokedAt, null);
});

test("a restricted account is rejected on the next request", async () => {
  const { user, accessToken, refreshToken } = await createLogin();
  state.users.get(user.id).status = "Restricted";

  const response = await fetch(`${baseUrl}/protected`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });

  assert.equal(response.status, 403);
});

test("permission changes apply on the next request without a new token", async () => {
  const { user, accessToken, refreshToken } = await createLogin();

  const allowed = await fetch(`${baseUrl}/orders`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });
  assert.equal(allowed.status, 200);

  state.users.get(user.id).role.permissions = [];
  state.users.get(user.id).role.code = "VIEWER";

  const denied = await fetch(`${baseUrl}/orders`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });
  assert.equal(denied.status, 403);
});

test("super admin bypasses module permissions only through the canonical role code", async () => {
  const superUser = makeUser({
    id: "user-super",
    email: "root@example.com",
    role: {
      id: "role-super",
      code: "SUPER_ADMIN",
      name: "Super Administrator",
      permissions: [],
    },
  });
  const { accessToken, refreshToken } = await createLogin(superUser);

  const response = await fetch(`${baseUrl}/orders`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });
  assert.equal(response.status, 200);

  // A display name that merely contains "Super Administrator" is not enough.
  state.users.get(superUser.id).role.code = "OPERATIONS";
  const denied = await fetch(`${baseUrl}/orders`, {
    headers: { Cookie: cookieHeader(accessToken, refreshToken) },
  });
  assert.equal(denied.status, 403);
});

test("cross-site writes require the double-submit CSRF token", async () => {
  const token = "csrf-test-token";
  const payload = JSON.stringify({ ok: true });

  const createRequest = (headers) =>
    new Promise((resolve, reject) => {
      const request = http.request(
        `${baseUrl}/health`,
        { method: "GET", headers },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response));
        }
      );
      request.on("error", reject);
      request.end();
    });

  // GET is exempt regardless of origin.
  assert.equal((await createRequest({ Origin: "https://app.example.com" })).statusCode, 200);

  const post = (headers) =>
    new Promise((resolve, reject) => {
      const request = http.request(
        `${baseUrl}/csrf-check`,
        { method: "POST", headers: { "Content-Type": "application/json", ...headers } },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response));
        }
      );
      request.on("error", reject);
      request.end(payload);
    });

  // The test app has no POST route, so 404/403 distinction comes from the CSRF
  // middleware running before routing.
  const missing = await post({ Origin: "https://app.example.com" });
  assert.equal(missing.statusCode, 403);

  const allowed = await post({
    Origin: "https://app.example.com",
    Cookie: `${CSRF_COOKIE}=${token}`,
    "x-csrf-token": token,
  });
  assert.equal(allowed.statusCode, 404);
});

test("login is throttled after repeated failed attempts", async () => {
  const app = express();
  app.use(express.json());
  app.post("/api/auth/login", loginRateLimit, (req, res) => {
    res.status(401).json({ message: "Invalid credentials" });
  });
  const throttleServer = http.createServer(app);
  await new Promise((resolve) => throttleServer.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${throttleServer.address().port}/api/auth/login`;

  let lastStatus = 0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "brute@example.com", password: "wrong" }),
    });
    lastStatus = response.status;
  }

  assert.equal(lastStatus, 429);
  assert.ok(
    [...state.attempts.values()].some((row) => row.lockedUntil),
    "the shared LoginAttempt store must hold the lock, not the in-process fallback"
  );
  await new Promise((resolve) => throttleServer.close(resolve));
});

test("an HR job title can never mint the reserved super-admin role", async () => {
  const { roleService } = require("../src/services/roleService");

  await assert.rejects(
    () => roleService.createRole({ name: "Super Administrator" }),
    (error) => error.statusCode === 400
  );
  await assert.rejects(
    () => roleService.createRole({ name: "Super Admin Operations" }),
    (error) => error.statusCode === 400
  );
});

test("the sole active super admin cannot be restricted", async () => {
  const { rbacService } = require("../src/services/rbacService");
  const superUser = makeUser({
    id: "user-root",
    email: "root@example.com",
    status: "Active",
    role: { id: "role-root", code: "SUPER_ADMIN", name: "Super Administrator", permissions: [] },
  });
  state.users.set(superUser.id, superUser);

  await assert.rejects(
    () => rbacService.toggleUserStatus(superUser.id),
    (error) => error.statusCode === 400 && /sole active Super Administrator/.test(error.message)
  );
});

test("provisioning enforces the 12-character password minimum", () => {
  const { provisionUserSchema } = require("../src/validations/rbacValidation");
  const base = {
    name: "New Operator",
    email: "operator@example.com",
    roleCode: "ANALYST",
    territoryId: "0123456789abcdef01234567",
  };

  assert.equal(
    provisionUserSchema.safeParse({ body: { ...base, password: "short-pass1" } }).success,
    false
  );
  assert.equal(
    provisionUserSchema.safeParse({ body: { ...base, password: "twelve-chars!" } }).success,
    true
  );
});
