/**
 * Builds (or rebuilds) the demo school "مدرسة أوج التجريبية".
 *
 *   pnpm --filter @workspace/scripts run reset-demo
 *
 * 1. Makes sure the 25 fixed demo auth users exist (teacher rana.demo, student yazan.demo,
 *    demo.s02 … demo.s24) with the public demo password, and records them in demo_accounts.
 * 2. Generates small real files (dish images = PNG, reports = PDF), uploads them to
 *    submission-files/demo/… and records them in demo_files.
 * 3. Calls public.reset_demo(): deletes ONLY is_demo schools and recreates the demo school.
 *    The same function runs daily via pg_cron, reusing the stored accounts and files.
 *
 * Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL. Never touches real schools.
 */
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import pg from "pg";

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

// ---------------------------------------------------------------- tiny file generators

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A top-down "photo" of a plated dish: table, plate, rim and a few food portions. */
function dishPng(seed: number): Buffer {
  const W = 320, H = 220;
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const table: [number, number, number] = [120 + Math.floor(rnd() * 50), 80 + Math.floor(rnd() * 30), 50];
  const foods: { x: number; y: number; r: number; c: [number, number, number] }[] = [];
  const palette: [number, number, number][] = [[214, 160, 60], [190, 70, 40], [90, 150, 60], [235, 215, 160], [160, 100, 50], [230, 120, 40]];
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 38;
    foods.push({ x: 160 + Math.cos(a) * d, y: 110 + Math.sin(a) * d, r: 18 + rnd() * 18, c: palette[Math.floor(rnd() * palette.length)]! });
  }
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 160, y - 110);
      let c: [number, number, number] = [table[0] - ((x + y) % 23 < 2 ? 15 : 0), table[1], table[2]];
      if (d < 98) c = [205, 205, 210];
      if (d < 92) c = [246, 246, 248];
      for (const f of foods) if (Math.hypot(x - f.x, y - f.y) < f.r) c = f.c;
      raw.set(c, y * (W * 3 + 1) + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** One-page A4 PDF with Helvetica text lines (text is extractable). */
function textPdf(lines: string[]): Buffer {
  const esc = (t: string) => t.replace(/[\\()]/g, (m) => `\\${m}`);
  const body = lines.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${780 - i * 22} Td (${esc(l)}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const STYLES = [
  "Silver service: food is served from a platter by the waiter at the table.",
  "Plate service: food is plated in the kitchen, so portions stay consistent.",
  "Buffet service: guests serve themselves, which suits large events.",
  "Counter service: customers order at a counter, common in cafes.",
  "Family service: shared dishes are placed on the table for the group.",
  "Gueridon service: food is finished on a trolley next to the guest.",
  "Tray service: meals are delivered on trays, used in hospitals and flights.",
];
function reportLines(title: string, student: string, seed: number): string[] {
  const pick = (k: number) => STYLES[(seed * 3 + k) % STYLES.length]!;
  return [
    title,
    `Learner: ${student}    Unit 1: Food and Beverage Service`,
    "",
    pick(0),
    pick(1),
    pick(2),
    "",
    "Customer needs: business guests want speed, families want value,",
    "and events need a style that serves many guests at the same time.",
    `Conclusion: for our outlet I recommend ${pick(3).split(":")[0]!.toLowerCase()}.`,
  ];
}

type DemoFile = { key: string; path: string; file_name: string; mime: string; kind: "image" | "pdf"; data: Buffer; text: string | null };

function buildFiles(): DemoFile[] {
  const files: DemoFile[] = [];
  const pdf = (key: string, file_name: string, lines: string[]) =>
    files.push({ key, path: `demo/${key}.pdf`, file_name, mime: "application/pdf", kind: "pdf", data: textPdf(lines), text: lines.filter(Boolean).join("\n") });
  for (let i = 1; i <= 24; i++) {
    const n = String(i).padStart(2, "0");
    pdf(`a-${n}`, "task-a-service-styles.pdf", reportLines("Task A - Food service styles", `Learner ${n}`, i));
    files.push({ key: `b-${n}`, path: `demo/b-${n}.png`, file_name: "main-dish.png", mime: "image/png", kind: "image", data: dishPng(i), text: null });
  }
  // The SAME file handed in by two learners (6 and 7): used by the similarity check (milestone 10).
  pdf("a-copy", "task-a-service-styles.pdf", reportLines("Task A - Food service styles", "Learner 06", 6));
  for (const g of [2, 3, 4]) {
    pdf(`g-a-${g}`, "event-plan.pdf", [
      "Task A - School hospitality event plan", `Group ${g}    Unit 1: Food and Beverage Service`, "",
      "Stage 1: agree the date, budget (150 JOD) and number of guests (60).",
      "Stage 2: choose a buffet menu and order ingredients two days before.",
      "Stage 3: assign roles - set-up, kitchen, service, cleaning.",
      `Risk: food allergies - every dish is labelled (group ${g}).`,
    ]);
  }
  for (const g of [2, 3]) {
    pdf(`g-b-${g}`, "event-review.pdf", [
      "Task B - Event review", `Group ${g}`, "",
      "Feedback forms: 41 of 60 guests answered.",
      "Strengths: friendly service, food was hot, good variety.",
      "Weaknesses: the queue at the buffet was long at the start.",
      "Improvement: open two buffet lines next time.",
    ]);
  }
  return files;
}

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
  for (const f of files) await upload(f);
  await db.query("begin");
  await db.query("delete from public.demo_files where not (key = any($1))", [files.map((f) => f.key)]);
  for (const f of files) {
    await db.query(
      `insert into public.demo_files (key, path, file_name, mime, kind, size_bytes, sha256, extracted_text) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (key) do update set path = excluded.path, file_name = excluded.file_name, mime = excluded.mime, kind = excluded.kind,
         size_bytes = excluded.size_bytes, sha256 = excluded.sha256, extracted_text = excluded.extracted_text`,
      [f.key, f.path, f.file_name, f.mime, f.kind, f.data.length, createHash("sha256").update(f.data).digest("hex"), f.text],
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
