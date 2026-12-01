-- Rollback for docs/event-series-proposal.sql. DRAFT / REVIEW ONLY. NOT EXECUTED. 2026-12-01.
-- Do NOT run automatically. Deploy code that no longer selects event_series / series_id
-- first, otherwise public queries that embed the series will fail.
-- Data loss: every series row and every events.series_id link is dropped. Occurrences
-- (public.events rows) stay. An occurrence whose description was moved to its series
-- (phase 2 backfill) has an empty description afterwards: export the series first, e.g.
--   copy (select * from public.event_series) to stdout with csv header;
-- or restore descriptions with the UPDATE at the end of this file before dropping.
-- ONE transaction, ONE connection, stop on the first error.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public;

-- Copy the series content back into occurrences that rely on it, so nothing public goes blank.
update public.events e
set description = coalesce(e.description, s.description),
    short_description = coalesce(e.short_description, s.short_description),
    main_image_url = coalesce(e.main_image_url, s.main_image_url)
from public.event_series s
where e.series_id = s.id
  and (e.description is null or e.short_description is null or e.main_image_url is null);

do $patch$
declare
  definition text := pg_get_functiondef('public.guard_organizer_event_write()'::regprocedure);
  new_columns constant text := $f$'review_note','series_id','short_description'$f$;
  old_columns constant text := $f$'review_note','short_description'$f$;
  new_insert constant text := $f$OR NEW.featured_until IS NOT NULL OR NEW.series_id IS NOT NULL$f$;
  old_insert constant text := $f$OR NEW.featured_until IS NOT NULL$f$;
begin
  if (length(definition) - length(replace(definition, new_columns, ''))) / length(new_columns) <> 1
     or (length(definition) - length(replace(definition, new_insert, ''))) / length(new_insert) <> 1 then
    raise exception 'guard_organizer_event_write is not in the patched state; stop and review';
  end if;
  execute replace(replace(definition, new_columns, old_columns), new_insert, old_insert);
end
$patch$;

drop trigger events_check_series_owner on public.events;
drop index public.events_series_id_start_at_idx;
alter table public.events drop column series_id;

drop table public.event_series;

drop function public.check_event_series_owner();
drop function public.check_event_series_owner_change();
drop function public.event_series_touch_updated_at();

do $verify$
begin
  if to_regclass('public.event_series') is not null
     or exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'events' and column_name = 'series_id')
     or pg_get_functiondef('public.guard_organizer_event_write()'::regprocedure) like '%series_id%' then
    raise exception 'event series rollback verification failed';
  end if;
end
$verify$;

notify pgrst, 'reload schema';

commit;
