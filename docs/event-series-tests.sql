-- Transactional tests for docs/event-series-proposal.sql. DRAFT / REVIEW ONLY. 2026-12-01.
-- Run AFTER the migration, as the postgres role, in ONE transaction. Everything below,
-- including synthetic users, organisers, events and series, is undone by the final ROLLBACK.
-- Any failed assertion raises and aborts; "event series tests: PASS" is printed only when
-- every assertion succeeded. Fixture ids use the 00000000-0000-4000-8000-0000005e71xx range.

begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local search_path = pg_catalog, public;

do $env$
begin
  if current_user <> 'postgres' then
    raise exception 'Run as postgres';
  end if;
  if to_regclass('public.event_series') is null then
    raise exception 'Apply docs/event-series-proposal.sql first';
  end if;
end
$env$;

-- Fixtures (postgres) ----------------------------------------------------------------------

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000005e71a1', 'series-admin@example.test'),
  ('00000000-0000-4000-8000-0000005e71a2', 'series-organizer@example.test'),
  ('00000000-0000-4000-8000-0000005e71a3', 'series-user@example.test');

insert into public.profiles (id, role) values
  ('00000000-0000-4000-8000-0000005e71a1', 'admin'),
  ('00000000-0000-4000-8000-0000005e71a2', 'organizer'),
  ('00000000-0000-4000-8000-0000005e71a3', 'user')
on conflict (id) do update set role = excluded.role;

insert into public.organizers (id, name, slug) values
  ('00000000-0000-4000-8000-0000005e71b1', 'Seria test A', 'seria-test-a'),
  ('00000000-0000-4000-8000-0000005e71b2', 'Seria test B', 'seria-test-b');

insert into public.organizer_users (user_id, organizer_id, role) values
  ('00000000-0000-4000-8000-0000005e71a2', '00000000-0000-4000-8000-0000005e71b1', 'owner');

insert into public.categories (id, name, slug) values
  ('00000000-0000-4000-8000-0000005e71c1', 'Seria test', 'seria-test-kategoria');

insert into public.event_series (id, slug, title, status, submitted_by_organizer_id) values
  ('00000000-0000-4000-8000-0000005e71d1', 'seria-test-silnik', 'Seria silnika', 'published', null),
  ('00000000-0000-4000-8000-0000005e71d2', 'seria-test-moderacja', 'Seria w moderacji', 'pending_review', null),
  ('00000000-0000-4000-8000-0000005e71d3', 'seria-test-organizator', 'Seria organizatora', 'published', '00000000-0000-4000-8000-0000005e71b1'),
  ('00000000-0000-4000-8000-0000005e71d4', 'seria-test-prywatna', 'Seria prywatna', 'published', null);
update public.event_series set visibility = 'private' where id = '00000000-0000-4000-8000-0000005e71d4';

insert into public.events (id, title, slug, start_at, status, visibility, category_id, timezone,
                           submitted_by_organizer_id, created_by, series_id) values
  ('00000000-0000-4000-8000-0000005e71e1', 'Termin silnika', 'seria-test-termin-silnika', now() + interval '3 days',
   'published', 'public', '00000000-0000-4000-8000-0000005e71c1', 'Europe/Warsaw', null, null, null),
  ('00000000-0000-4000-8000-0000005e71e2', 'Termin organizatora', 'seria-test-termin-organizatora', now() + interval '4 days',
   'pending_review', 'public', '00000000-0000-4000-8000-0000005e71c1', 'Europe/Warsaw',
   '00000000-0000-4000-8000-0000005e71b1', '00000000-0000-4000-8000-0000005e71a2', '00000000-0000-4000-8000-0000005e71d3');

-- Schema contract --------------------------------------------------------------------------

