/**
 * Builds (or rebuilds) the demo school "مدرسة أوج التجريبية".
 *
 *   pnpm --filter @workspace/scripts run reset-demo
 *
 * 1. Makes sure the 25 fixed demo auth users exist (teacher rana.demo, student yazan.demo,
 *    demo.s02 … demo.s24) with the public demo password, and records them in demo_accounts.
 * 2. Generates small real files (dish images = PNG, reports = PDF — see demo-files.ts), uploads them to
 *    submission-files/demo/… and records them in demo_files.
 * 3. Calls public.reset_demo(): deletes ONLY is_demo schools and recreates the demo school.
 *    The same function runs daily via pg_cron, reusing the stored accounts and files.
 *
 * Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL. Never touches real schools.
 */
import { createHash } from "node:crypto";
import pg from "pg";
import { buildFiles, similarPairs, type DemoFile } from "./demo-files";

// Must match artifacts/awj/src/lib/demo.ts (public: shown to every visitor).
const DEMO_PASSWORD = "awj-demo-2026";
const LOGIN_DOMAIN = "users.awj.app";

type Account = { slot: string; username: string; full_name: string; role: "teacher" | "student"; idx: number };

const STUDENT_NAMES = [
  "يزن العتوم", "عمر الزعبي", "محمد الخوالدة", "أحمد العبادي", "زيد المجالي", "خالد الطراونة",
  "حمزة الرواشدة", "عبدالله الشوبكي", "سيف النعيمات", "ليث الحياري", "مالك القضاة", "يوسف البطاينة",
  "أنس الشرمان", "معاذ الحوامدة", "بشار الكركي", "فارس الدعجة", "قيس العمري", "براء السرحان",
  "هاشم المومني", "رامي الحمايدة", "مهند الربابعة", "طارق الجبور", "سامر الصرايرة", "عدي الفايز",
];

const ACCOUNTS: Account[] = [
  { slot: "teacher", username: "rana.demo", full_name: "أ. رنا", role: "teacher", idx: 0 },
  ...STUDENT_NAMES.map((full_name, i): Account => {
    const n = String(i + 1).padStart(2, "0");
    return i === 0
      ? { slot: "yazan", username: "yazan.demo", full_name, role: "student", idx: 1 }
      : { slot: `s${n}`, username: `demo.s${n}`, full_name, role: "student", idx: i + 1 };
  }),
];

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const dbUrl = process.env.SUPABASE_DB_URL;
if (!url || !key || !dbUrl) throw new Error("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL are required");
const headers = { apikey: key, Authorization: `Bearer ${key}` };

// ---------------------------------------------------------------- main

async function adminCreateUser(email: string): Promise<string> {
  const r = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: DEMO_PASSWORD, email_confirm: true }),
  });
  if (!r.ok) throw new Error(`Create ${email} failed (${r.status}): ${await r.text()}`);
  return ((await r.json()) as { id: string }).id;
}
async function adminDeleteUser(id: string): Promise<void> {
  const r = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: "DELETE", headers });
  if (!r.ok) throw new Error(`Delete ${id} failed (${r.status}): ${await r.text()}`);
}
async function upload(f: DemoFile): Promise<void> {
  const r = await fetch(`${url}/storage/v1/object/submission-files/${f.path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": f.mime, "x-upsert": "true" },
    body: f.data,
  });
  if (!r.ok) throw new Error(`Upload ${f.path} failed (${r.status}): ${await r.text()}`);
}

const db = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  // 1. accounts: keep existing users whose password is still the demo password, recreate the rest.
  const ids = new Map<string, string>();
  const broken: string[] = [];
  for (const a of ACCOUNTS) {
    const email = `${a.username}@${LOGIN_DOMAIN}`;
    const { rows } = await db.query<{ id: string; ok: boolean }>(
      "select id, encrypted_password = extensions.crypt($2, encrypted_password) as ok from auth.users where email = $1",
      [email, DEMO_PASSWORD],
    );
    if (rows[0]?.ok) ids.set(a.slot, rows[0].id);
    else if (rows[0]) broken.push(rows[0].id);
  }
  if (broken.length) {
    // A real (non-demo) profile must never be removed here.
    const { rows } = await db.query(
      "select 1 from public.profiles p join public.schools s on s.id = p.school_id where p.id = any($1) and not s.is_demo",
      [broken],
    );
    if (rows.length) throw new Error("A demo email belongs to a real-school account; aborting.");
    await db.query("delete from public.schools where is_demo");
    for (const id of broken) await adminDeleteUser(id);
  }
  for (const a of ACCOUNTS) {
    if (!ids.has(a.slot)) ids.set(a.slot, await adminCreateUser(`${a.username}@${LOGIN_DOMAIN}`));
  }
  await db.query("begin");
  await db.query("delete from public.demo_accounts where not (user_id = any($1))", [[...ids.values()]]);
  for (const a of ACCOUNTS) {
    await db.query(
      `insert into public.demo_accounts (user_id, slot, role, full_name, username, idx) values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id) do update set slot = excluded.slot, role = excluded.role, full_name = excluded.full_name,
         username = excluded.username, idx = excluded.idx`,
      [ids.get(a.slot), a.slot, a.role, a.full_name, a.username, a.idx],
    );
  }
  await db.query("commit");
  console.log(`accounts: ${ACCOUNTS.length} ready (${broken.length} recreated)`);

  // 2. files
  const files = buildFiles();
  // Only the intended pairs may look similar (milestone 10): identical a-copy, a-10 ≈ a-near, b-05 ≈ b-resized.
  const similar = similarPairs(files).map((p) => `${p.a}/${p.b}`).sort().join(",");
  if (similar !== "a-10/a-near,b-05/b-resized") throw new Error(`Unexpected similar demo files: ${similar}`);
  for (const f of files) await upload(f);
  await db.query("begin");
  await db.query("delete from public.demo_files where not (key = any($1))", [files.map((f) => f.key)]);
  for (const f of files) {
    await db.query(
      `insert into public.demo_files (key, path, file_name, mime, kind, size_bytes, sha256, extracted_text, dhash) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (key) do update set path = excluded.path, file_name = excluded.file_name, mime = excluded.mime, kind = excluded.kind,
         size_bytes = excluded.size_bytes, sha256 = excluded.sha256, extracted_text = excluded.extracted_text, dhash = excluded.dhash`,
      [f.key, f.path, f.file_name, f.mime, f.kind, f.data.length, createHash("sha256").update(f.data).digest("hex"), f.text, f.dhash],
    );
  }
  await db.query("commit");
  console.log(`files: ${files.length} uploaded`);

  // 3. Vault keys so reset_demo() (also the daily pg_cron run) can delete demo uploads via the Storage API
  for (const [name, value] of [["awj_supabase_url", url], ["awj_service_role_key", key]] as const) {
    const { rows: found } = await db.query<{ id: string }>("select id from vault.secrets where name = $1", [name]);
    if (found[0]) await db.query("select vault.update_secret($1, $2)", [found[0].id, value]);
    else await db.query("select vault.create_secret($1, $2)", [value, name]);
  }

  // 4. rebuild the demo school
  const { rows } = await db.query<{ r: unknown }>("select public.reset_demo() as r");
  console.log("reset_demo:", JSON.stringify(rows[0]!.r));
} finally {
  await db.end();
}
