# Production recovery

Record each healthy production alias deployment ID before releasing. Deploy backend and frontend separately from their respective directories. After each promotion run `node scripts/release-guard.mjs backend CANDIDATE_ID PREVIOUS_ID` or substitute frontend. Supply VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID from the release runner's secret store. The guard rolls back after three failing HTTP health checks, verifies recovery and exits nonzero on rollback. Investigate inconclusive network or permission errors manually. Test with `node --test scripts/release-guard.test.mjs`. This restores code only. Never replay payments automatically.

## Backups

Set production CRON_SECRET, BLOB_READ_WRITE_TOKEN (private store) and BACKUP_ENCRYPTION_KEY (32 random bytes as hex). Preserve a separate protected copy of the key before rotation or project deletion. At 20:00 UTC the cron archives business collections and indexes, excluding sessions, login attempts and report jobs. A verified upload prunes files before the seven most recent UTC dates. Check for backup.failed and a missing daily file. The raw archive limit is 192 MiB. Move larger exports to a streaming backup worker before reaching that size.

For recovery download the private file in an isolated environment and run unseal from backend/dist/services/backup with the encrypted Buffer and Buffer.from(key, "hex"). Read each line with BSON.EJSON.parse(line, {relaxed:false}). Verify format 1, create each collection in an empty staging database, insert subsequent document records without changing IDs and rebuild indexes except _id_. Verify counts, balances and invoice references before a separately approved cutover. Require fresh logins.
