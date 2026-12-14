#!/usr/bin/env node
/**
 * Auth-index step for production.
 *
 *   node scripts/create-auth-indexes.cjs                 # dry-run (default, read-only)
 *   node scripts/create-auth-indexes.cjs --apply --i-understand-production
 *
 * Creates ONLY the four Session/LoginAttempt indexes declared in
 * prisma/schema.prisma. It never runs `prisma db push` and never touches any
 * other collection. DATABASE_URL is read from backend/.env and never printed.
 */
const fs = require("node:fs");
const path = require("node:path");
const { PrismaClient } = require("@prisma/client");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const iUnderstandProduction = args.has("--i-understand-production");
const allowedArgs = new Set(["--apply", "--i-understand-production", "--help"]);
for (const arg of args) {
  if (!allowedArgs.has(arg)) fail(`Unknown argument: ${arg}`);
}

const expectedModels = ["Session", "LoginAttempt"];

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function databaseName(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, "")).split("?")[0];
  } catch {
    return "";
  }
}

function productionLike(name) {
  if ((process.env.NODE_ENV || "").trim().toLowerCase() === "production") return true;
  if (/(^|[-_.])(prod|production|live)([-_.]|$)/i.test(name)) return true;
  // Production is named pharma_management (same as the shared dev name). The
  // operator must always pass the explicit flag for a write against this name.
  return name === "pharma_management";
}

function parseSchema() {
  const schemaPath = path.join(__dirname, "..", "prisma", "schema.prisma");
  const source = fs.readFileSync(schemaPath, "utf8");
  const expected = [];
  for (const model of expectedModels) {
    const modelMatch = source.match(new RegExp(`model\\s+${model}\\s*\\{([\\s\\S]*?)\\n\\}`));
    if (!modelMatch) fail(`Model ${model} not found in schema.prisma`);
    const body = modelMatch[1];
    if (/expireAfterSeconds|ttl/i.test(body)) {
      fail(`${model} declares a TTL option; this script only understands the verified auth indexes and must be updated first.`);
    }
    for (const line of body.split(/\r?\n/)) {
      const trimmed = line.trim();
      const index = trimmed.match(/^@@index\(\[([^\]]+)\](?:,[^)]*)?\)/);
      const unique = trimmed.match(/^@@unique\(\[([^\]]+)\](?:,[^)]*)?\)/);
      const fieldUnique = trimmed.match(/^(\w+)\s+.*@unique(?!\s*\()/);
      if (index) {
        const fields = index[1].split(",").map((value) => value.trim());
        expected.push({
          collection: model,
          name: `${model}_${fields.join("_")}_idx`,
          key: Object.fromEntries(fields.map((field) => [field, 1])),
          unique: false,
        });
      }
      if (unique) {
        const fields = unique[1].split(",").map((value) => value.trim());
        expected.push({
          collection: model,
          name: `${model}_${fields.join("_")}_key`,
          key: Object.fromEntries(fields.map((field) => [field, 1])),
          unique: true,
        });
      }
      if (fieldUnique) {
        expected.push({
          collection: model,
          name: `${model}_${fieldUnique[1]}_key`,
          key: { [fieldUnique[1]]: 1 },
          unique: true,
        });
      }
    }
  }
  return expected;
}

function keySignature(key) {
  return Object.entries(key || {})
    .map(([field, value]) => `${field}:${value}`)
    .join(",");
}

