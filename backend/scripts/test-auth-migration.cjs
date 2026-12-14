const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  mergeSuperAdminRoles,
} = require("../src/services/roleMigrationService");
const {
  assertMigrationAllowed,
  databaseNameFromUrl,
  looksLikeProduction,
} = require("../src/services/migrationGuard");
const { assertSeedEnvironment } = require("../src/services/seedGuard");

const makeFakePrisma = ({ roles, users, permissions }) => {
  const state = {
    roles: roles.map((role) => ({ ...role })),
    users: users.map((user) => ({ ...user })),
    permissions: permissions.map((permission) => ({ ...permission })),
  };

  return {
    state,
    systemRole: {
      findFirst: async ({ where }) =>
        state.roles.find((role) => role.code === where.code) ?? null,
      update: async ({ where, data }) => {
        const role = state.roles.find((entry) => entry.id === where.id);
        Object.assign(role, data);
        return { ...role };
      },
      delete: async ({ where }) => {
        state.roles = state.roles.filter((role) => role.id !== where.id);
        return { id: where.id };
      },
    },
    systemUser: {
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const user of state.users) {
          if (user.roleId === where.roleId) {
            user.roleId = data.roleId;
            count += 1;
          }
        }
        return { count };
      },
      count: async ({ where } = {}) =>
        where?.roleId ? state.users.filter((u) => u.roleId === where.roleId).length : state.users.length,
    },
    rolePermission: {
      findMany: async ({ where }) =>
        state.permissions
          .filter((permission) => permission.roleId === where.roleId)
          .map((permission) => ({ ...permission })),
      create: async ({ data }) => {
        const exists = state.permissions.some(
          (permission) =>
            permission.roleId === data.roleId && permission.module === data.module
        );
        if (exists) throw new Error("unique constraint");
        const row = { id: `perm-${state.permissions.length + 1}`, ...data };
        state.permissions.push(row);
        return { ...row };
      },
      deleteMany: async ({ where }) => {
        const before = state.permissions.length;
        state.permissions = state.permissions.filter(
          (permission) => permission.roleId !== where.roleId
        );
        return { count: before - state.permissions.length };
      },
    },
  };
};

const seedState = () =>
  makeFakePrisma({
    roles: [
      { id: "legacy", code: "SUPERADMIN", isSystemDefault: true },
      { id: "canonical", code: "SUPER_ADMIN", isSystemDefault: true },
    ],
    users: [
      { id: "user-1", roleId: "legacy" },
      { id: "user-2", roleId: "legacy" },
      { id: "user-3", roleId: "canonical" },
    ],
    permissions: [
      { id: "p1", roleId: "legacy", module: "Salary", category: "HR", read: true },
      { id: "p2", roleId: "legacy", module: "Audit Logs (21 CFR Compliant)", category: "HR", read: true },
      { id: "p3", roleId: "canonical", module: "Salary", category: "HR", read: true },
    ],
  });

test("super-admin merge moves users and grants, then is idempotent", async () => {
  const prisma = seedState();

  const first = await mergeSuperAdminRoles(prisma);
  assert.equal(first.outcome, "merged");
  assert.equal(first.usersMoved, 2);
  assert.equal(first.permissionsCopied, 1);
  assert.equal(first.permissionsRemoved, 2);
  assert.equal(first.legacyDeleted, true);

  assert.equal(prisma.state.roles.length, 1);
  assert.equal(prisma.state.roles[0].code, "SUPER_ADMIN");
  assert.deepEqual(
    prisma.state.users.map((user) => user.roleId).sort(),
    ["canonical", "canonical", "canonical"]
  );
  assert.deepEqual(
    prisma.state.permissions.map((permission) => permission.module).sort(),
    ["Audit Logs (21 CFR Compliant)", "Salary"]
  );

  const snapshot = JSON.stringify(prisma.state);
  const second = await mergeSuperAdminRoles(prisma);
  assert.equal(second.outcome, "nothing-to-do");
  assert.equal(second.usersMoved, 0);
  assert.equal(JSON.stringify(prisma.state), snapshot, "second run must change nothing");
});

test("a lone legacy role is renamed without touching users or grants", async () => {
  const prisma = makeFakePrisma({
    roles: [{ id: "legacy", code: "SUPERADMIN", isSystemDefault: false }],
    users: [{ id: "user-1", roleId: "legacy" }],
    permissions: [{ id: "p1", roleId: "legacy", module: "Salary", read: true }],
  });

  const report = await mergeSuperAdminRoles(prisma);
  assert.equal(report.outcome, "renamed");
  assert.equal(report.usersMoved, 0);
  assert.equal(prisma.state.roles[0].code, "SUPER_ADMIN");
  assert.equal(prisma.state.roles[0].isSystemDefault, true);
  assert.equal(prisma.state.users[0].roleId, "legacy");
  assert.equal(prisma.state.permissions.length, 1);
});

test("migration guard refuses production-like databases unless acknowledged", () => {
  assert.equal(databaseNameFromUrl("mongodb://user:pass@host:27017/pharma_prod?retryWrites=true"), "pharma_prod");
  assert.equal(databaseNameFromUrl("not-a-url"), "");
  assert.equal(looksLikeProduction({ NODE_ENV: "production" }), true);
  assert.equal(looksLikeProduction({ DATABASE_URL: "mongodb://h/pharma-production" }), true);
  assert.equal(looksLikeProduction({ DATABASE_URL: "mongodb://h/pharma_dev" }), false);

  assert.throws(
    () => assertMigrationAllowed({ DATABASE_URL: "mongodb://h/prod_pharma" }),
    /Refusing to run/
  );
  assert.doesNotThrow(() =>
    assertMigrationAllowed(
      { DATABASE_URL: "mongodb://h/prod_pharma" },
      { iUnderstandProduction: true }
    )
  );
  assert.doesNotThrow(() =>
    assertMigrationAllowed({ DATABASE_URL: "mongodb://h/pharma_dev" })
  );
});

test("seed guard rejects production, missing and short passwords", () => {
  assert.throws(
    () =>
      assertSeedEnvironment({
        NODE_ENV: "production",
        SUPERADMIN_PASSWORD: "a".repeat(14),
      }),
    /NODE_ENV=production/
  );
  assert.throws(() => assertSeedEnvironment({}), /SUPERADMIN_PASSWORD is not set/);
  assert.throws(
    () => assertSeedEnvironment({ SUPERADMIN_PASSWORD: "short" }),
    /at least 12/
  );
  assert.equal(
    assertSeedEnvironment({ SUPERADMIN_PASSWORD: "a".repeat(12) }),
    "a".repeat(12)
  );
});

test("seed validates the environment before creating a client or writing", () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), "prisma", "seed.ts"),
    "utf8"
  );
  const guardAt = source.indexOf("assertSeedEnvironment(process.env)");
  const clientAt = source.indexOf("new PrismaClient()");
  const firstWriteAt = source.search(/prisma\.\w+\.(create|update|upsert|delete)/);

  assert.ok(guardAt > -1, "seed must call the guard");
  assert.ok(clientAt > guardAt, "guard must run before the Prisma client is created");
  assert.ok(firstWriteAt === -1 || firstWriteAt > guardAt, "guard must run before any write");
});
