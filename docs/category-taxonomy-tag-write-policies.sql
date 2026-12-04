-- DRAFT / REVIEW ONLY. NOT EXECUTED. 2026-12-04.
-- Category taxonomy, stage 3 item 7 (plan: docs/category-taxonomy-plan.md): RLS write policies
-- that let the admin and organizer panels save hashtags. Until this runs, the panels show the
-- tag picker, but saving tags fails (the event itself is saved; the form reports that the tags
-- were not confirmed). Apply by hand in the Supabase SQL Editor, which commits every statement
-- on its own, so the change is ONE DO statement: all of it or nothing.
--
-- State before (checked 2026-12-04):
--   * stage 1 step 6 created only "tags public read" (every tag) and "event_tags public read"
--     (tags of published public events). No write policy on either table.
--   * the publishable (anon) key gets 42501 "new row violates row-level security policy" for an
--     insert into tags and into event_tags (probe requests built to fail anyway: duplicate slug,
--     missing event; nothing stored). The authenticated role could not be probed from the repo;
--     the preflight below lists every policy and stops on anything unexpected.
--
-- What it adds (no tables, no columns, no functions; uses the existing public.is_admin()):
--   event_tags
--     1. "event_tags admin all"            admin: select, insert, update, delete on every row.
--     2. "event_tags organizer read own"   organizer: select tags of events submitted by an
--                                          organizer they belong to (organizer_users), any status,
--                                          so the editor shows the saved tags of drafts too.
--     3. "event_tags organizer insert own" organizer: insert only for their own events that are
--     4. "event_tags organizer delete own" organizer: delete  not published. The panel first
--                                          moves an edited published event back to pending_review
--                                          (same rule as "events organizer update own"), then
--                                          saves its tags, so a live event never changes tags
--                                          without review.
--   tags
--     5. "tags admin insert"               admin: add tags.
--     6. "tags admin update"               admin: rename tags. No delete policy: removing a tag
--                                          would cascade through event_tags.
--
-- Not enforced by the database: the organizer's limit of 5 tags per event. A policy cannot count
-- rows of its own table reliably (recursion, and rows of the same statement are not visible), so
-- the limit lives in lib/organizer-events.ts (server). An organizer calling the API directly can
-- only add tags to their own unpublished events, which an admin reviews before publishing.
--
-- Rollback (at the end of this file, commented out, also one statement) drops the six policies.
-- The stage 1 read policies stay.

do $tag_write_policies$
declare
  unexpected text;
  missing text;
