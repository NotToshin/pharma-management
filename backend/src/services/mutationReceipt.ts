import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { Request } from "express";
import { AppError } from "../errors";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export type RetryKey = { id: string; bodyHash: string };

export function retryKey(req: Request, operation: string): RetryKey | undefined {
  const key = req.get("Idempotency-Key");
  if (!key) return;
  if (!req.user || !/^[a-zA-Z0-9_-]{8,128}$/.test(key)) throw new AppError("Invalid idempotency key", 400);
  return { id: digest(JSON.stringify([req.user.id, operation, key])), bodyHash: digest(JSON.stringify(req.body)) };
}

// Persist success in the same transaction as its business writes. The MongoDB
// primary key prevents two concurrent requests from both committing.
export async function once<T>(tx: Prisma.TransactionClient, key: RetryKey | undefined, run: () => Promise<T>): Promise<T> {
  if (!key) return run();
  const previous = await tx.mutationReceipt.findUnique({ where: { id: key.id } });
  if (previous) {
    if (previous.bodyHash !== key.bodyHash) throw new AppError("Retry key already used with different data", 409);
    return previous.result as T;
  }
  const result = await run();
  await tx.mutationReceipt.create({ data: { ...key, result: JSON.parse(JSON.stringify(result)) } });
  return result;
}
