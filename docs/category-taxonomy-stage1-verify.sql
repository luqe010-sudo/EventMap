-- READ ONLY. Changes nothing. 2026-12-04.
-- Verification of stage 1 (docs/category-taxonomy-proposal.sql) after it ran in the Supabase SQL
-- Editor: the editor committed each statement on its own, so the temp table of the built-in
-- post-check was gone ("relation taxonomy_before does not exist") although every step was applied.
-- One statement, one JSON result: copy the cell. Every "ok" should be true.
-- Inventory before stage 1 (all statuses): kabaret 50, mecze 36, dozynki 2, stand-up 54, sport 109,
-- festyny 0, rodzinne 318, charytatywne 29. The Event Engine may have added events since.
with counts as (
  select c.slug, count(e.id) as events
  from public.categories c
  left join public.events e on e.category_id = c.id
  group by c.slug
),
tagged as (
  select t.slug as tag, c.slug as category, count(*) as events
  from public.event_tags et
  join public.tags t on t.id = et.tag_id
  join public.events e on e.id = et.event_id
  join public.categories c on c.id = e.category_id
  group by t.slug, c.slug
)
select jsonb_pretty(jsonb_build_object(
  'events_without_category', jsonb_build_object(
    'value', (select count(*) from public.events where category_id is null),
    'ok', (select count(*) from public.events where category_id is null) = 0),
  'merged_categories_gone', jsonb_build_object(
    'ok', not exists (select 1 from public.categories where slug in ('kabaret', 'mecze', 'dozynki'))),
  'new_categories', jsonb_build_object(
    'value', (select count(*) from public.categories
              where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'turystyka', 'kulinaria', 'gry')),
    'ok', (select count(*) from public.categories
           where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'turystyka', 'kulinaria', 'gry')) = 7),
  'categories_total', jsonb_build_object(
    'value', (select count(*) from public.categories),
    'ok', (select count(*) from public.categories) = 19),
  'tags_total', jsonb_build_object(
    'value', (select count(*) from public.tags),
    'ok', (select count(*) from public.tags) = 24),
  'read_policies', jsonb_build_object(
    'value', (select jsonb_agg(tablename || ': ' || policyname) from pg_policies
              where schemaname = 'public' and tablename in ('tags', 'event_tags')),
    'ok', (select count(*) from pg_policies where schemaname = 'public'
           and policyname in ('tags public read', 'event_tags public read')) = 2),
  -- Merged events carry their old category as a tag, all inside the merge target.
  'merge_kabaret_in_stand_up', jsonb_build_object(
    'value', (select jsonb_object_agg(category, events) from tagged where tag = 'kabaret'),
    'ok', not exists (select 1 from tagged where tag = 'kabaret' and category <> 'stand-up')
          and coalesce((select events from tagged where tag = 'kabaret' and category = 'stand-up'), 0) = 50),
  'merge_mecze_in_sport', jsonb_build_object(
    'value', (select jsonb_object_agg(category, events) from tagged where tag = 'mecze'),
    'ok', not exists (select 1 from tagged where tag = 'mecze' and category <> 'sport')
          and coalesce((select events from tagged where tag = 'mecze' and category = 'sport'), 0) = 36),
  'merge_dozynki_in_festyny', jsonb_build_object(
    'value', (select jsonb_object_agg(category, events) from tagged where tag = 'dozynki'),
    'ok', not exists (select 1 from tagged where tag = 'dozynki' and category <> 'festyny')
          and coalesce((select events from tagged where tag = 'dozynki' and category = 'festyny'), 0) = 2),
  -- Events added to rodzinne/charytatywne after the migration (old engine code) have no tag yet.
  'rodzinne_without_dla_dzieci', (
    select count(*) from public.events e join public.categories c on c.id = e.category_id
    where c.slug = 'rodzinne' and not exists (
      select 1 from public.event_tags et join public.tags t on t.id = et.tag_id
      where et.event_id = e.id and t.slug = 'dla-dzieci')),
  'charytatywne_without_tag', (
    select count(*) from public.events e join public.categories c on c.id = e.category_id
    where c.slug = 'charytatywne' and not exists (
      select 1 from public.event_tags et join public.tags t on t.id = et.tag_id
      where et.event_id = e.id and t.slug = 'charytatywne')),
  'events_per_category', (select jsonb_object_agg(slug, events order by events desc) from counts)
)) as stage1_verification;
