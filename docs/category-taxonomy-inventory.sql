-- READ ONLY. Safe to run at any time; changes nothing. 2026-12-04.
-- Category taxonomy (docs/category-taxonomy-plan.md), step 0: inventory before the migration.
-- Run as postgres in the Supabase SQL Editor and keep the output with the release notes.
-- The public API (publishable key) already showed the category list and public counts on
-- 2026-12-04; this script adds what the anonymous client cannot see: every status, the
-- constraints the migration relies on, triggers and existing tags.

-- 1. Events per category and status (all events, not only public ones).
select c.slug, c.name, c.sort_order, c.parent_id,
       count(e.id)                                                         as events_all,
       count(e.id) filter (where e.status = 'published' and e.visibility = 'public'
                             and e.is_cancelled is not true)               as events_public,
       count(e.id) filter (where e.status = 'published' and e.visibility = 'public'
                             and e.is_cancelled is not true
                             and coalesce(e.end_at, e.start_at) >= now())  as events_public_upcoming,
       count(e.id) filter (where e.status in ('draft', 'pending_review'))  as events_in_review
from public.categories c
left join public.events e on e.category_id = c.id
group by c.id
order by events_all desc;

select count(*) as events_without_category from public.events where category_id is null;

-- 2. Constraints the migration depends on.
--    Expected: unique slug on categories and tags; events.category_id FK with ON DELETE
--    NO ACTION/RESTRICT (CASCADE or SET NULL would make deleting a category destructive).
select conrelid::regclass as table_name, conname, contype,
       pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.categories'::regclass, 'public.tags'::regclass,
                   'public.event_tags'::regclass)
   or (conrelid = 'public.events'::regclass and conname = 'events_category_id_fkey')
order by 1, 2;

-- 3. Triggers that fire on the tables the migration writes.
select event_object_table as table_name, trigger_name, action_timing, event_manipulation,
       action_statement
from information_schema.triggers
where event_object_schema = 'public'
  and event_object_table in ('events', 'categories', 'tags', 'event_tags')
order by 1, 2, 4;

-- 4. Existing tags (the anonymous API returned none) and their use.
select t.slug, t.name, count(et.event_id) as events
from public.tags t
left join public.event_tags et on et.tag_id = t.id
group by t.id
order by events desc, t.slug;

-- 5. Slugs the migration creates must be free.
select 'category' as kind, slug from public.categories
where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'turystyka', 'kulinaria', 'gry')
union all
select 'tag', slug from public.tags
where slug in ('dla-dzieci', 'rodzinne', 'dla-mlodziezy', 'dla-seniorow', 'dla-par', 'z-psem',
               'plener', 'pod-dachem', 'charytatywne', 'wosp', 'dozynki', 'kabaret', 'mecze',
               'jazz', 'rock', 'metal', 'rap', 'muzyka-klasyczna', 'disco-polo', 'elektronika',
               'folk', 'koledy', 'planszowki', 'food-trucki');

-- 6. RLS on the tag tables (the public site reads event_tags -> tags anonymously).
select schemaname, tablename, policyname, roles, cmd, qual
from pg_policies
where schemaname = 'public' and tablename in ('tags', 'event_tags', 'categories')
order by tablename, policyname;
