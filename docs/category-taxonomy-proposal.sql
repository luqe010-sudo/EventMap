-- EXECUTED 2026-12-04 by the owner in the Supabase SQL Editor. Kept as the record; do not run again.
-- The editor committed every statement on its own, so the temp table below vanished at once and
-- the final post-check failed with "relation taxonomy_before does not exist" AFTER steps 1-6 had
-- been committed. Verified instead with docs/category-taxonomy-stage1-verify.sql and the public API.
-- Later scripts (rollback, stage 4) are single DO blocks for that reason.
-- Original header: DRAFT / REVIEW ONLY. 2026-12-04.
-- Category taxonomy, stage 1 (plan: docs/category-taxonomy-plan.md).
-- Owner approved the model on 2026-12-04: a category says what kind of event it is (one per
-- event); audience, cause, season and genre become tags shown as hashtags.
-- Apply only by hand, after review and after docs/category-taxonomy-inventory.sql, in ONE
-- transaction on ONE connection, stop on the first error. Never run on build or deploy.
-- Deploy the stage 0 code first (it accepts both the old and the new slugs).
--
-- What it does
--   1. Adds 7 categories: teatr, wystawy, kino, warsztaty, turystyka, kulinaria, gry.
--      They stay empty until the stage 2 reclassification script fills them.
--   2. Renames 4 kept categories (slugs unchanged, so their URLs stay):
--      imprezy -> "Imprezy klubowe", stand-up -> "Stand-up i kabaret",
--      festyny -> "Festyny i pikniki", targi -> "Targi i jarmarki"; sets sort_order.
--   3. Seeds the tag vocabulary (24 tags). Slugs match the labels that
--      engine/src/event-classification.ts already reads, so discovery picks them up.
--   4. Tags the events of categories that become tags or get merged:
--      rodzinne -> #dla-dzieci, charytatywne -> #charytatywne, dozynki -> #dozynki,
--      kabaret -> #kabaret, mecze -> #mecze. The last three tags also make the rollback exact.
--   5. Merges kabaret -> stand-up, mecze -> sport, dozynki -> festyny and deletes the three
--      emptied categories.
--   6. Lets the public site read tags: RLS is enabled on tags and event_tags with no policy
--      at all (inventory 2026-12-04), so the publishable key sees nothing. Adds SELECT-only
--      policies: every tag, and the tags of published public events. No write policies; the
--      admin and organizer panels get their own proposal in stage 3.
--
-- Not changed: rodzinne, charytatywne and kultura keep their events until stage 2 moves
-- them; stage 4 (docs/category-taxonomy-cleanup-proposal.sql) removes them. No new tables,
-- no column changes; RLS only gains the two read policies of step 6.
--
-- Inventory 2026-12-04: tags and event_tags empty, new slugs free, events_category_id_fkey has
-- no ON DELETE (a category with events cannot be deleted), no events without a category.
-- Side effects: 88 moved events (kabaret 50, mecze 36, dozynki 2) fire the only events
-- trigger, guard_organizer_event_write, which returns at once for postgres. No webhook trigger
-- was found on events or categories; the public caches pick the change up on their own
-- freshness limit (map bundle at most 5 minutes).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, public;

do $preflight$
declare
  missing text;
  taken text;
