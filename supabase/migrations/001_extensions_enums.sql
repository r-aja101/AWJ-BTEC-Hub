-- 001: extensions, shared enum types, and a public health-check RPC.
-- Applied once by `pnpm --filter @workspace/scripts run migrate`.

create extension if not exists pgcrypto with schema extensions;

-- Roles and approval
create type public.user_role       as enum ('coordinator', 'teacher', 'student');
create type public.approval_status as enum ('pending', 'approved', 'rejected');

-- BTEC criteria and grading
create type public.crit_level      as enum ('P', 'M', 'D');
create type public.grade_mark      as enum ('achieved', 'not_achieved', 'partial');
create type public.overall_grade   as enum ('U', 'P', 'M', 'D');

-- Submissions and feedback
create type public.sub_mode        as enum ('individual', 'group');
create type public.sub_status      as enum ('submitted', 'needs_revision', 'graded');
create type public.feedback_status as enum ('draft', 'sent');

-- Health check used by the frontend to confirm it can reach the database.
create or replace function public.awj_ping()
returns text
language sql
stable
security invoker
set search_path = ''
as $$ select 'pong'::text $$;

revoke all on function public.awj_ping() from public;
grant execute on function public.awj_ping() to anon, authenticated;
