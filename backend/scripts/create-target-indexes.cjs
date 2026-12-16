#!/usr/bin/env node
/**
 * Target-index step for deployments where a full `prisma db push` is blocked.
 *
 *   node scripts/create-target-indexes.cjs                 # dry-run (default, read-only)
 *   node scripts/create-target-indexes.cjs --apply --i-understand-production
 *
 * Creates ONLY the TerritoryTarget uniqueness index declared in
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
if (args.has("--help")) {
  console.log(
    "Usage: node scripts/create-target-indexes.cjs [--apply --i-understand-production]\n" +
      "Dry-run by default. Adds TerritoryTarget(mioName, territory, fiscalYear) UNIQUE."
  );
  process.exit(0);
}

const collection = "TerritoryTarget";
const expected = {
  name: "TerritoryTarget_mioName_territory_fiscalYear_key",
  key: { mioName: 1, territory: 1, fiscalYear: 1 },
  unique: true,
};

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

function keySignature(key) {
  return Object.entries(key || {})
    .map(([field, value]) => `${field}:${value}`)
    .join(",");
}

function assertSchemaDeclaration() {
  const schemaPath = path.join(__dirname, "..", "prisma", "schema.prisma");
  const source = fs.readFileSync(schemaPath, "utf8");
  const model = source.match(/model\s+TerritoryTarget\s*\{([\s\S]*?)\n\}/);
  if (!model) fail("Model TerritoryTarget not found in schema.prisma");
  if (!/@@unique\(\[mioName,\s*territory,\s*fiscalYear\]\)/.test(model[1])) {
    fail(
      "prisma/schema.prisma does not declare @@unique([mioName, territory, fiscalYear]) on TerritoryTarget. Update this script intentionally."
    );
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set in backend/.env");
  const dbName = databaseName(url);
  if (apply && productionLike(dbName) && !iUnderstandProduction) {
    fail(
      `Refusing to apply against production-like database ${dbName || "(unknown)"} without --i-understand-production. ` +
        "Dry-run is the default; pass the flag only after backup and approval."
    );
  }

  assertSchemaDeclaration();

  const prisma = new PrismaClient();
  try {
    const collectionResult = await prisma.$runCommandRaw({ listCollections: 1, nameOnly: true });
    const collections = new Set((collectionResult?.cursor?.firstBatch || []).map((item) => item.name));
    if (!collections.has(collection)) {
      fail(`Collection ${collection} does not exist yet; create it explicitly before this step.`);
    }

    const countResult = await prisma.$runCommandRaw({ count: collection });
    const indexResult = await prisma.$runCommandRaw({ listIndexes: collection, cursor: {} });
    const indexes = indexResult?.cursor?.firstBatch || [];

    // The unique index must not be added while duplicate quota keys exist. The
    // grouping is case-insensitive because the service treats names that way.
    const duplicates = await prisma.$runCommandRaw({
      aggregate: collection,
      pipeline: [
        {
          $group: {
            _id: {
              mioName: { $toLower: "$mioName" },
              territory: { $toLower: "$territory" },
              fiscalYear: { $toLower: "$fiscalYear" },
            },
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
        { $limit: 20 },
      ],
      cursor: {},
    });
    const duplicateGroups = duplicates?.cursor?.firstBatch || [];
    if (duplicateGroups.length > 0) {
      fail(
        `Refusing: ${duplicateGroups.length} duplicate MIO/territory/fiscal-year group(s) exist. ` +
          `Review and clean them first: ${JSON.stringify(duplicateGroups)}`
      );
    }

    const byName = indexes.find((index) => index.name === expected.name);
    let status;
    if (byName) {
      const same =
        keySignature(byName.key) === keySignature(expected.key) &&
        Boolean(byName.unique) === expected.unique;
      if (!same) {
        fail(`Conflict: index ${expected.name} exists with a different definition in ${collection}.`);
      }
      status = "present";
    } else {
      const sameKey = indexes.find(
        (index) => index.name !== "_id_" && keySignature(index.key) === keySignature(expected.key)
      );
      if (sameKey) {
        fail(
          `Conflict: ${collection} already has index ${sameKey.name} for the same key (${keySignature(expected.key)}) but a different name/uniqueness.`
        );
      }
      status = "missing";
    }

    console.log(`Database: ${dbName} (${apply ? "APPLY" : "dry-run"})`);
    console.log(`Count: ${collection}=${Number(countResult?.n) || 0}`);
    console.log(
      `  ${status === "present" ? "✓" : "✗"} ${expected.name} ${collection} {${keySignature(expected.key)}} UNIQUE`
    );

    if (status === "present") {
      console.log("Target index is already present. No writes performed.");
      return;
    }
    if (!apply) {
      console.log("Dry-run only. 1 index would be created. No writes performed.");
      console.log("To apply, run with --apply --i-understand-production after backup and approval.");
      return;
    }

    await prisma.$runCommandRaw({
      createIndexes: collection,
      indexes: [
        {
          key: expected.key,
          name: expected.name,
          unique: expected.unique,
        },
      ],
    });
    console.log("Created the TerritoryTarget uniqueness index.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
