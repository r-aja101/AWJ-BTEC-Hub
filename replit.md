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
- Routes: guest `/` (landing: demo buttons, live demo radar snapshot) `/login?next=` `/signup?code=` `/signup/school`; `/home` (pending/rejected/disabled, polls every 15s), `/profile`, `/coordinator`, `/t` (teacher: class radar + classes + create), `/t/classes/:id` (code, share, groups), `/s/join?code=` (student: join + my classes). Signed-out visitors to a protected link are sent to `/login?next=` and returned after login.
- Classes (migration 005/006): teacher creates via `create_class` (6-char code); approved students of the SAME school join via `join_class` (idempotent; one student may join several classes). `auto_group` deletes the class's groups and randomly re-spreads ALL students; teacher can move anyone with `move_student`. Coordinators do not see class data (yet). Students see only their own class/membership/group and no other profiles; teachers see profiles of their own students only.
- Late joiners (migration 007) go automatically to the smallest group (lowest position on ties); a class without groups leaves them "بدون مجموعة".
- Assignments (migration 007, edits 008): routes `/t/assignments/new?class=`, `/t/assignments/:id/edit` (drafts and published), `/t/assignments/:id` (teacher: submissions table + assignment) and `/s/assignments/:id` (student: upload + submit). Writes only via `save_assignment(p_id, p_class, p_data, p_publish)` (client generates the id; tasks/criteria carry their `id` so they are updated in place) and `delete_assignment` (drafts only). Drafts need a title; publishing needs a future due date, ≥1 criterion, no empty task, and groups for group mode. Published assignments stay editable and publishable (a changed due date must be in the future); once any submission exists, saved tasks/criteria can't be deleted and level, class and mode are locked (enforced in the DB). Students see only published assignments of their classes. Files: private bucket `assignment-files` at `<teacher uid>/<assignment id>/<file>`, uploaded before saving. Due dates are entered/shown in Asia/Amman time (`src/lib/assignments.ts`).
- Submissions (migration 008): every submit = new version via `submit_assignment(p_assignment, p_files, p_answers)` (≥1 file; understanding answers optional since 009 — blanks stored as '' and the UI warns with "سلّم هكذا"; answers snapshot the question text). Only the newest version has `is_latest`. After the effective due date (extension or assignment due date): locked unless `allow_late` (then `is_late`). Group mode: owner is the group, any member submits, all members see it with the submitter's name; no group → can't submit; `auto_group` is blocked once any group has submitted. Files go first to private bucket `submission-files` at `<student uid>/<assignment id>/<uuid.ext>` (XHR with progress; images compressed; sha256 + PDF/DOCX text extracted in the browser, extraction failures ignored); 10MB limit, 50MB for video, checked again in the DB from storage metadata. Files in a submission can't be deleted; a new version may reuse files of earlier versions of the same owner. Reading: `assignment_submissions(p_assignment)` RPC; files only via short-lived signed URLs.
- Class radar (migration 009): `class_radar(p_class)` is the ONLY place for the colour rules (ordered CASE, first match wins; a marked slot for the milestone-10 similarity rule). One row per owner (student, or group in group mode) × current assignment (published, due/extension within the last 7 days or later). Red: not submitted & due ≤48h/passed; submitted with a blank understanding answer; not submitted & not opened for 3 days (opens via `mark_assignment_opened`, clock starts at publish/join). Yellow: late; a task without a file. Green: complete & on time. `none` = not submitted with time left (shown only as a count). Teacher actions: `remind_owner`, `ask_owner`, `extend_deadline` (per student, or per group in group mode; must be later than the original due date) → `notifications` (recipient-only RLS) + `deadline_extensions`. Realtime publishes `submissions` and `notifications` (clients subscribe without filters; RLS decides); radar also polls every 30s. Students: bell in the header; teacher questions + extended due date on the assignment page.
- Grading + feedback (migration 011): route `/t/assignments/:id/grade?s=<submission>` (opened from "ابدأ التصحيح" on the radar sidebar, the assignment page, or a submission row). Only the LATEST version is gradable (`AWJ_NOT_LATEST`). Verdicts ✅ met / ⚠️ partial / ❌ not_met (+ note) per criterion via `set_mark`; in group mode the base verdict applies to all members and `p_student` overrides one member. BTEC grade (same rule in `btec_grade()` and `src/lib/grading.ts`): U unless every P met, then P unless every M met, then M unless every D met, else D. Unmarked criteria count as not achieved for the grade but only ⚠️/❌ make the status "مطلوب تعديل"; before sending, unmarked criteria trigger a "لم تحكم على N معايير" warning (ارجع / أرسل هكذا). The feedback paragraph is composed in the browser from templates (verb × verdict + notes + bank comments, `composeFeedback`), editable, then `send_feedback` stores one `feedback` row per recipient (snapshot of verdicts) and sends a 'feedback' notification; resending replaces it. Comment bank per teacher (`my_comment_bank` seeds 8 defaults; comments typed in `set_review_comments` are saved to it). `add_note_to_many` = "نفس الملاحظة لعدة طلاب". Students read results only via `my_results` (nothing before sending); shown as "نتيجتي" on the student assignment page. Radar `waiting_grade` = latest submission with no sent feedback. All grading tables have no API grants (RPC only).
- Scan & submit (migration 012): `assignments.qr_token` / `tasks.qr_token` (random, unique; the QR holds only `/q/<token>`). Teacher prints A4 sheets at `/t/assignments/:id/qr?mode=assignment|task` ("🖨️ QR للمشغل" on the assignment page). `/q/:token` (any signed-in user; signed-out → `/login?next=`): `qr_open` (students of the class only; `blocked` = deadline / no_group) → camera/gallery photos uploaded at once → `submit_by_qr(token, task, files)` = a new version through `submit_assignment` where the chosen task gets the new photos and other tasks keep the previous version's files + answers; names files `<student> - Task X - <Amman time>`; `submissions.source = 'qr'` → 📱 in the radar's recent list and the submissions table. Demo tokens are fixed (`demo-food`, `demo-food-a/b`, `demo-event`, `demo-event-a/b`) so printed codes survive the reset.
- Vault rule (user-approved condition): the service key in Vault is read ONLY inside `reset_demo()` (not executable by anon/authenticated); no other function may reference `vault.*`. Checked by `tests/qr.security.mjs`.
- Real schools (مؤتة، الجعفرية، المزار) are created by `pnpm --filter @workspace/scripts run seed-schools` (idempotent). Their coordinators are created by the owner in the Supabase dashboard (email `<username>@users.awj.app`, Auto Confirm ON) and linked with `supabase/admin/link_coordinators.sql`. Never create or store their passwords.
- `schools.is_demo`: only the judges' demo school is true. Any demo reset must delete ONLY `is_demo = true` schools; real schools must never be touched.
- Demo school (migration 010): "مدرسة أوج التجريبية", teacher `rana.demo` ("أ. رنا"), student `yazan.demo` (يزن) + `demo.s02`…`demo.s24`, all with the public password in `src/lib/demo.ts`. `pnpm --filter @workspace/scripts run reset-demo` creates the auth users (`demo_accounts`), uploads generated PNG/PDF files to `submission-files/demo/` (`demo_files`) and calls `reset_demo()`. `reset_demo()` (service/postgres only, also pg_cron daily 00:00 UTC) deletes only `is_demo` schools, rebuilds class/6 groups/2 assignments/varied submissions/notifications/extension, aborts if the real-schools fingerprint changes, and stores a radar snapshot that `demo_showcase()` (anon) serves to the landing page. Demo accounts cannot change password/email (trigger on auth.users) or name; nobody can join the demo school. Since 011, `reset_demo()` is a wrapper: storage cleanup (inlined into `reset_demo()` since 012; deletes files demo accounts uploaded — `submission-files/<demo uid>/…`, `assignment-files/<demo teacher>/…` — through the Storage API with pg_net, using Vault secrets `awj_supabase_url`/`awj_service_role_key` that the reset-demo script upserts; keeps `submission-files/demo/`) → `reset_demo_base()` (the 010 rebuild) → seeded comment bank + 8 sent feedbacks (D, D, M, M, P, P graded; P and يزن U needing revision). Add future seeded data (similarity etc.) inside the wrapper — the identical file is key `a-copy` (students 6 and 7).
- Radar big numbers count each owner (student or group) once with their worst colour; lists stay one row per owner × assignment. `class_radar`/`class_recent_submissions` are access-checked wrappers around internal `radar_for`/`recent_for`.
- `/profile` ("ملفي", opened from the header name): edit name, change password (current password verified by re-sign-in first), coordinator renames school (`update_school_name`).
- Security tests ("rls-test"): `pnpm --filter @workspace/scripts run rls-test` runs `scripts/tests/*.security.mjs` against live Supabase (creates and deletes throwaway users/schools; shared helpers in `scripts/tests/lib.mjs`). Every DB change must add checks for its new tables/RPCs here.

## User preferences

- All reports/messages to the user in Arabic, short: what was done, manual test steps (what to click, what they should see), decisions needing approval.
- NO browser tests and NO screenshots — the user tests manually.
- After any database change: run ONLY the rls-test files for the tables/RPCs changed in that milestone (e.g. `cd scripts && node tests/radar.security.mjs`); the full suite runs once, in milestone 13. Add checks for new tables/RPCs.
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
- SQL boolean helpers built on `my_role()` must `coalesce(..., false)`: NULL makes `if not helper()` pass silently in PL/pgSQL (RLS treats NULL as false, RPC guards do not).
- Supabase Auth rate-limits sign-ups per IP; the full rls-test creates many users, so `lib.mjs` waits and retries on 429 (a full run can take several minutes).
- Supabase Auth rejects reserved email domains (example.com, *.local); the username login domain must look like a real domain.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
