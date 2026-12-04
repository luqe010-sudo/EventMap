-- DRAFT / REVIEW ONLY. NOT EXECUTED. 2026-12-04.
-- Rollback of docs/category-taxonomy-proposal.sql (stage 1).
-- Exact before the stage 2 reclassification. After stage 2, first revert it from its apply
-- report (scripts/reclassify-categories --revert), otherwise events moved out of rodzinne and
-- charytatywne stay where stage 2 put them. Events in the new categories (Event Engine starts
-- filling them right after stage 1) go back to the old buckets: teatr, wystawy, kino,
-- warsztaty, turystyka -> kultura; kulinaria, gry -> inne.
-- Apply by hand, in ONE transaction, stop on the first error.
-- Deploy code that does not need the new categories first (stage 0 code works either way).
--
-- Original names, icons, colours and sort_order were read from the public API on 2026-12-04.
-- Merged events return by their tags: stand-up + #kabaret -> kabaret, sport + #mecze -> mecze,
-- festyny + #dozynki -> dozynki. An event tagged that way after stage 1 moves back too.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog, public;

do $preflight$
begin
  if exists (select 1 from public.categories where slug in ('kabaret', 'mecze', 'dozynki')) then
    raise exception 'merged categories still exist; stage 1 did not run or was rolled back';
  end if;
  if exists (select 1 from public.categories where parent_id is not null) then
    raise exception 'categories use parent_id (stage 4 ran); roll back stage 4 first';
  end if;
end
$preflight$;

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

-- Remove the seeded tags (stage 1 preflight guaranteed none of them existed before)
-- and the new, still empty categories.
delete from public.event_tags et
using public.tags t
where t.id = et.tag_id
  and t.slug in ('dla-dzieci', 'rodzinne', 'dla-mlodziezy', 'dla-seniorow', 'dla-par', 'z-psem',
                 'plener', 'pod-dachem', 'charytatywne', 'wosp', 'dozynki', 'kabaret', 'mecze',
                 'jazz', 'rock', 'metal', 'rap', 'muzyka-klasyczna', 'disco-polo', 'elektronika',
                 'folk', 'koledy', 'planszowki', 'food-trucki');

delete from public.tags
where slug in ('dla-dzieci', 'rodzinne', 'dla-mlodziezy', 'dla-seniorow', 'dla-par', 'z-psem',
               'plener', 'pod-dachem', 'charytatywne', 'wosp', 'dozynki', 'kabaret', 'mecze',
               'jazz', 'rock', 'metal', 'rap', 'muzyka-klasyczna', 'disco-polo', 'elektronika',
               'folk', 'koledy', 'planszowki', 'food-trucki');

delete from public.categories
where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'turystyka', 'kulinaria', 'gry');

do $postcheck$
begin
  if (select count(*) from public.categories where slug in ('kabaret', 'mecze', 'dozynki')) <> 3 then
    raise exception 'merged categories not restored';
  end if;
  raise notice 'category taxonomy stage 1 rollback: PASS';
end
$postcheck$;

commit;
