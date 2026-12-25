import { randomUUID } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { AppError } from "../errors";
import prisma from "../utils/prisma";
import { dashboardService } from "./dashboardService";

const id = "dashboard-v1";
const ttl = 15000;
const leaseMs = 55000;
const backoff = 60000;

// One durable coalescing queue entry for the shared dashboard. Leases and the
// breaker live in MongoDB, so competing instances cannot publish stale work.
export async function runReport() {
  const lease = randomUUID();
  const claimed = await prisma.reportJob.updateMany({
    where: { id, dueAt: { lte: new Date() } },
    data: { state: "running", dueAt: new Date(Date.now() + leaseMs), lease, attempts: { increment: 1 } },
  });
  if (!claimed.count) return;
  try {
    const result = await dashboardService.getDashboardTelemetry();
    await prisma.reportJob.updateMany({ where: { id, lease }, data: {
      state: "done", result: JSON.parse(JSON.stringify(result)), attempts: 0,
      dueAt: new Date(Date.now() + ttl), finishedAt: new Date(), lease: null,
    } });
    return result;
  } catch (error) {
    const job = await prisma.reportJob.findUnique({ where: { id } });
    const open = (job?.attempts || 0) >= 3;
    await prisma.reportJob.updateMany({ where: { id, lease }, data: {
      state: open ? "open" : "retry", dueAt: new Date(Date.now() + (open ? backoff : 2500)), lease: null,
    } });
    throw error;
  }
}

export async function dashboardReport() {
  let job = await prisma.reportJob.findUnique({ where: { id } });
  if (!job) {
    try {
      job = await prisma.reportJob.create({ data: { id, state: "pending", dueAt: new Date() } });
    } catch (err) {
      if ((err as { code?: string }).code !== "P2002") throw err;
      job = await prisma.reportJob.findUniqueOrThrow({ where: { id } });
    }
  }
  const due = job.dueAt.getTime() <= Date.now();
  if (job.result && job.finishedAt && Date.now() - job.finishedAt.getTime() < 60000) {
    if (due) waitUntil(runReport().catch(() => console.warn(JSON.stringify({event:"report.retry"}))));
    return { ...job.result as object, asOf: job.finishedAt, refreshing: due || job.state !== "done" };
  }
  if (due) {
    const fresh = await runReport();
    if (fresh) return fresh;
  }
  if (job.state !== "open") {
    for (let i = 0; i < 8; i++) {
      await new Promise(r => setTimeout(r, 300));
      const row = await prisma.reportJob.findUnique({ where: { id } });
      if (row?.state === "done" && row.result) return row.result;
    }
  }
  throw new AppError("Dashboard temporarily unavailable. Please retry shortly.", 503);
}
