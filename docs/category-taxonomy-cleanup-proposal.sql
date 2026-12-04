-- DRAFT / REVIEW ONLY. NOT EXECUTED. 2026-12-04 (rewritten as one DO block the same day).
-- Category taxonomy, stage 4 (plan: docs/category-taxonomy-plan.md).
-- Run only after: stage 1 applied, stage 2 reclassification applied (rodzinne, charytatywne
-- and kultura empty), and the stage 3 code deployed (tag filters "Dla dzieci" and
-- "Charytatywne", /tag/... pages, redirects from /rodzinne and /charytatywne, parent
-- category pages). Apply by hand. The Supabase SQL Editor commits every statement on its own
-- (stage 1 showed it), so the change is ONE DO statement: all of it or nothing.
--
-- What it does
--   1. kultura becomes a parent category: teatr, wystawy, kino and warsztaty get
--      parent_id = kultura. It holds no events itself; /kultura lists its children
--      (stage 3 code), so its URLs and search traffic stay.
--   2. Deletes rodzinne and charytatywne (they live on as #dla-dzieci and #charytatywne).
--
-- Rollback (at the end of this file, commented out, also one statement) restores the two rows
-- and clears parent_id. It does not move events back: stage 2's apply report is the record of moves.

do $stage4$
declare
  leftovers text;
begin
  perform set_config('lock_timeout', '5s', true);

  if (select count(*) from public.categories
      where slug in ('teatr', 'wystawy', 'kino', 'warsztaty', 'kultura', 'rodzinne', 'charytatywne')) <> 7 then
    raise exception 'stage 1 not applied or categories changed; stop and review';
  end if;

  select string_agg(c.slug || '=' || n, ', ') into leftovers
  from (select category_id, count(*) as n from public.events group by category_id) e
  join public.categories c on c.id = e.category_id
  where c.slug in ('kultura', 'rodzinne', 'charytatywne');
  if leftovers is not null then
    raise exception 'categories still have events (%); finish stage 2 first', leftovers;
  end if;

  update public.categories child
  set parent_id = parent.id
  from public.categories parent
  where parent.slug = 'kultura'
    and child.slug in ('teatr', 'wystawy', 'kino', 'warsztaty');

  update public.categories set sort_order = 900 where slug = 'kultura';

  delete from public.categories where slug in ('rodzinne', 'charytatywne');

  if (select count(*) from public.categories c join public.categories p on p.id = c.parent_id
      where p.slug = 'kultura') <> 4 then
    raise exception 'parent links not set';
  end if;
  if exists (select 1 from public.categories where slug in ('rodzinne', 'charytatywne')) then
    raise exception 'categories not deleted';
  end if;
end
$stage4$;

-- Shown only when the block above succeeded.
select 'category taxonomy stage 4: PASS' as result,
       (select count(*) from public.categories where parent_id is not null) as children_of_kultura;

-- Rollback of stage 4 (by hand, one statement):
-- do $stage4_rollback$
-- begin
--   insert into public.categories (name, slug, icon, color, sort_order) values
--     ('Rodzinne',     'rodzinne',     'Baby',          '#ec4899', 910),
--     ('Charytatywne', 'charytatywne', 'Accessibility', '#ff0000', 920);
--   update public.categories set parent_id = null
--   where parent_id = (select id from public.categories where slug = 'kultura');
-- end
-- $stage4_rollback$;
