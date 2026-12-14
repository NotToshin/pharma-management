const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

// Isolated app-level tests: no database connection is opened.
process.env.DATABASE_URL = "mongodb://localhost:27017/not-found-tests";
process.env.JWT_ACCESS_SECRET = "not-found-access-secret";
process.env.JWT_REFRESH_SECRET = "not-found-refresh-secret";
// Production mode proves the 404 envelope never leaks a stack trace.
process.env.NODE_ENV = "production";

global.prisma = {};

const app = require("../src/app").default;

let server;
let baseUrl;

before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

const request = async (method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const contentType = response.headers.get("content-type") || "";
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  return { status: response.status, contentType, json, text };
};

const assertRouteNotFound = (result, method, path) => {
  assert.equal(result.status, 404);
  assert.match(result.contentType, /application\/json/);
  assert.ok(result.json, "404 body must be JSON, never an HTML page");
  assert.equal(result.json.success, false);
  assert.equal(result.json.statusCode, 404);
  assert.equal(result.json.status, "fail");
  assert.equal(result.json.message, `Route not found: ${method} ${path}`);
  assert.equal(result.json.stack, undefined, "production must not expose a stack trace");
};

test("GET /api/v1 returns the standard JSON 404 envelope", async () => {
  assertRouteNotFound(await request("GET", "/api/v1"), "GET", "/api/v1");
});

test("POST /api/unknown-route returns 404, not a body-parser or routing error", async () => {
  assertRouteNotFound(
    await request("POST", "/api/unknown-route", { probe: true }),
    "POST",
    "/api/unknown-route"
  );
});

test("every HTTP method is covered, including HEAD", async () => {
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    assertRouteNotFound(
      await request(method, "/api/unknown-route", {}),
      method,
      "/api/unknown-route"
    );
  }

  const head = await request("HEAD", "/api/v1");
  assert.equal(head.status, 404);
  assert.equal(head.text, "");
});

test("non-API unknown paths also return the JSON envelope", async () => {
  assertRouteNotFound(await request("GET", "/unknown-route"), "GET", "/unknown-route");
});

test("the query string is preserved in the message", async () => {
  assertRouteNotFound(
    await request("GET", "/api/v1?scope=probe"),
    "GET",
    "/api/v1?scope=probe"
  );
});

test("real status routes still answer 200", async () => {
  const health = await request("GET", "/api/health");
  assert.equal(health.status, 200);
  assert.equal(health.json.status, "online");

  const api = await request("GET", "/api");
  assert.equal(api.status, 200);
  assert.equal(api.json.success, true);

  const root = await request("GET", "/");
  assert.equal(root.status, 200);
  assert.match(root.text, /AK Pharma Backend Server is running/);
});

test("protected routers still answer 401 for anonymous callers, not 404", async () => {
  for (const path of ["/api/salary", "/api/orders", "/api/audit-logs"]) {
    const result = await request("GET", path);
    assert.equal(result.status, 401, `${path} must stay 401`);
    assert.equal(result.json.statusCode, 401);
  }
});

test("unknown sub-paths under a guarded router keep the guard's 401", async () => {
  const result = await request("GET", "/api/audit-logs/definitely-not-a-route");
  assert.equal(result.status, 401);
  assert.equal(result.json.statusCode, 401);
});

test("a malformed JSON body is still a 400, not a fake 404", async () => {
  const response = await fetch(`${baseUrl}/api/unknown-route`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  assert.equal(response.status, 400);
});
