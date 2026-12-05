---
name: Real schools and owner-created coordinators
description: Rules for the three real schools, their dashboard-created coordinators, and demo reset safety
---
The three real schools (مؤتة، الجعفرية، المزار) must never be deleted or modified by any demo/reset tooling; only schools with is_demo = true are demo data.
**Why:** User stated on 2026-12-05 that reset_demo must never delete them; they hold real users.
**How to apply:** When building reset_demo / demo seeding (milestone 12), filter strictly on is_demo = true and mark the judges' school is_demo = true.

Their coordinators are created by the user himself in the Supabase dashboard so passwords never pass through the agent. Never create, reset or ask for their passwords.
Dashboard "Add user" needs Auto Confirm ON: without it, password sign-in returns 400 even though "Confirm email" is off.
