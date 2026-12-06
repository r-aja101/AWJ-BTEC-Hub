---
name: Demo school design
description: How the judges' demo school is built/reset and the rules future milestones must follow when seeding demo data.
---
- Demo users are fixed rows in `demo_accounts` (never matched by email pattern); reset never deletes auth users, only `is_demo` schools.
- `reset_demo()` aborts on any change to the real-schools fingerprint. **Why:** user's hard rule — real schools (مؤتة/الجعفرية/المزار) must never be touched.
- The DB trigger blocks password changes for demo users, so the reset script must recreate (delete + create) a demo user instead of resetting its password.
- **How to apply:** new milestones (grading, feedback, similarity) add their seed rows inside `reset_demo()` and extend `scripts/tests/demo.security.mjs`.
- Deleting rows from `storage.objects` in SQL leaves the real files behind, so demo upload cleanup calls the Storage API through pg_net with the service key kept in Vault (the reset script upserts it). **Why:** the user asked that reset remove every file uploaded in the demo. **How to apply:** never delete storage objects with plain SQL. If the cleanup returns -1, the Vault secrets are missing; run the reset script once.
- Seeded demo grades must cover U/P/M/D and include at least one "مطلوب تعديل" for يزن, because judges view results as يزن.
- Vault service key may be read ONLY inside `reset_demo()`; no other function (especially anon/authenticated-executable) may reference `vault.*`. **Why:** user approved Vault on that condition. **How to apply:** put any new Vault use inside `reset_demo()` itself; `tests/qr.security.mjs` scans `pg_proc` and fails otherwise.
- Demo QR tokens are fixed strings set in `reset_demo()`. **Why:** printed QR sheets shown to judges must keep working after the daily reset.
- Demo QR tokens are fixed (demo-food*, demo-event*, demo-today) so printed/projected codes survive the daily reset; يزن is deliberately left without a demo-today submission so judges can submit live.
- Generated demo files must not look similar by accident: the reset script checks `similarPairs()` and throws unless only the intended pairs match (identical 6↔7, reworded text 10↔13 ~75%, resized dish 5↔8). **Why:** repeating seed patterns produced many false pairs (dish images and report texts) that would flood the radar red. **How to apply:** when changing demo files, keep each dish/report varied (lighting, grain, random line picks) and rerun the reset script.
- Submission-protection triggers may bypass deletion checks only inside the demo school's `is_demo` cascade during `reset_demo()`. **Why:** normal delete RPCs must never remove work with submissions, while the daily demo rebuild must still clean old seeded data. **How to apply:** keep the bypass transaction-local and initiated by deleting an `is_demo` school; never grant user-callable functions a general bypass.
