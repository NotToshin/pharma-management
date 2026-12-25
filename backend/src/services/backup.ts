import { MongoClient, BSON } from "mongodb";
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { put, list, del, get } from "@vercel/blob";
import type { Request, Response } from "express";

const prefix = "ak-daily/";
const dayMs = 86400000;

// Encrypted newline-delimited canonical Extended JSON, preserving BSON dates,
// ObjectIds and numbers. Only business and access-control data are recoverable.
export function seal(data: Buffer, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const payload = Buffer.concat([cipher.update(gzipSync(data)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]);
}

export function unseal(data: Buffer, key: Buffer) {
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return gunzipSync(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]));
}

export async function snapshot(url: string) {
  const client = new MongoClient(url, { maxPoolSize: 2, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 30000 });
  const session = client.startSession({ snapshot: true });
  try {
    const db = client.db();
    const names = (await db.listCollections({}, { nameOnly: true }).toArray())
      .map(c => c.name).filter(n => !n.startsWith("system.") && !["Session","LoginAttempt","ReportJob"].includes(n));
    if (!names.length) throw new Error("Empty database");
    const chunks: Buffer[] = [];
    let bytes = 0, documents = 0;
    function append(value: object) {
      const part = Buffer.from(BSON.EJSON.stringify(value, { relaxed: false }) + "\n");
      bytes += part.length;
      if (bytes > 192 * 1024 * 1024) throw new Error("Archive exceeds memory budget");
      chunks.push(part);
    }
    append({ format: 1, createdAt: new Date() });
    for (const name of names.sort()) {
      const collection = db.collection(name);
      append({ collection: name, indexes: await collection.listIndexes().toArray() });
      for await (const doc of collection.find({}, { session, promoteValues: false })) {
        append({ document: doc });
        documents++;
      }
    }
    if (!documents) throw new Error("No records");
    return { data: Buffer.concat(chunks), collections: names.length, documents };
  } finally {
    await session.endSession();
    await client.close();
  }
}

export function expired(paths: string[], now: number) {
  const cutoff = new Date(now - 6 * dayMs).toISOString().slice(0,10);
  return paths.filter(path => /^ak-daily\/\d{4}-\d{2}-\d{2}\.enc$/.test(path) && path.slice(prefix.length, -4) < cutoff);
}

export async function dailyBackup(req: Request, res: Response) {
  const secret = process.env.CRON_SECRET;
  const hash = (v: string) => createHash("sha256").update(v).digest();
  if (!secret || !timingSafeEqual(hash(req.get("authorization") || ""), hash("Bearer " + secret))) {
    res.sendStatus(401);
    return;
  }
  try {
    const key = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY || "", "hex");
    if (key.length !== 32 || !process.env.DATABASE_URL) throw new Error("Missing backup configuration");
    const now = Date.now();
    const path = prefix + new Date(now).toISOString().slice(0,10) + ".enc";
    const { data, documents, collections } = await snapshot(process.env.DATABASE_URL);
    const archive = seal(data, key);
    if (!unseal(archive, key).equals(data)) throw new Error("Invalid backup");
    const saved = await put(path, archive, { access: "private", allowOverwrite: true, addRandomSuffix: false,
      contentType: "application/octet-stream", multipart: archive.length > 5 * 1024 * 1024 });
    const read = await get(saved.pathname, { access: "private", useCache: false });
    if (!read?.stream || !Buffer.from(await new globalThis.Response(read.stream).arrayBuffer()).equals(archive)) {
      throw new Error("Stored bytes differ");
    }
    const paths: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor });
      paths.push(...page.blobs.map(b => b.pathname));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    const old = expired(paths, now);
    if (old.length) await del(old);
    res.set("Cache-Control","no-store").json({ verified: true, collections, documents, removed: old.length });
  } catch (error) {
    console.error(JSON.stringify({ event: "backup.failed", kind: (error as Error).name, code: (error as {code?: number}).code }));
    res.status(503).json({ verified: false });
  }
}
