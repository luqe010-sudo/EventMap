-- DRAFT / REVIEW ONLY. NOT EXECUTED. 2026-12-01.
-- Event series (phase 1 of docs/event-series-plan.md; contract: docs/event-series-proposal.md).
-- Owner approved the model on 2026-12-01: new table public.event_series and new column
-- public.events.series_id. Apply only by hand, after review, in ONE transaction on ONE
-- connection, stop on the first error. Never run automatically on build or deploy.
-- After applying: regenerate database.types.ts and run docs/event-series-tests.sql.
--
-- What it does
--   1. public.event_series: content shared by the dates of one event (description, image,
--      organiser, stable slug without a date). Occurrences stay rows of public.events, so
--      public search, map, saved_events, analytics and moderation keep working unchanged.
--   2. public.events.series_id (nullable, ON DELETE SET NULL) + index (series_id, start_at).
--   3. Integrity: an event may join only a series with the same submitted_by_organizer_id
--      (engine/admin series have NULL and accept only NULL-owner events); a series owner
--      cannot change while it has events of another owner.
--   4. RLS: anyone reads published public series; only admins (public.is_admin()) read
--      everything and write. The engine writes with service_role (bypasses RLS).
--      Organisers get no access in this phase (phase 4 adds own-series policies).
--   5. Patches guard_organizer_event_write (installed 2026-11-16, patched 2026-11-23): the
--      guard fails closed on any change of the events column list. Two fragments change:
--      the reviewed column list gains 'series_id', and an organiser insert must leave
--      series_id NULL. Organiser updates already cannot change series_id (not in the update
--      allowlist). If a fragment is not found exactly once, everything aborts.
--
-- Not changed: events RLS (an occurrence is still public by its own status/visibility;
-- the series status gates only the series content and page), existing data, other tables.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

do $preflight$
begin
  if to_regclass('public.event_series') is not null then
    raise exception 'public.event_series already exists; stop and review';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'events' and column_name = 'series_id') then
    raise exception 'public.events.series_id already exists; stop and review';
  end if;
  if to_regprocedure('public.is_admin()') is null then
    raise exception 'public.is_admin() is missing; stop and review';
  end if;
  if to_regprocedure('public.guard_organizer_event_write()') is null then
    raise exception 'public.guard_organizer_event_write() is missing; stop and review';
  end if;
  if to_regclass('public.categories') is null or to_regclass('public.organizers') is null then
    raise exception 'public.categories or public.organizers is missing; stop and review';
  end if;
end
$preflight$;

-- 1. Series ------------------------------------------------------------------------------

create table public.event_series (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  kind text not null default 'run',
  short_description text,
  description text,
  main_image_url text,
  category_id uuid references public.categories(id),
  organizer_id uuid references public.organizers(id),
  submitted_by_organizer_id uuid references public.organizers(id),
  status text not null default 'pending_review',
  visibility text not null default 'public',
  review_note text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_series_slug_key unique (slug),
  constraint event_series_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 200),
  constraint event_series_title_present check (length(btrim(title)) between 1 and 300),
  constraint event_series_kind_check check (kind in ('run', 'recurring', 'tour', 'festival')),
  constraint event_series_status_check check (status in ('draft', 'pending_review', 'published', 'rejected', 'archived')),
  constraint event_series_visibility_check check (visibility in ('public', 'private'))
);

comment on table public.event_series is
  'Seria wydarzenia: treść wspólna dla wielu terminów (opis, zdjęcie, organizator, stały slug bez daty). Terminy to wiersze public.events z series_id. Terminów nie generujemy z reguł; zapisujemy tylko podane przez źródło lub organizatora.';
comment on column public.event_series.kind is
  'run = repertuar/seria terminów w jednym miejscu; recurring = cykliczne (np. co tydzień); tour = wiele miejsc; festival = program z różnymi wydarzeniami.';
comment on column public.event_series.slug is
  'Stały slug strony serii, bez daty; zostaje między sezonami.';
comment on column public.event_series.review_note is
  'Marker silnika (EventMap engine v1; series=…) albo notatka moderacji.';

create index event_series_category_id_idx on public.event_series (category_id) where category_id is not null;
create index event_series_submitted_by_organizer_id_idx on public.event_series (submitted_by_organizer_id) where submitted_by_organizer_id is not null;

create function public.event_series_touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $touch$
begin
  new.updated_at := transaction_timestamp();
  return new;
end;
$touch$;

create trigger event_series_touch_updated_at
  before update on public.event_series
  for each row execute function public.event_series_touch_updated_at();

-- 2. Occurrence link ---------------------------------------------------------------------

alter table public.events
  add column series_id uuid references public.event_series(id) on delete set null;

comment on column public.events.series_id is
  'Seria, do której należy termin (NULL = samodzielne wydarzenie). Pusty opis, krótki opis lub zdjęcie terminu są brane z serii.';

create index events_series_id_start_at_idx on public.events (series_id, start_at) where series_id is not null;

-- 3. Integrity: same owner on both sides ---------------------------------------------------
-- SECURITY DEFINER: an organiser editing their event must not fail only because RLS hides
-- a not-yet-published series from them. Both functions only read and raise.