function assertExpectedSet(expected) {
  const signatures = expected
    .map((entry) => `${entry.collection}:${keySignature(entry.key)}:${entry.unique}`)
    .sort();
  const required = [
    "LoginAttempt:expiresAt:1:false",
    "LoginAttempt:key:1:true",
    "Session:refreshTokenHash:1:false",
    "Session:userId:1:false",
  ].sort();
  if (JSON.stringify(signatures) !== JSON.stringify(required)) {
    fail(
      "Auth index definitions in schema.prisma changed. Expected exactly " +
        "Session(userId, refreshTokenHash) and LoginAttempt(unique key, expiresAt). Update this script intentionally."
    );
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set in backend/.env");
  const dbName = databaseName(url);
  if (dbName !== "pharma_management") {
    fail(`Refusing: database is "${dbName || "(unknown)"}", expected exactly "pharma_management".`);
  }
  if (apply && productionLike(dbName) && !iUnderstandProduction) {
    fail(
      "Refusing to apply against production-like database pharma_management without --i-understand-production. " +
        "Dry-run is the default; pass the flag only after backup and approval."
    );
  }

  const expected = parseSchema();
  assertExpectedSet(expected);

  const prisma = new PrismaClient();
  try {
    const collectionResult = await prisma.$runCommandRaw({ listCollections: 1, nameOnly: true });
    const collections = new Set((collectionResult?.cursor?.firstBatch || []).map((item) => item.name));
    for (const model of expectedModels) {
      if (!collections.has(model)) fail(`Collection ${model} does not exist yet; create it explicitly before this step.`);
    }

    const state = {};
    for (const model of expectedModels) {
      const countResult = await prisma.$runCommandRaw({ count: model });
      const indexResult = await prisma.$runCommandRaw({ listIndexes: model, cursor: {} });
      state[model] = {
        count: Number(countResult?.n) || 0,
        indexes: indexResult?.cursor?.firstBatch || [],
      };
    }

    // The login throttle's unique key is a correctness requirement; never add
    // the unique index while duplicate keys exist.
    const duplicates = await prisma.$runCommandRaw({
      aggregate: "LoginAttempt",
      pipeline: [
        { $group: { _id: "$key", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 20 },
      ],
      cursor: {},
    });
    const duplicateKeys = duplicates?.cursor?.firstBatch || [];
    if (duplicateKeys.length > 0) {
      fail(
        `Refusing: LoginAttempt.key has ${duplicateKeys.length} duplicate group(s); review before adding the unique index.`
      );
    }

    const plan = [];
    for (const entry of expected) {
      const indexes = state[entry.collection].indexes;
      const byName = indexes.find((index) => index.name === entry.name);
      if (byName) {
        const same =
          keySignature(byName.key) === keySignature(entry.key) &&
          Boolean(byName.unique) === entry.unique;
        if (!same) {
          fail(`Conflict: index ${entry.name} exists with a different definition in ${entry.collection}.`);
        }
        plan.push({ ...entry, status: "present" });
        continue;
      }
      const sameKey = indexes.find(
        (index) => index.name !== "_id_" && keySignature(index.key) === keySignature(entry.key)
      );
      if (sameKey) {
        fail(
          `Conflict: ${entry.collection} already has index ${sameKey.name} for the same key (${keySignature(entry.key)}) but a different name/uniqueness.`
        );
      }
      plan.push({ ...entry, status: "missing" });
    }

    console.log(`Database: ${dbName} (${apply ? "APPLY" : "dry-run"})`);
    console.log("Counts:");
    for (const model of expectedModels) console.log(`  ${model.padEnd(14)} ${state[model].count}`);
    console.log("Auth indexes:");
    for (const item of plan) {
      console.log(
        `  ${item.status === "present" ? "✓" : "✗"} ${item.name.padEnd(34)} ${item.collection} {${keySignature(item.key)}}${item.unique ? " UNIQUE" : ""}`
      );
    }
    const missing = plan.filter((item) => item.status === "missing");
    console.log(`Verified definition source: backend/prisma/schema.prisma; TTL: none declared.`);
    if (missing.length === 0) {
      console.log("Auth indexes are already complete. No writes performed.");
      return;
    }
    if (!apply) {
      console.log(`Dry-run only. ${missing.length} index(es) would be created. No writes performed.`);
      console.log("To apply, run with --apply --i-understand-production after backup and approval.");
      return;
    }

    for (const item of missing) {
      const index = { key: item.key, name: item.name };
      if (item.unique) index.unique = true;
      await prisma.$runCommandRaw({ createIndexes: item.collection, indexes: [index] });
      console.log(`Created ${item.name} on ${item.collection}.`);
    }

    // Re-read and verify, never assume the server honored the request.
    for (const item of missing) {
      const indexResult = await prisma.$runCommandRaw({ listIndexes: item.collection, cursor: {} });
      const indexes = indexResult?.cursor?.firstBatch || [];
      const found = indexes.find((index) => index.name === item.name);
      if (
        !found ||
        keySignature(found.key) !== keySignature(item.key) ||
        Boolean(found.unique) !== item.unique
      ) {
        fail(`Post-create verification failed for ${item.name}.`);
      }
    }
    console.log(`Verified: created ${missing.length} auth index(es).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