do $schema$
begin
  if (select is_nullable from information_schema.columns
      where table_schema = 'public' and table_name = 'events' and column_name = 'series_id') <> 'YES' then
    raise exception 'FAIL: events.series_id must be nullable';
  end if;
  begin
    insert into public.event_series (slug, title) values ('Zla Wielkosc', 'x');
    raise exception 'FAIL: slug format accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.event_series (slug, title, kind) values ('seria-test-zly-typ', 'x', 'weekly');
    raise exception 'FAIL: unknown kind accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.event_series (slug, title) values ('seria-test-silnik', 'duplikat');
    raise exception 'FAIL: duplicate slug accepted';
  exception when unique_violation then null;
  end;
end
$schema$;

-- updated_at is touched on update (fixture value moved into the past first).
update public.event_series set updated_at = now() - interval '1 day' where id = '00000000-0000-4000-8000-0000005e71d1';
update public.event_series set title = 'Seria silnika (zmiana)' where id = '00000000-0000-4000-8000-0000005e71d1';
do $touch$
begin
  if (select updated_at from public.event_series where id = '00000000-0000-4000-8000-0000005e71d1') <> transaction_timestamp() then
    raise exception 'FAIL: updated_at not touched';
  end if;
end
$touch$;

-- Anonymous reader -------------------------------------------------------------------------

select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true),
       set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

do $anon$
declare
  visible text[];
begin
  select array_agg(slug order by slug) into visible from public.event_series where slug like 'seria-test-%';
  if visible is distinct from array['seria-test-organizator', 'seria-test-silnik'] then
    raise exception 'FAIL: anon sees %', visible;
  end if;
  begin
    insert into public.event_series (slug, title) values ('seria-test-anon', 'x');
    raise exception 'FAIL: anon inserted a series';
  exception when insufficient_privilege then null;
  end;
end
$anon$;

reset role;

-- Authenticated non-admin user -------------------------------------------------------------

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000005e71a3', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000005e71a3","role":"authenticated"}', true);
set local role authenticated;

do $user$
declare
  touched integer;
begin
  if exists (select 1 from public.event_series where slug in ('seria-test-moderacja', 'seria-test-prywatna')) then
    raise exception 'FAIL: user sees unpublished or private series';
  end if;
  begin
    insert into public.event_series (slug, title) values ('seria-test-uzytkownik', 'x');
    raise exception 'FAIL: user inserted a series';
  exception when insufficient_privilege then null;
  end;
  update public.event_series set title = 'przejęta' where id = '00000000-0000-4000-8000-0000005e71d1';
  get diagnostics touched = row_count;
  if touched <> 0 then raise exception 'FAIL: user updated a series'; end if;
  delete from public.event_series where id = '00000000-0000-4000-8000-0000005e71d1';
  get diagnostics touched = row_count;
  if touched <> 0 then raise exception 'FAIL: user deleted a series'; end if;
end
$user$;

reset role;

-- Admin ------------------------------------------------------------------------------------

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000005e71a1', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000005e71a1","role":"authenticated"}', true);
set local role authenticated;

do $admin$
declare
  touched integer;
begin
  if (select count(*) from public.event_series where slug like 'seria-test-%') <> 4 then
    raise exception 'FAIL: admin does not see every series';
  end if;
  insert into public.event_series (id, slug, title) values ('00000000-0000-4000-8000-0000005e71d5', 'seria-test-admin', 'Seria admina');
  update public.event_series set status = 'published' where id = '00000000-0000-4000-8000-0000005e71d5';
  get diagnostics touched = row_count;
  if touched <> 1 then raise exception 'FAIL: admin could not update a series'; end if;
  delete from public.event_series where id = '00000000-0000-4000-8000-0000005e71d5';
  get diagnostics touched = row_count;
  if touched <> 1 then raise exception 'FAIL: admin could not delete a series'; end if;
end
$admin$;

reset role;

-- Organiser (guard_organizer_event_write patch) ---------------------------------------------

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000005e71a2', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000005e71a2","role":"authenticated"}', true);
set local role authenticated;

do $organizer$
declare
  touched integer;
