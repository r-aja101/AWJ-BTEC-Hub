---
name: AWJ uses the user's Supabase
description: Why AWJ data lives in Supabase and how its secrets/migrations are wired
---
All AWJ data, auth, storage and realtime live in the user's own Supabase project; the Replit DB and shared api-server are intentionally unused for app data.
**Why:** The user's hackathon spec mandates Supabase and forbids the Replit database.
**How to apply:** Schema changes go in new numbered files under supabase/migrations (never edit applied ones; the runner checks checksums). Secrets: SUPABASE_URL + SUPABASE_ANON_KEY (public, injected to frontend via vite define), SUPABASE_SERVICE_ROLE_KEY + SUPABASE_DB_URL (scripts only). SUPABASE_DB_URL must be the Session pooler string because the direct host is IPv6-only.
