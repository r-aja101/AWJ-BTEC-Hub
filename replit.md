# أوج AWJ

Arabic (RTL) BTEC platform for teachers and students in Jordan: versioned submissions, class radar, fast criterion grading (P/M/D) and auto-drafted feedback in one place. Built for a BTEC hackathon (official deadline Mon 7 Dec 2026, 8pm Amman; target finish Sun 6 Dec).

## Run & Operate

- Web app workflow: `artifacts/awj: web` (preview path `/`)
- `pnpm --filter @workspace/scripts run migrate` — apply pending Supabase migrations (`-- --status` to list)
- `pnpm run typecheck` — full typecheck across all packages
- Required secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (public, injected into the frontend via vite `define`), `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` (server-side scripts only — never expose to the frontend)

## Stack

- React + TypeScript + Tailwind (Vite), wouter routing, TanStack Query
- Supabase: Postgres + RLS + PL/pgSQL RPCs, Auth, Storage, Realtime. No custom backend for app logic.
- Migrations: plain numbered SQL files applied by `scripts/src/migrate.ts`

## Where things live

- `artifacts/awj/` — the web app (frontend talks to Supabase directly via `src/lib/supabase.ts`)
- `supabase/migrations/NNN_name.sql` — database source of truth (tables, RLS, functions)
- `scripts/src/` — migrate / seed / reset scripts (use service role / DB URL)

## Architecture decisions

- User mandated Supabase for all data; do NOT use the Replit database or the shared api-server for app data.
- Important logic (deadline lock, version numbers, radar rules, join-by-code, approvals) lives in PL/pgSQL; frontend guards are convenience only, RLS is the real protection.
- Migrations are immutable once applied (runner verifies checksums); every change = new numbered file.

## Product

- Roles: coordinator ("المدير": creates school, approves users and assigns roles), teacher, student.
- Unified signup (no role choice): name, username OR email, password, school code → signed in immediately as pending with NO role. The coordinator approves as student/teacher (single or batch), rejects, switches role, or disables — only via RPCs (`approve_users`, `reject_user`, `set_user_role`, `set_user_disabled`). Creating a school (`/signup/school`) makes an approved coordinator.
- Username logins map to `<username>@users.awj.app` (must match `login_domain` in migration 003 and `LOGIN_EMAIL_DOMAIN` in `src/lib/auth.ts`).
- `my_role()` is NULL unless approved and not disabled, so RLS built on it hides everything from pending/rejected/disabled users.
- Profiles/schools are created only by the `handle_new_user` trigger on `auth.users` (from signUp metadata); clients never write them directly.
- Routes: guest `/` `/login` `/signup?code=` `/signup/school`; `/home` (pending/rejected/disabled, polls every 15s), `/profile`, `/coordinator`, `/t` (teacher), `/s/join` (student).
- Real schools (مؤتة، الجعفرية، المزار) are created by `pnpm --filter @workspace/scripts run seed-schools` (idempotent). Their coordinators are created by the owner in the Supabase dashboard (email `<username>@users.awj.app`, Auto Confirm ON) and linked with `supabase/admin/link_coordinators.sql`. Never create or store their passwords.
- `schools.is_demo`: only the judges' demo school is true. Any demo reset must delete ONLY `is_demo = true` schools; real schools must never be touched.
- `/profile` ("ملفي", opened from the header name): edit name, change password (current password verified by re-sign-in first), coordinator renames school (`update_school_name`).
- Security tests: `pnpm --filter @workspace/scripts run test:security` (live Supabase; creates and deletes throwaway users).

## User preferences

- All reports/messages to the user in Arabic.
- Work milestone by milestone; after each one: self-test, short Arabic report (what was done, how to try it, decisions needed), then STOP and wait.
- Do not break earlier milestones; propose plan changes before making them.
- Milestone order: 0 → 1 → 2 → 3 → 4 → 5 (radar) → 12 (demo data + landing + demo buttons) → 6 → 7 → 9 → 8 → 10 → 11 → 13.
- Publish to Replit right after milestone 1.
- Free only: no paid APIs, no external AI. Allowed libs: qrcode, xlsx, pdf.js, mammoth, browser-image-compression. No jszip.
- UI: Arabic, RTL, dark #0B0B14, primary #9D00FF, red/yellow/green status colors, mobile-first, minimal text.

## Gotchas

- Use the Supabase **Session pooler** connection string for `SUPABASE_DB_URL` (direct connection is IPv6-only).
- Every new public table must enable RLS in its migration, otherwise it is exposed through the public API.
- Supabase grants EXECUTE on new public functions to anon/authenticated by default: always `revoke ... from public, anon, authenticated` then grant explicitly.
- Supabase Auth rejects reserved email domains (example.com, *.local); the username login domain must look like a real domain.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