begin
  -- The guard still accepts an ordinary organiser insert after the column was added.
  insert into public.events (title, slug, start_at, status, visibility, category_id, timezone,
                             submitted_by_organizer_id, created_by, is_cancelled, is_featured, is_verified)
  values ('Nowe wydarzenie', 'seria-test-nowe-organizatora', now() + interval '5 days', 'pending_review', 'public',
          '00000000-0000-4000-8000-0000005e71c1', 'Europe/Warsaw', '00000000-0000-4000-8000-0000005e71b1',
          '00000000-0000-4000-8000-0000005e71a2', false, false, false);
  -- ...but not one that joins a series, even the organiser's own.
  begin
    insert into public.events (title, slug, start_at, status, visibility, category_id, timezone,
                               submitted_by_organizer_id, created_by, is_cancelled, is_featured, is_verified, series_id)
    values ('Termin w serii', 'seria-test-termin-w-serii', now() + interval '6 days', 'pending_review', 'public',
            '00000000-0000-4000-8000-0000005e71c1', 'Europe/Warsaw', '00000000-0000-4000-8000-0000005e71b1',
            '00000000-0000-4000-8000-0000005e71a2', false, false, false, '00000000-0000-4000-8000-0000005e71d3');
    raise exception 'FAIL: organiser inserted an event into a series';
  exception when insufficient_privilege then null;
  end;
  -- Editing content of an own event that an admin put in a series stays allowed.
  update public.events set title = 'Termin organizatora (zmiana)' where id = '00000000-0000-4000-8000-0000005e71e2';
  get diagnostics touched = row_count;
  if touched <> 1 then raise exception 'FAIL: organiser could not edit an own event in a series'; end if;
  -- Leaving or switching the series is not.
  begin
    update public.events set series_id = null where id = '00000000-0000-4000-8000-0000005e71e2';
    raise exception 'FAIL: organiser removed an event from its series';
  exception when insufficient_privilege then null;
  end;
end
$organizer$;

reset role;

-- Owner integrity (applies to every role, service_role and postgres included) ---------------

do $integrity$
begin
  -- An engine event (no organiser) cannot join an organiser's series.
  begin
    update public.events set series_id = '00000000-0000-4000-8000-0000005e71d3' where id = '00000000-0000-4000-8000-0000005e71e1';
    raise exception 'FAIL: engine event joined an organiser series';
  exception when check_violation then null;
  end;
  -- An organiser's event cannot join an engine series.
  begin
    update public.events set series_id = '00000000-0000-4000-8000-0000005e71d1' where id = '00000000-0000-4000-8000-0000005e71e2';
    raise exception 'FAIL: organiser event joined an engine series';
  exception when check_violation then null;
  end;
  -- Same owner on both sides is accepted.
  update public.events set series_id = '00000000-0000-4000-8000-0000005e71d1' where id = '00000000-0000-4000-8000-0000005e71e1';
  -- A series owner cannot change under attached events of another owner.
  begin
    update public.event_series set submitted_by_organizer_id = '00000000-0000-4000-8000-0000005e71b2'
    where id = '00000000-0000-4000-8000-0000005e71d1';
    raise exception 'FAIL: series owner changed under attached events';
  exception when check_violation then null;
  end;
  begin
    update public.event_series set submitted_by_organizer_id = '00000000-0000-4000-8000-0000005e71b2'
    where id = '00000000-0000-4000-8000-0000005e71d3';
    raise exception 'FAIL: organiser series owner changed under attached events';
  exception when check_violation then null;
  end;
  -- Deleting a series keeps its occurrences.
  delete from public.event_series where id = '00000000-0000-4000-8000-0000005e71d1';
  if not exists (select 1 from public.events
                 where id = '00000000-0000-4000-8000-0000005e71e1' and series_id is null) then
    raise exception 'FAIL: deleting a series must keep its events and only detach them';
  end if;
end
$integrity$;

do $done$ begin raise notice 'event series tests: PASS'; end $done$;

rollback;
