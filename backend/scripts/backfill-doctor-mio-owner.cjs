/**
 * Backfills Doctor.assignedMio from the legacy `territoryAndMio` label
 * ("<territory> / MIO: <name>"). Safe to re-run; only fills missing values.
 *
 *   npm run doctors:backfill-mio
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

const extractMioName = (territoryAndMio) => {
  const match = /MIO:\s*(.+)$/i.exec((territoryAndMio || "").trim());
  const name = match?.[1]?.trim();
  return name ? name : null;
};

async function main() {
  const doctors = await prisma.doctor.findMany({
    select: { id: true, doctorName: true, territoryAndMio: true, assignedMio: true },
  });

  let scanned = 0;
  let updated = 0;
  let unresolved = 0;
  for (const doctor of doctors) {
    if (doctor.assignedMio?.trim()) continue;
    scanned += 1;
    const assignedMio = extractMioName(doctor.territoryAndMio);
    if (!assignedMio) {
      unresolved += 1;
      continue;
    }
    await prisma.doctor.update({
      where: { id: doctor.id },
      data: { assignedMio },
    });
    updated += 1;
  }

  console.log(
    `Doctor MIO backfill: ${updated} updated, ${unresolved} left without an owner, ${scanned} missing scanned.`
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
