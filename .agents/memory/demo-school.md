---
name: Demo school design
description: How the judges' demo school is built/reset and the rules future milestones must follow when seeding demo data.
---
- Demo users are fixed rows in `demo_accounts` (never matched by email pattern); reset never deletes auth users, only `is_demo` schools.
- `reset_demo()` aborts on any change to the real-schools fingerprint. **Why:** user's hard rule — real schools (مؤتة/الجعفرية/المزار) must never be touched.
- The DB trigger blocks password changes for demo users, so the reset script must recreate (delete + create) a demo user instead of resetting its password.
- **How to apply:** new milestones (grading, feedback, similarity) add their seed rows inside `reset_demo()` and extend `scripts/tests/demo.security.mjs`.
