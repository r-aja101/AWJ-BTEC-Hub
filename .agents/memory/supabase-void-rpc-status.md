---
name: Supabase void RPC status
description: HTTP success codes returned by PostgREST for void functions and how to assert them in tests.
---

Tests that call a Supabase/PostgREST RPC returning `void` should treat any HTTP 2xx response as success; the endpoint may return `204 No Content` instead of `200`.

**Why:** Requiring exactly `200` made valid post-submit processing look like a failed RPC even though the database completed it.

**How to apply:** In the AWJ RPC test helpers, accept the full 200–299 range and reserve failures for non-2xx responses.
