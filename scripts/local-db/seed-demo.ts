/**
 * Local only: fills the throwaway Postgres from scripts/local-db/run.sh with the demo accounts and
 * demo file records, then calls reset_demo() there. Never connects to Supabase (socket /tmp/awj-localdb).
 *
 *   pnpm --filter @workspace/scripts exec tsx local-db/seed-demo.ts
 */
import { createHash } from "node:crypto";
import pg from "pg";
import { ACCOUNTS, LOGIN_DOMAIN } from "../src/demo-accounts";
import { buildFiles } from "../src/demo-files";

const db = new pg.Client({ host: "/tmp/awj-localdb", port: 5499, user: "postgres", database: "awj" });
await db.connect();
try {
  await db.query("begin");
  for (const a of ACCOUNTS) {
    const { rows } = await db.query<{ id: string }>(
      "insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id",
      [`${a.username}@${LOGIN_DOMAIN}`],
    );
    await db.query(
      "insert into public.demo_accounts (user_id, slot, role, full_name, username, idx) values ($1, $2, $3, $4, $5, $6)",
      [rows[0]!.id, a.slot, a.role, a.full_name, a.username, a.idx],
    );
  }
  for (const f of buildFiles()) {
    await db.query(
      `insert into public.demo_files (key, path, file_name, mime, kind, size_bytes, sha256, extracted_text, dhash)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [f.key, f.path, f.file_name, f.mime, f.kind, f.data.length, createHash("sha256").update(f.data).digest("hex"), f.text, f.dhash],
    );
    await db.query(
      "insert into storage.objects (bucket_id, name, metadata) values ('submission-files', $1, $2)",
      [f.path, { mimetype: f.mime, size: f.data.length }],
    );
  }
  await db.query("commit");
  const { rows } = await db.query<{ r: unknown }>("select public.reset_demo() as r");
  console.log("reset_demo:", JSON.stringify(rows[0]!.r));
} finally {
  await db.end();
}