create function public.check_event_series_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $event_owner$
declare
  series_owner uuid;
begin
  if new.series_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.series_id is not distinct from old.series_id
     and new.submitted_by_organizer_id is not distinct from old.submitted_by_organizer_id then
    return new;
  end if;
  -- FOR SHARE serialises with a concurrent change of the series owner.
  select s.submitted_by_organizer_id into series_owner
  from public.event_series s where s.id = new.series_id for share;
  if not found then
    return new; -- the foreign key reports a missing series
  end if;
  if series_owner is distinct from new.submitted_by_organizer_id then
    raise exception 'Event and series must belong to the same organiser'
      using errcode = '23514';
  end if;
  return new;
end;
$event_owner$;

create function public.check_event_series_owner_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $series_owner$
begin
  if new.submitted_by_organizer_id is distinct from old.submitted_by_organizer_id
     and exists (select 1 from public.events e
                 where e.series_id = new.id
                   and e.submitted_by_organizer_id is distinct from new.submitted_by_organizer_id) then
    raise exception 'Series owner cannot change while it has events of another organiser'
      using errcode = '23514';
  end if;
  return new;
end;
$series_owner$;

create trigger events_check_series_owner
  before insert or update of series_id, submitted_by_organizer_id on public.events
  for each row execute function public.check_event_series_owner();

create trigger event_series_check_owner_change
  before update of submitted_by_organizer_id on public.event_series
  for each row execute function public.check_event_series_owner_change();

revoke all on function public.event_series_touch_updated_at() from public, anon, authenticated, service_role;
revoke all on function public.check_event_series_owner() from public, anon, authenticated, service_role;
revoke all on function public.check_event_series_owner_change() from public, anon, authenticated, service_role;

-- 4. Access ------------------------------------------------------------------------------
-- Supabase default privileges grant ALL on new public tables; narrow them explicitly.

revoke all on table public.event_series from public, anon, authenticated;
grant select on table public.event_series to anon, authenticated;
grant insert, update, delete on table public.event_series to authenticated;
grant select, insert, update, delete on table public.event_series to service_role;

alter table public.event_series enable row level security;

create policy "event_series public read published"
  on public.event_series as permissive for select to anon, authenticated
  using (status = 'published' and visibility = 'public');

create policy "event_series admin read all"
  on public.event_series as permissive for select to authenticated
  using ((select public.is_admin()) is true);

create policy "event_series admin insert"
  on public.event_series as permissive for insert to authenticated
  with check ((select public.is_admin()) is true);

create policy "event_series admin update"
  on public.event_series as permissive for update to authenticated
  using ((select public.is_admin()) is true)
  with check ((select public.is_admin()) is true);

create policy "event_series admin delete"
  on public.event_series as permissive for delete to authenticated
  using ((select public.is_admin()) is true);

-- 5. Organiser write guard ---------------------------------------------------------------

do $patch$
declare
  definition text := pg_get_functiondef('public.guard_organizer_event_write()'::regprocedure);
  old_columns constant text := $f$'review_note','short_description'$f$;
  new_columns constant text := $f$'review_note','series_id','short_description'$f$;
  old_insert constant text := $f$OR NEW.featured_until IS NOT NULL$f$;
  new_insert constant text := $f$OR NEW.featured_until IS NOT NULL OR NEW.series_id IS NOT NULL$f$;
begin
  if (length(definition) - length(replace(definition, old_columns, ''))) / length(old_columns) <> 1 then
    raise exception 'guard_organizer_event_write: reviewed column list not found exactly once; stop and review';
  end if;
  if (length(definition) - length(replace(definition, old_insert, ''))) / length(old_insert) <> 1 then
    raise exception 'guard_organizer_event_write: insert protection fragment not found exactly once; stop and review';
  end if;
  execute replace(replace(definition, old_columns, new_columns), old_insert, new_insert);
end
$patch$;

-- 6. Post-checks -------------------------------------------------------------------------

do $verify$
declare
  definition text := pg_get_functiondef('public.guard_organizer_event_write()'::regprocedure);
begin
  if definition not like '%''review_note'',''series_id'',''short_description''%'
     or definition not like '%NEW.featured_until IS NOT NULL OR NEW.series_id IS NOT NULL%' then
    raise exception 'guard_organizer_event_write patch verification failed';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.event_series'::regclass) then
    raise exception 'RLS is not enabled on public.event_series';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'event_series') <> 5 then
    raise exception 'Unexpected number of policies on public.event_series';
  end if;
  if has_table_privilege('anon', 'public.event_series', 'INSERT')
     or has_table_privilege('anon', 'public.event_series', 'UPDATE')
     or has_table_privilege('anon', 'public.event_series', 'DELETE')
     or has_table_privilege('authenticated', 'public.event_series', 'TRUNCATE') then
    raise exception 'Unexpected privileges on public.event_series';
  end if;
  if (select count(*) from pg_trigger
      where not tgisinternal
        and tgname in ('events_check_series_owner', 'event_series_check_owner_change', 'event_series_touch_updated_at')) <> 3 then
    raise exception 'Series triggers are missing';
  end if;
end
$verify$;

notify pgrst, 'reload schema';

commit;
