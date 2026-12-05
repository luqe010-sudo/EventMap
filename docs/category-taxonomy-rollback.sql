-- DRAFT / REVIEW ONLY. NOT EXECUTED. 2026-12-04 (rewritten as one DO block the same day).
-- Rollback of docs/category-taxonomy-proposal.sql (stage 1).
-- Exact before the stage 2 reclassification. After stage 2, first revert it from its apply
-- report (scripts/reclassify-categories --revert), otherwise events moved out of rodzinne and
-- charytatywne stay where stage 2 put them. Events in the new categories (Event Engine starts
-- filling them right after stage 1) go back to the old buckets: teatr, wystawy, kino,
-- warsztaty, turystyka -> kultura; kulinaria, gry -> inne.
-- Apply by hand. The Supabase SQL Editor commits every statement on its own (stage 1 showed it),
-- so the whole rollback is ONE DO statement: it either applies completely or not at all.
-- Deploy code that does not need the new categories first (stage 0 code works either way).
--
-- Original names, icons, colours and sort_order were read from the public API on 2026-12-04.
-- Merged events return by their tags: stand-up + #kabaret -> kabaret, sport + #mecze -> mecze,
-- festyny + #dozynki -> dozynki. An event tagged that way after stage 1 moves back too.

do $rollback$
begin
  perform set_config('lock_timeout', '5s', true);

  if exists (select 1 from public.categories where slug in ('kabaret', 'mecze', 'dozynki')) then
    raise exception 'merged categories still exist; stage 1 did not run or was rolled back';
  end if;
  if exists (select 1 from public.categories where parent_id is not null) then
    raise exception 'categories use parent_id (stage 4 ran); roll back stage 4 first';
  end if;

  -- Restore the merged categories.
  insert into public.categories (name, slug, icon, color, sort_order)
  values
    ('Kabaret', 'kabaret', 'Theater',          '#f0a400', 120),
    ('Mecze',   'mecze',   'LucideVolleyball', '#333333', 100),
    ('Dozynki', 'dozynki', 'LeafyGreen',       '#22c55e', 30);

  update public.events e
  set category_id = dst.id
  from (values ('stand-up', 'kabaret', 'kabaret'), ('sport', 'mecze', 'mecze'), ('festyny', 'dozynki', 'dozynki'))
         as m(from_slug, tag_slug, to_slug)
  join public.categories src on src.slug = m.from_slug
  join public.categories dst on dst.slug = m.to_slug
  join public.tags t on t.slug = m.tag_slug
  where e.category_id = src.id
    and exists (select 1 from public.event_tags et where et.event_id = e.id and et.tag_id = t.id);

  -- Events in the new categories go back to the old buckets.
  update public.events e
  set category_id = dst.id
  from (values ('teatr', 'kultura'), ('wystawy', 'kultura'), ('kino', 'kultura'),
               ('warsztaty', 'kultura'), ('turystyka', 'kultura'),
               ('kulinaria', 'inne'), ('gry', 'inne')) as m(from_slug, to_slug)
  join public.categories src on src.slug = m.from_slug
  join public.categories dst on dst.slug = m.to_slug
  where e.category_id = src.id;

  -- Original names and order.
  update public.categories c
  set name = v.name, sort_order = v.sort_order
  from (values
    ('koncerty',     'Koncerty',     10),
    ('festyny',      'Festyny',      20),
    ('sport',        'Sport',        40),
    ('rodzinne',     'Rodzinne',     50),
    ('targi',        'Targi',        60),
    ('motoryzacja',  'Motoryzacja',  70),
    ('kultura',      'Kultura',      80),
    ('imprezy',      'Imprezy',      90),
    ('stand-up',     'Stand-Up',     110),
    ('charytatywne', 'Charytatywne', 130),
    ('festiwale',    'Festiwale',    140),
    ('inne',         'Inne',         150)
  ) as v(slug, name, sort_order)
  where c.slug = v.slug;

  -- Read policies added by stage 1 step 6 (stage 1 preflight guaranteed none existed before).
  drop policy if exists "tags public read" on public.tags;
  drop policy if exists "event_tags public read" on public.event_tags;

  -- Seeded tags (stage 1 preflight guaranteed none of them existed before); event_tags cascade.
  delete from public.tags
  where slug in ('dla-dzieci', 'rodzinne', 'dla-mlodziezy', 'dla-seniorow', 'dla-par', 'z-psem',
                 'plener', 'pod-dachem', 'charytatywne', 'wosp', 'dozynki', 'kabaret', 'mecze',
                 'jazz', 'rock', 'metal', 'rap', 'muzyka-klasyczna', 'disco-polo', 'elektronika',
                 'folk', 'koledy', 'planszowki', 'food-trucki');

  -- The new categories, emptied above (the foreign key refuses if any event is left).
  delete from public.categories
  where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'turystyka', 'kulinaria', 'gry');

  if (select count(*) from public.categories where slug in ('kabaret', 'mecze', 'dozynki')) <> 3 then
    raise exception 'merged categories not restored';
  end if;
  if exists (select 1 from public.events where category_id is null) then
    raise exception 'events without a category after rollback';
  end if;
end
$rollback$;

-- Shown only when the block above succeeded.
select 'category taxonomy stage 1 rollback: PASS' as result,
       (select count(*) from public.categories) as categories,
       (select count(*) from public.tags) as tags;