begin
  select string_agg(s, ', ') into missing
  from unnest(array['koncerty', 'festiwale', 'imprezy', 'stand-up', 'kabaret', 'sport', 'mecze',
                    'festyny', 'dozynki', 'targi', 'motoryzacja', 'kultura', 'rodzinne',
                    'charytatywne', 'inne']) as s
  where not exists (select 1 from public.categories c where c.slug = s);
  if missing is not null then
    raise exception 'expected categories missing: %; stop and review', missing;
  end if;

  select string_agg(slug, ', ') into taken from public.categories
  where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'turystyka', 'kulinaria', 'gry');
  if taken is not null then
    raise exception 'new category slugs already exist: %; stop and review', taken;
  end if;

  select string_agg(slug, ', ') into taken from public.tags
  where slug in ('dla-dzieci', 'rodzinne', 'dla-mlodziezy', 'dla-seniorow', 'dla-par', 'z-psem',
                 'plener', 'pod-dachem', 'charytatywne', 'wosp', 'dozynki', 'kabaret', 'mecze',
                 'jazz', 'rock', 'metal', 'rap', 'muzyka-klasyczna', 'disco-polo', 'elektronika',
                 'folk', 'koledy', 'planszowki', 'food-trucki');
  if taken is not null then
    raise exception 'tag slugs already exist: %; the rollback would delete them, stop and review', taken;
  end if;

  if exists (select 1 from public.categories where parent_id is not null) then
    raise exception 'categories already use parent_id; stop and review';
  end if;
  if exists (select 1 from public.categories group by slug having count(*) > 1) then
    raise exception 'duplicate category slugs; stop and review';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('tags', 'event_tags')) then
    raise exception 'tags or event_tags already have RLS policies; stop and review step 6';
  end if;
end
$preflight$;

-- Counts before, for the post-check.
create temp table taxonomy_before on commit drop as
select c.slug, count(e.id) as events
from public.categories c
left join public.events e on e.category_id = c.id
group by c.slug;

-- 1. New categories.
insert into public.categories (name, slug, icon, color, sort_order)
values
  ('Teatr i spektakle',     'teatr',     'Drama',           '#e0567a', 40),
  ('Wystawy i sztuka',      'wystawy',   'Palette',         '#14b8a6', 60),
  ('Kino i film',           'kino',      'Clapperboard',    '#f43f5e', 70),
  ('Warsztaty i edukacja',  'warsztaty', 'GraduationCap',   '#0ea5e9', 80),
  ('Turystyka i rekreacja', 'turystyka', 'Mountain',        '#16a34a', 100),
  ('Kulinaria',             'kulinaria', 'UtensilsCrossed', '#ea580c', 130),
  ('Gry i konwenty',        'gry',       'Dices',           '#a855f7', 140);

-- 2. Names and order of kept categories (UI orders by popularity; sort_order is the fallback).
update public.categories c
set name = v.name, sort_order = v.sort_order
from (values
  ('koncerty',     'Koncerty',           10),
  ('festiwale',    'Festiwale',          20),
  ('imprezy',      'Imprezy klubowe',    30),
  ('stand-up',     'Stand-up i kabaret', 50),
  ('sport',        'Sport',              90),
  ('festyny',      'Festyny i pikniki',  110),
  ('targi',        'Targi i jarmarki',   120),
  ('motoryzacja',  'Motoryzacja',        150),
  ('inne',         'Inne',               999),
  -- leaving in stage 4; kept last meanwhile
  ('kultura',      'Kultura',            900),
  ('rodzinne',     'Rodzinne',           910),
  ('charytatywne', 'Charytatywne',       920)
) as v(slug, name, sort_order)
where c.slug = v.slug;

-- 3. Tag vocabulary. Names are natural phrases; the UI renders them as #DlaDzieci.
insert into public.tags (name, slug)
values
  -- audience
  ('Dla dzieci', 'dla-dzieci'), ('Rodzinne', 'rodzinne'), ('Dla młodzieży', 'dla-mlodziezy'),
  ('Dla seniorów', 'dla-seniorow'), ('Dla par', 'dla-par'), ('Z psem', 'z-psem'),
  -- place
  ('Plener', 'plener'), ('Pod dachem', 'pod-dachem'),
  -- cause and season (other seasons are computed by lib/seasons.ts, not stored)
  ('Charytatywne', 'charytatywne'), ('WOŚP', 'wosp'), ('Dożynki', 'dozynki'),
  -- format inside a merged category
  ('Kabaret', 'kabaret'), ('Mecze', 'mecze'),
  -- genre and topic
  ('Jazz', 'jazz'), ('Rock', 'rock'), ('Metal', 'metal'), ('Rap i hip-hop', 'rap'),
  ('Muzyka klasyczna', 'muzyka-klasyczna'), ('Disco polo', 'disco-polo'),
  ('Muzyka elektroniczna', 'elektronika'), ('Folk', 'folk'), ('Kolędy', 'koledy'),
  ('Planszówki', 'planszowki'), ('Food trucki', 'food-trucki');

