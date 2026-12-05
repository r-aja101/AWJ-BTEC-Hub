/**
 * Applies numbered SQL migrations from supabase/migrations to the Supabase
 * database, in order, each exactly once.
 *
 *   pnpm --filter @workspace/scripts run migrate           # apply pending
 *   pnpm --filter @workspace/scripts run migrate -- --status   # list only
 *
 * Requires the SUPABASE_DB_URL secret (Session pooler connection string).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../supabase/migrations",
);
const FILE_PATTERN = /^(\d{3})_[a-z0-9_]+\.sql$/;

type MigrationFile = { version: string; name: string; sql: string; checksum: string };

function loadMigrations(): MigrationFile[] {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  const seen = new Set<string>();
  return files.map((name) => {
    const match = FILE_PATTERN.exec(name);
    if (!match) throw new Error(`Invalid migration file name: ${name} (expected 001_name.sql)`);
    const version = match[1]!;
    if (seen.has(version)) throw new Error(`Duplicate migration number: ${version}`);
    seen.add(version);
    const sql = readFileSync(path.join(MIGRATIONS_DIR, name), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    return { version, name, sql, checksum };
  });
}

async function main(): Promise<void> {
  const statusOnly = process.argv.includes("--status");
  const connectionString = process.env["SUPABASE_DB_URL"];
  if (!connectionString) {
    throw new Error("SUPABASE_DB_URL is not set. Add it in Replit Secrets.");
  }

  // The direct host (db.<ref>.supabase.co) is IPv6-only and unreachable from Replit.
  if (/^db\.[a-z0-9]+\.supabase\.co$/.test(new URL(connectionString).hostname)) {
    throw new Error(
      "SUPABASE_DB_URL is the Direct connection string (IPv6-only). " +
        "Use the Session pooler string instead: Supabase > Connect > Session pooler " +
        "(host looks like aws-0-<region>.pooler.supabase.com, user postgres.<project-ref>).",
    );
  }

  const client = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    // RLS with no policies keeps this table invisible to the public API.
    await client.query(`
      create table if not exists public.schema_migrations (
        version    text primary key,
        name       text not null,
        checksum   text not null,
        applied_at timestamptz not null default now()
      );
      alter table public.schema_migrations enable row level security;
    `);

    const { rows } = await client.query<{ version: string; checksum: string }>(
      "select version, checksum from public.schema_migrations",
    );
    const applied = new Map(rows.map((r) => [r.version, r.checksum]));
    const migrations = loadMigrations();

    for (const m of migrations) {
      const prev = applied.get(m.version);
      if (prev && prev !== m.checksum) {
        throw new Error(
          `Migration ${m.name} was edited after being applied. Create a new numbered migration instead.`,
        );
      }
    }

    const pending = migrations.filter((m) => !applied.has(m.version));
    for (const m of migrations) {
      console.log(`${applied.has(m.version) ? "applied " : "pending "} ${m.name}`);
    }
    if (statusOnly) return;
    if (pending.length === 0) {
      console.log("Database is up to date.");
      return;
    }

    for (const m of pending) {
      console.log(`Applying ${m.name} ...`);
      await client.query("begin");
      try {
        await client.query(m.sql);
        await client.query(
          "insert into public.schema_migrations (version, name, checksum) values ($1, $2, $3)",
          [m.version, m.name, m.checksum],
        );
        await client.query("commit");
      } catch (err) {
        await client.query("rollback");
        throw new Error(`Failed in ${m.name}: ${(err as Error).message}`);
      }
      console.log(`Applied ${m.name}`);
    }
    // Ask PostgREST to pick up new functions/tables immediately.
    await client.query("notify pgrst, 'reload schema'");
    console.log(`Done. Applied ${pending.length} migration(s).`);
  } finally {
    await client.end();
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
