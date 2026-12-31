begin;

-- Supabase Realtime keeps its internal tables (tenants, extensions, feature_flags,
-- schema_migrations) in the public schema on this deployment. PostgREST exposes the
-- public schema to the anon role, so these tables were readable and writable without
-- logging in. Realtime connects as their owner (supabase_admin), so revoking API roles
-- and enabling RLS does not affect the Realtime service.
do $$
declare t text;
begin
  foreach t in array array['tenants','extensions','feature_flags','schema_migrations'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on table public.%I from public, anon, authenticated', t);
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;
end $$;

-- Stop future tables in public from being auto-granted to API roles.
alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;

-- Defense in depth: application tables are only accessed through security definer RPCs.
revoke all on table public.users, public.app_sessions, public.events, public.event_passcodes,
  public.event_registrations, public.academic_faculties, public.academic_majors
  from anon, authenticated;

notify pgrst, 'reload schema';
commit;
