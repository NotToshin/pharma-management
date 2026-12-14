#!/usr/bin/env node
/**
 * Route inventory / coverage audit for the AK Pharma API.
 *
 * Parses every `backend/src/routes/*.ts` file, resolves its mount paths from
 * `app.ts`, and reports each endpoint with the authentication and permission
 * middleware applied to it (router-level `router.use(...)` counts for all
 * routes below it).
 *
 * Usage:
 *   node scripts/route-inventory.cjs            # markdown table
 *   node scripts/route-inventory.cjs --json     # machine-readable summary
 *   node scripts/route-inventory.cjs --check    # exit 1 if a route is unguarded
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ROUTE_DIR = path.join(ROOT, "src", "routes");
const APP = path.join(ROOT, "src", "app.ts");

const AUTH_TOKENS = ["authGuard", "requireAuth", "requireSuperAdmin"];
const PUBLIC_ROUTES = new Set([
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "GET /api/health",
  "GET /health",
  "GET /api",
]);

function parseMounts() {
  const source = fs.readFileSync(APP, "utf8");
  const mounts = new Map();
  const re = /app\.use\(\s*"([^"]+)"\s*,\s*([A-Za-z0-9_]+)\s*\)/g;
  let match;
  while ((match = re.exec(source))) {
    const [, mount, routerVar] = match;
    if (!mounts.has(routerVar)) mounts.set(routerVar, []);
    mounts.get(routerVar).push(mount);
  }
  return mounts;
}

function importMap() {
  const source = fs.readFileSync(APP, "utf8");
  const map = new Map();
  const re = /import\s+([A-Za-z0-9_]+)\s+from\s+"\.\/routes\/([A-Za-z0-9_]+)"/g;
  let match;
  while ((match = re.exec(source))) map.set(match[1], `${match[2]}.ts`);
  return map;
}

function statementChunks(source) {
  const re = /router\.(get|post|put|patch|delete)\s*\(/g;
  const chunks = [];
  let match;
  while ((match = re.exec(source))) {
    const start = match.index;
    const next = source.slice(re.lastIndex);
    const nextMatch = next.search(/router\.|export default/);
    const end = nextMatch === -1 ? source.length : re.lastIndex + nextMatch;
    chunks.push({
      method: match[1].toUpperCase(),
      index: start,
      text: source.slice(start, end),
    });
  }
  return chunks;
}

function firstPath(chunk) {
  const match = /router\.(?:get|post|put|patch|delete)\s*\(\s*"([^"]*)"/.exec(chunk);
  return match ? match[1] : null;
}

function permissionsIn(text, constants) {
  const found = [];
  const re = /requirePermission\(\s*(\[[^\]]*\]|"[^"]*"|[A-Z][A-Z0-9_]*)\s*,\s*"([a-zA-Z]+)"/g;
  let match;
  while ((match = re.exec(text))) {
    const raw = match[1].startsWith("[")
      ? match[1].slice(1, -1).split(",").map((value) => value.trim())
      : [match[1]];
    const modules = raw
      .map((value) => {
        const literal = value.replace(/^"|"$/g, "");
        return constants.get(literal) ?? literal;
      })
      .filter(Boolean);
    found.push({ modules, action: match[2] });
  }
  return found;
}

function buildInventory() {
  const mounts = parseMounts();
  const imports = importMap();
  const files = fs.readdirSync(ROUTE_DIR).filter((name) => name.endsWith("Routes.ts"));
  const rows = [];

  for (const file of files) {
    const source = fs.readFileSync(path.join(ROUTE_DIR, file), "utf8");
    const routerVar = [...imports.entries()].find(([, mapped]) => mapped === file)?.[0];
    const fileMounts = mounts.get(routerVar) ?? [];

    const routerUse = source
      .split("\n")
      .filter((line) => /router\.use\(\s*(authGuard|requireAuth|requireSuperAdmin)/.test(line));
    const routerLevelGuard = routerUse.length > 0;
    const routerLevelSuperAdmin = routerUse.some((line) => line.includes("requireSuperAdmin"));

    // A router-level guard only protects routes declared after it.
    const guardIndex = source.search(/router\.use\(\s*(authGuard|requireAuth|requireSuperAdmin)/);
    const superAdminIndex = source.search(/router\.use\([^)]*requireSuperAdmin/);

    const constants = new Map();
    const constRe = /const\s+([A-Z][A-Z0-9_]*)\s*=\s*"([^"]+)"/g;
    let constMatch;
    while ((constMatch = constRe.exec(source))) {
      constants.set(constMatch[1], constMatch[2]);
    }

    for (const chunk of statementChunks(source)) {
      const routePath = firstPath(chunk.text);
      if (routePath === null) continue;
      const permissions = permissionsIn(chunk.text, constants);
      const directGuard = AUTH_TOKENS.some((token) =>
        new RegExp(`\\b${token}\\s*\\(`).test(chunk.text)
      );
      const protectedByRouter = guardIndex !== -1 && guardIndex < chunk.index;
      const superAdminByRouter = superAdminIndex !== -1 && superAdminIndex < chunk.index;

      rows.push({
        file,
        method: chunk.method,
        path: routePath,
        mounts: fileMounts,
        guarded: protectedByRouter || directGuard,
        routerLevelGuard: protectedByRouter,
        permissions: superAdminByRouter
          ? [{ modules: ["SUPER_ADMIN"], action: "role" }, ...permissions]
          : permissions,
        superAdminOnly:
          superAdminByRouter || /\brequireSuperAdmin\s*\(/.test(chunk.text),
      });
    }
  }

  return rows;
}

function expand(row) {
  if (row.mounts.length === 0) return [`${row.method} ${row.path}`];
  return row.mounts.map((mount) => `${row.method} ${mount.replace(/\/$/, "")}${row.path === "/" ? "" : row.path}`);
}

function main() {
  const rows = buildInventory();
  const json = process.argv.includes("--json");
  const check = process.argv.includes("--check");

  const entries = rows.flatMap((row) =>
    expand(row).map((endpoint) => ({ ...row, endpoint }))
  );

  const guarded = entries.filter((entry) => entry.guarded);
  const permissioned = entries.filter((entry) => entry.permissions.length > 0);
  const unguarded = entries.filter(
    (entry) => !entry.guarded && !PUBLIC_ROUTES.has(entry.endpoint)
  );

  if (json) {
    console.log(
      JSON.stringify(
        {
          total: entries.length,
          guarded: guarded.length,
          permissioned: permissioned.length,
          unguarded,
          entries,
        },
        null,
        2
      )
    );
  } else {
    console.log("| Router | Endpoint | Auth | Permission |");
    console.log("|---|---|---|---|");
    for (const entry of entries.sort((a, b) => a.endpoint.localeCompare(b.endpoint))) {
      const auth = entry.superAdminOnly
        ? "super admin"
        : entry.guarded
          ? "authenticated"
          : PUBLIC_ROUTES.has(entry.endpoint)
            ? "public"
            : "**NONE**";
      const permission = entry.permissions
        .map((perm) => `${perm.modules.join(" / ")}:${perm.action}`)
        .join("; ");
      console.log(`| ${entry.file} | \`${entry.endpoint}\` | ${auth} | ${permission || "—"} |`);
    }
    console.log(
      `\n${entries.length} endpoints · ${guarded.length} authenticated · ${permissioned.length} permissioned · ${unguarded.length} unguarded`
    );
  }

  if (check) {
    if (unguarded.length > 0) {
      console.error(`\n${unguarded.length} route(s) lack an auth guard:`);
      for (const entry of unguarded) console.error(`  ${entry.endpoint} (${entry.file})`);
      process.exit(1);
    }
    console.log("\nAll non-public routes are guarded.");
  }
}

main();