begin
  perform set_config('lock_timeout', '5s', true);

  -- Preflight -----------------------------------------------------------------------------------
  if to_regprocedure('public.is_admin()') is null then
    raise exception 'public.is_admin() is missing; stop and review';
  end if;
  if to_regclass('public.organizer_users') is null or to_regclass('public.events') is null then
    raise exception 'events or organizer_users missing; stop and review';
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = 'public' and c.relname in ('tags', 'event_tags')
               and not c.relrowsecurity) then
    raise exception 'RLS is not enabled on tags or event_tags; stop and review';
  end if;

  select string_agg(tablename || ': ' || policyname || ' (' || cmd || ')', ', ') into unexpected
  from pg_policies
  where schemaname = 'public' and tablename in ('tags', 'event_tags')
    and policyname not in ('tags public read', 'event_tags public read');
  if unexpected is not null then
    raise exception 'tags/event_tags already have other policies: %; stop and review', unexpected;
  end if;
  if (select count(*) from pg_policies where schemaname = 'public'
      and policyname in ('tags public read', 'event_tags public read')) <> 2 then
    raise exception 'stage 1 read policies missing; run stage 1 step 6 first';
  end if;

  if not (has_table_privilege('authenticated', 'public.event_tags', 'SELECT')
          and has_table_privilege('authenticated', 'public.event_tags', 'INSERT')
          and has_table_privilege('authenticated', 'public.event_tags', 'DELETE')
          and has_table_privilege('authenticated', 'public.tags', 'INSERT')
          and has_table_privilege('authenticated', 'public.tags', 'UPDATE')) then
    raise exception 'authenticated lacks table privileges on tags/event_tags; stop and review grants';
  end if;

  -- Policies ------------------------------------------------------------------------------------
  create policy "event_tags admin all" on public.event_tags
    for all to authenticated
    using ((select public.is_admin()) is true)
    with check ((select public.is_admin()) is true);

  create policy "event_tags organizer read own" on public.event_tags
    for select to authenticated
    using (exists (
      select 1
      from public.events e
      join public.organizer_users ou on ou.organizer_id = e.submitted_by_organizer_id
      where e.id = event_tags.event_id
        and ou.user_id = (select auth.uid())));

  create policy "event_tags organizer insert own" on public.event_tags
    for insert to authenticated
    with check (exists (
      select 1
      from public.events e
      join public.organizer_users ou on ou.organizer_id = e.submitted_by_organizer_id
      where e.id = event_tags.event_id
        and ou.user_id = (select auth.uid())
        and e.status is distinct from 'published'));

  create policy "event_tags organizer delete own" on public.event_tags
    for delete to authenticated
    using (exists (
      select 1
      from public.events e
      join public.organizer_users ou on ou.organizer_id = e.submitted_by_organizer_id
      where e.id = event_tags.event_id
        and ou.user_id = (select auth.uid())
        and e.status is distinct from 'published'));

  create policy "tags admin insert" on public.tags
    for insert to authenticated
    with check ((select public.is_admin()) is true);

  create policy "tags admin update" on public.tags
    for update to authenticated
    using ((select public.is_admin()) is true)
    with check ((select public.is_admin()) is true);

  -- Post-check ----------------------------------------------------------------------------------
  select string_agg(expected.name, ', ') into missing
  from (values
    ('event_tags', 'event_tags admin all', 'ALL'),
    ('event_tags', 'event_tags organizer read own', 'SELECT'),
    ('event_tags', 'event_tags organizer insert own', 'INSERT'),
    ('event_tags', 'event_tags organizer delete own', 'DELETE'),
    ('tags', 'tags admin insert', 'INSERT'),
    ('tags', 'tags admin update', 'UPDATE'),
    ('tags', 'tags public read', 'SELECT'),
    ('event_tags', 'event_tags public read', 'SELECT')
  ) as expected(tablename, name, cmd)
  where not exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = expected.tablename
                      and p.policyname = expected.name and p.cmd = expected.cmd);
  if missing is not null then
    raise exception 'policies missing after create: %', missing;
  end if;
  if (select count(*) from pg_policies where schemaname = 'public'
      and tablename in ('tags', 'event_tags')) <> 8 then
    raise exception 'unexpected number of policies on tags/event_tags';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tags'
             and cmd = 'DELETE') then
    raise exception 'tags must not get a delete policy';
  end if;
end
$tag_write_policies$;

-- Shown only when the block above succeeded.
select 'tag write policies: PASS' as result,
       (select jsonb_agg(tablename || ': ' || policyname || ' (' || cmd || ')' order by tablename, policyname)
        from pg_policies where schemaname = 'public' and tablename in ('tags', 'event_tags')) as policies;

-- Manual check after running (in the app, not SQL):
--   1. organizer: edit an own pending event, pick 2 tags, save; reopen: both are checked.
--   2. organizer: pick 6 tags (devtools) → the form refuses before saving anything.
--   3. admin: add tags to any event; add a tag in /admin/tags, rename it.
--   4. public page of a published event shows the hashtags (cache refreshes within minutes).

-- Rollback (by hand, one statement):
-- do $tag_write_policies_rollback$
-- begin
--   drop policy if exists "event_tags admin all" on public.event_tags;
--   drop policy if exists "event_tags organizer read own" on public.event_tags;
--   drop policy if exists "event_tags organizer insert own" on public.event_tags;
--   drop policy if exists "event_tags organizer delete own" on public.event_tags;
--   drop policy if exists "tags admin insert" on public.tags;
--   drop policy if exists "tags admin update" on public.tags;
--   if (select count(*) from pg_policies where schemaname = 'public'
--       and tablename in ('tags', 'event_tags')) <> 2 then
--     raise exception 'rollback left unexpected policies on tags/event_tags';
--   end if;
-- end
-- $tag_write_policies_rollback$;
