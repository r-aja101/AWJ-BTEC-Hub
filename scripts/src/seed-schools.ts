/**
 * Creates the real (non-demo) schools, without any accounts. Safe to re-run: a school that
 * already exists (same name) is left untouched and its existing code is printed.
 *
 *   pnpm --filter @workspace/scripts run seed-schools
 *
 * Uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY. These schools have is_demo = false, so a
 * demo reset never deletes them. Coordinators are created by the owner in the Supabase
 * dashboard and linked with supabase/admin/link_coordinators.sql.
 */
import { randomBytes } from "node:crypto";

const REAL_SCHOOLS = [
  "مدرسة مؤتة الثانوية للبنين",
  "مدرسة الجعفرية الثانوية للبنات",
  "مدرسة المزار الثانوية للبنات",
];

// Same alphabet as public.generate_code() (no I/O/0/1).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(randomBytes(6), (b) => ALPHABET[b % 32]).join("");

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

type School = { name: string; code: string; is_demo: boolean };

async function findSchool(name: string): Promise<School | undefined> {
  const r = await fetch(`${url}/rest/v1/schools?select=name,code,is_demo&name=eq.${encodeURIComponent(name)}`, { headers });
  if (!r.ok) throw new Error(`Lookup failed (${r.status}): ${await r.text()}`);
  return ((await r.json()) as School[])[0];
}

async function createSchool(name: string): Promise<School> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(`${url}/rest/v1/schools`, {
      method: "POST",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify({ name, code: newCode(), is_demo: false }),
    });
    if (r.ok) return ((await r.json()) as School[])[0]!;
    const body = await r.text();
    if (r.status === 409) continue; // code collision: try another code
    throw new Error(`Insert failed (${r.status}): ${body}`);
  }
  throw new Error(`Could not find a free code for ${name}`);
}

for (const name of REAL_SCHOOLS) {
  const existing = await findSchool(name);
  const school = existing ?? (await createSchool(name));
  console.log(`${existing ? "exists " : "created"}  ${school.code}  ${school.name}`);
}