-- 4. Tag events whose category becomes a tag or is merged away.
insert into public.event_tags (event_id, tag_id)
select e.id, t.id
from public.events e
join public.categories c on c.id = e.category_id
join (values
  ('rodzinne', 'dla-dzieci'), ('charytatywne', 'charytatywne'), ('dozynki', 'dozynki'),
  ('kabaret', 'kabaret'), ('mecze', 'mecze')
) as m(category_slug, tag_slug) on m.category_slug = c.slug
join public.tags t on t.slug = m.tag_slug
where not exists (select 1 from public.event_tags et where et.event_id = e.id and et.tag_id = t.id);

-- 5. Merges.
update public.events e
set category_id = dst.id
from (values ('kabaret', 'stand-up'), ('mecze', 'sport'), ('dozynki', 'festyny')) as m(src_slug, dst_slug)
join public.categories src on src.slug = m.src_slug
join public.categories dst on dst.slug = m.dst_slug
where e.category_id = src.id;

do $delete_merged$
begin
  if exists (select 1 from public.events e join public.categories c on c.id = e.category_id
             where c.slug in ('kabaret', 'mecze', 'dozynki')) then
    raise exception 'merged categories still have events; abort';
  end if;
end
$delete_merged$;

delete from public.categories where slug in ('kabaret', 'mecze', 'dozynki');

-- 6. Public read of the tag vocabulary and of the tags of published public events.
create policy "tags public read" on public.tags
  for select to anon, authenticated
  using (true);

create policy "event_tags public read" on public.event_tags
  for select to anon, authenticated
  using (exists (select 1 from public.events e
                 where e.id = event_tags.event_id
                   and e.status = 'published'
                   and e.visibility = 'public'));

-- Post-check: nothing lost, merges add up, tags cover the moved events.
do $postcheck$
declare
  before_total bigint;
  after_total bigint;
  b record;
begin
  select sum(events) into before_total from taxonomy_before;
  select count(*) into after_total from public.events where category_id is not null;
  if before_total <> after_total then
    raise exception 'events with a category changed from % to %', before_total, after_total;
  end if;

  for b in
    select m.dst_slug,
           (select events from taxonomy_before where slug = m.dst_slug)
         + (select events from taxonomy_before where slug = m.src_slug) as expected,
           (select count(*) from public.events e join public.categories c on c.id = e.category_id
            where c.slug = m.dst_slug) as actual
    from (values ('kabaret', 'stand-up'), ('mecze', 'sport'), ('dozynki', 'festyny')) as m(src_slug, dst_slug)
  loop
    if b.expected <> b.actual then
      raise exception 'category % has % events, expected %', b.dst_slug, b.actual, b.expected;
    end if;
  end loop;

  if (select count(*) from public.categories) <> (select count(*) from taxonomy_before) + 7 - 3 then
    raise exception 'unexpected number of categories: %', (select count(*) from public.categories);
  end if;
  if (select count(*) from public.tags where slug in ('dla-dzieci', 'charytatywne', 'dozynki', 'kabaret', 'mecze')) <> 5 then
    raise exception 'seed tags missing';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public'
        and policyname in ('tags public read', 'event_tags public read')) <> 2 then
    raise exception 'tag read policies missing';
  end if;

  raise notice 'category taxonomy stage 1: PASS (% events, % event_tags)',
    after_total, (select count(*) from public.event_tags);
end
$postcheck$;

commit;
