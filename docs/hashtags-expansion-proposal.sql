-- Hashtags expansion: 56 new tags and keyword tagging of existing events.
-- Generated from the rules tested on 2 991 published events on 2026-12-04 (dry run: 1552 tags on
-- 1205 events; samples reviewed by hand). Plan: docs/category-taxonomy-plan.md, "Rozszerzenie
-- słownika hasztagów". The site's names and groups are in lib/event-tags.ts (TAG_DEFINITIONS).
--
-- The Supabase SQL Editor commits every statement on its own, so the whole script is one DO block:
-- it runs completely or not at all. Run it as the project owner (postgres) in the SQL Editor.
--
-- What it does:
--   1. Adds 56 tags (audience, occasions, music, interests, activity, character, access).
--   2. Renames the tag "Plener" to "Plenerowe" (slug plener unchanged, so /tag/plener stays).
--   3. Tags all events (any status) whose title, own short description or, for "zapisy" and
--      "bez-barier", description match the keyword rules below. It fills the 19 stage 1 tags that
--      no event had yet (genres, audiences, plener, WOŚP...) and the new ones. It never touches
--      dla-dzieci, charytatywne, dozynki, kabaret and mecze (stage 1 already tagged their events),
--      and it never removes a tag. Occasion rules also need the start month (Europe/Warsaw).
--
-- Not changed: no tables, columns or policies. Event Engine still writes no event_tags, so new
-- imports get these tags only from the admin or organizer form until the engine is allowed to.
--
-- Expected (published events, 2026-12-04): about 1552 new event tags on 1205 events.
-- Biggest: boze-narodzenie ~252, zapisy ~136, ksiazki ~92, rodzinne ~89, aktywnie ~73, muzyka-klasyczna ~67, taniec ~61, zwiedzanie ~59, koledy ~54, edukacyjne ~43.
-- Drafts and events in moderation add some more.
-- Success message: "hashtags expansion: PASS (56 tags, N event tags)".
-- Rollback: docs/hashtags-expansion-rollback.sql.

do $hashtags$
declare
  missing text;
  taken text;
  r record;
  added int;
  total int := 0;
  per_tag text := '';
begin
  -- Preflight -------------------------------------------------------------------------------
  select string_agg(s, ', ') into missing
  from unnest(array['dla-dzieci', 'rodzinne', 'dla-mlodziezy', 'dla-seniorow', 'dla-par', 'z-psem', 'plener', 'pod-dachem', 'charytatywne', 'wosp', 'dozynki', 'kabaret', 'mecze', 'jazz', 'rock', 'metal', 'rap', 'muzyka-klasyczna', 'disco-polo', 'elektronika', 'folk', 'koledy', 'planszowki', 'food-trucki']::text[]) as s
  where not exists (select 1 from public.tags t where t.slug = s);
  if missing is not null then
    raise exception 'stage 1 tags missing: %; run docs/category-taxonomy-proposal.sql first', missing;
  end if;

  select string_agg(slug, ', ') into taken from public.tags
  where slug = any(array['dla-maluchow', 'dla-studentow', 'dla-doroslych', 'dla-singli', 'ferie-zimowe', 'walentynki', 'dzien-kobiet', 'wielkanoc', 'noc-muzeow', 'dzien-matki', 'dzien-dziecka', 'dzien-ojca', 'wakacje', 'dni-miasta', 'halloween', 'swieto-niepodleglosci', 'andrzejki', 'boze-narodzenie', 'blues', 'muzyka-filmowa', 'szanty', 'muzyka-na-zywo', 'kuchnia-regionalna', 'degustacje', 'rekodzielo', 'folklor', 'historia', 'rekonstrukcje', 'ksiazki', 'fotografia', 'taniec', 'moda', 'nauka', 'technologia', 'ekologia', 'zwierzeta', 'podroze', 'gaming', 'fantastyka', 'anime', 'motocykle', 'aktywnie', 'na-wodzie', 'zwiedzanie', 'dni-otwarte', 'gry-terenowe', 'edukacyjne', 'relaks', 'zdrowie', 'networking', 'kameralne', 'lokalne', 'integracyjne', 'cykliczne', 'zapisy', 'bez-barier']::text[]);
  if taken is not null then
    raise exception 'tag slugs already exist: % (added in /admin/tags?); the rollback would delete them, stop and review', taken;
  end if;

  -- The rules use \w and \m/\M; they must treat Polish letters as letters in this database.
  if not ('żółw' ~ $re$^\w{4}\M$re$ and 'łódka' ~ $re$\mł[óo]dk$re$ and translate(lower('ŻÓŁW'), 'ĄĆĘŁŃÓŚŹŻ', 'ąćęłńóśźż') = 'żółw') then
    raise exception 'regex or lower() does not handle Polish letters in this database; stop and review';
  end if;

  -- 1. New tags --------------------------------------------------------------------------------
  insert into public.tags (name, slug) values
    ('Dla maluchów', 'dla-maluchow'),
    ('Dla studentów', 'dla-studentow'),
    ('Dla dorosłych', 'dla-doroslych'),
    ('Dla singli', 'dla-singli'),
    ('Ferie zimowe', 'ferie-zimowe'),
    ('Walentynki', 'walentynki'),
    ('Dzień Kobiet', 'dzien-kobiet'),
    ('Wielkanoc', 'wielkanoc'),
    ('Noc Muzeów', 'noc-muzeow'),
    ('Dzień Matki', 'dzien-matki'),
    ('Dzień Dziecka', 'dzien-dziecka'),
    ('Dzień Ojca', 'dzien-ojca'),
    ('Wakacje', 'wakacje'),
    ('Dni miasta', 'dni-miasta'),
    ('Halloween', 'halloween'),
    ('Święto Niepodległości', 'swieto-niepodleglosci'),
    ('Andrzejki', 'andrzejki'),
    ('Boże Narodzenie', 'boze-narodzenie'),
    ('Blues', 'blues'),
    ('Muzyka filmowa', 'muzyka-filmowa'),
    ('Szanty', 'szanty'),
    ('Muzyka na żywo', 'muzyka-na-zywo'),
    ('Kuchnia regionalna', 'kuchnia-regionalna'),
    ('Degustacje', 'degustacje'),
    ('Rękodzieło', 'rekodzielo'),
    ('Folklor', 'folklor'),
    ('Historia', 'historia'),
    ('Rekonstrukcje', 'rekonstrukcje'),
    ('Książki', 'ksiazki'),
    ('Fotografia', 'fotografia'),
    ('Taniec', 'taniec'),
    ('Moda', 'moda'),
    ('Nauka', 'nauka'),
    ('Technologia', 'technologia'),
    ('Ekologia', 'ekologia'),
    ('Zwierzęta', 'zwierzeta'),
    ('Podróże', 'podroze'),
    ('Gaming', 'gaming'),
    ('Fantastyka', 'fantastyka'),
    ('Anime', 'anime'),
    ('Motocykle', 'motocykle'),
    ('Aktywnie', 'aktywnie'),
    ('Na wodzie', 'na-wodzie'),
    ('Zwiedzanie', 'zwiedzanie'),
    ('Dni otwarte', 'dni-otwarte'),
    ('Gry terenowe', 'gry-terenowe'),
    ('Edukacyjne', 'edukacyjne'),
    ('Relaks', 'relaks'),
    ('Zdrowie', 'zdrowie'),
    ('Networking', 'networking'),
    ('Kameralne', 'kameralne'),
    ('Lokalne', 'lokalne'),
    ('Integracyjne', 'integracyjne'),
    ('Cykliczne', 'cykliczne'),
    ('Wymagane zapisy', 'zapisy'),
    ('Bez barier', 'bez-barier');

  -- 2. Adjective like the other character tags ----------------------------------------------
  update public.tags set name = 'Plenerowe' where slug = 'plener' and name = 'Plener';

  -- 3. Keyword tagging -------------------------------------------------------------------------
  -- Text the rules read, cleaned once: lower case (Polish capitals too), no template short
  -- description ("Koncert: sobota, 12 grudnia..."), no street names (al. Niepodległości) and no
  -- venue names that look like topics (Dom Muzyki i Tańca, Teatr Ludowy, Zwierzyniec).
  create temp table hashtag_source on commit drop as
  with base as (
    select e.id,
           c.slug as category_slug,
           extract(month from e.start_at at time zone 'Europe/Warsaw')::int as start_month,
           translate(lower(e.title), 'ĄĆĘŁŃÓŚŹŻ', 'ąćęłńóśźż') as title,
           translate(lower(coalesce(e.short_description, '')), 'ĄĆĘŁŃÓŚŹŻ', 'ąćęłńóśźż') as short_description,
           translate(lower(coalesce(e.description, '')), 'ĄĆĘŁŃÓŚŹŻ', 'ąćęłńóśźż') as description
    from public.events e
    left join public.categories c on c.id = e.category_id
  ), with_short as (
    select id, category_slug, start_month, description,
           title || ' ' || case when short_description ~ $re$^[^:]{1,40}: (poniedzia|wtor|[śs]rod|czwart|pi[ąa]t|sobot|niedziel)$re$ then '' else short_description end as short_text
    from base
  )
  select id, category_slug, start_month,
         regexp_replace(regexp_replace(short_text, $re$(\mul\.|\mal\.|\maleja|\malei|\mpl\.|\mplac|\mos\.|\mosiedle|\mrondo|\mskwer)\s*[^,.;()]*$re$, ' ', 'g'), $re$dom\w* muzyki i ta[ńn]ca|teatr\w* ludow\w*|uniwersytet\w* ludow\w*|piwnic\w* pod baranami|stary browar|zwierzyniec\w*|gospodarstw\w* zwierz\w*|folwark\w* zwierz\w*$re$, ' ', 'g') as short_text,
         regexp_replace(regexp_replace(short_text || ' ' || description, $re$(\mul\.|\mal\.|\maleja|\malei|\mpl\.|\mplac|\mos\.|\mosiedle|\mrondo|\mskwer)\s*[^,.;()]*$re$, ' ', 'g'), $re$dom\w* muzyki i ta[ńn]ca|teatr\w* ludow\w*|uniwersytet\w* ludow\w*|piwnic\w* pod baranami|stary browar|zwierzyniec\w*|gospodarstw\w* zwierz\w*|folwark\w* zwierz\w*$re$, ' ', 'g') as full_text
  from with_short;

  create temp table hashtag_rule (slug text, scope text, exclude_categories text[], months int[], pattern text) on commit drop;
  insert into hashtag_rule (slug, scope, exclude_categories, months, pattern) values
      ('rodzinne', 's', null::text[], null::int[], $re$rodzinn|dla ca[łl]ych rodzin|dla ca[łl]ej rodziny|dla rodzin\M|familijn$re$),
      ('dla-mlodziezy', 's', null::text[], null::int[], $re$dla m[łl]odzie[żz]y|dla nastolat$re$),
      ('dla-seniorow', 's', null::text[], null::int[], $re$dla senior|klub\w* senior|dzie[ńn] senior|senioral|uniwersytet\w* trzeciego wieku$re$),
      ('dla-par', 's', null::text[], null::int[], $re$dla par\M|dla zakochanych|we dwoje$re$),
      ('z-psem', 's', null::text[], null::int[], $re$z psem|z psami|z pupil|dogtrekking|canicross|psy mile widziane|dla ps[óo]w$re$),
      ('plener', 's', null::text[], null::int[], $re$plener|na [śs]wie[żz]ym powietrzu|open ?air|pod chmurk|pod go[łl]ym niebem|\mpiknik$re$),
      ('pod-dachem', 's', null::text[], null::int[], $re$pod dachem$re$),
      ('wosp', 's', null::text[], null::int[], $re$\mwo[śs]p\M|wielk\w* orkiestr\w* [śs]wi[ąa]teczn|fina[łl]\w* orkiestr$re$),
      ('jazz', 's', null::text[], null::int[], $re$\mjazz|d[żz]ez$re$),
      ('rock', 's', null::text[], null::int[], $re$\mrock|\mpunk|grunge$re$),
      ('metal', 's', null::text[], null::int[], $re$\mmetal(\M|ow)|thrash|deathcore|metalcore$re$),
      ('rap', 's', null::text[], null::int[], $re$\mrap\M|\mraper|\mrapow|hip[- ]?hop$re$),
      ('muzyka-klasyczna', 's', null::text[], null::int[], $re$koncert\w* (symfoniczn|filharmoni|kameraln|organow)|filharmonia dzieciom|ch[óo]r\w* filharmonii|filharmonia (opolska|narodowa|[a-ząćęłńóśźż]+ i )|orkiestr\w* (symfoniczn|kameraln|filharmoni)|muzyk\w* (klasyczn|kameraln|dawn|barokow)|kwartet\w* smyczk|recital\w* (fortepian|organow|skrzypcow|wiolonczel)|wiolonczel|\mchopin|\mmozart|\mbeethoven|\mvivaldi|\mschubert|\mmoniuszk|barokow$re$),
      ('disco-polo', 's', null::text[], null::int[], $re$disco ?polo$re$),
      ('elektronika', 's', null::text[], null::int[], $re$\mtechno|muzyk\w* (house|elektroniczn)|(deep|tech|disco|acid) house|\mtrance\M|drum ?(and|&|n|'n') ?bass|\mrave\M|\mdnb\M$re$),
      ('folk', 's', null::text[], null::int[], $re$\mfolk(\M|ow|-)|muzyk\w* ludow|kapel\w* ludow|zesp[óo][łl]\w* (pie[śs]ni i ta[ńn]ca|ludow|folklorystyczn)$re$),
      ('koledy', 's', null::text[], null::int[], $re$kol[ęe]d|pastora[łl]$re$),
      ('planszowki', 's', null::text[], null::int[], $re$plansz[óo]w|gry? planszow|gier planszow|board ?game$re$),
      ('food-trucki', 's', null::text[], null::int[], $re$food ?truck|street ?food$re$),
      ('dla-maluchow', 's', null::text[], null::int[], $re$maluch[óo]w|dla maluch|maluszk|niemowl|dla najm[łl]odszych|\mbobas|brzd[ąa]c|\m0[-–]3\M|do (lat )?(3|trzech) lat|do trzeciego roku$re$),
      ('dla-doroslych', 's', null::text[], null::int[], $re$dla doros[łl]ych|tylko dla doros|wy[łl][ąa]cznie dla doros|\m18 ?\+|od 18 (lat|roku)|\m\+ ?18\M$re$),
      ('dla-studentow', 's', null::text[], null::int[], $re$dla student|impreza studencka|juwenali|studenck\w* (impreza|festiwal|teatr|klub|przegl|noc|prac)|prac studenck$re$),
      ('dla-singli', 's', null::text[], null::int[], $re$dla singli|\msingles\M|speed ?dating|randk\w* w ciemno$re$),
      ('kameralne', 's', null::text[], null::int[], $re$kameraln\w* (koncert|wiecz|spektakl|recital|spotkani|atmosfer|klimat|wydarzeni|wyst)|(koncert|wiecz[óo]r|spektakl|recital|spotkanie)\w* kameraln$re$),
      ('lokalne', 's', null::text[], null::int[], $re$ko[łl]\w* gospody[ńn]|\mkgw\M|so[łl]ectw|osiedlow|\modpust|festyn\w* (parafialn|wiejsk|so[łl]eck|osiedlow)|dni wsi|[śs]wi[ęe]t\w* wsi|s[ąa]siedzk$re$),
      ('integracyjne', 's', null::text[], null::int[], $re$integracyjn\w* (spotkani|piknik|impreza|zabaw|festyn|wydarzeni|warsztat|bieg|turniej)|(spotkanie|piknik|impreza|zabawa|festyn)\w* integracyjn|integracja (sąsiedzk|s[ąa]siedzk|mi[ęe]dzypokoleniow)$re$),
      ('cykliczne', 's', null::text[], null::int[], $re$cykliczn|\mw ramach cyklu|co tydzie[ńn]|co miesi[ąa]c|\m\d+\. edycj|\m[ivxlc]+\.? edycj|edycj[ai] (festiwal|przegl|koncert|biegu|turniej)$re$),
      ('zapisy', 'f', null::text[], null::int[], $re$zapisy|zapis[yó]w|obowi[ąa]zkow\w* (zapis|rejestrac|rezerwac)|wymagan\w* (zapis|rejestrac|rezerwac)|liczba miejsc (jest )?ograniczon|ilo[śs][ćc] miejsc (jest )?ograniczon|decyduje kolejno[śs][ćc] zg[łl]osze[ńn]|zg[łl]oszenia (przyjmujemy|pod numer|przez formularz)$re$),
      ('bez-barier', 'f', null::text[], null::int[], $re$j[ęe]zyk\w* migow|\mpjm\M|t[łl]umacz\w* (na )?(polski )?(j[ęe]zyk\w* )?migow|audiodeskrypc|p[ęe]tl\w* indukcyjn|dla os[óo]b (g[łl]uchych|nies[łl]ysz|niewidom|s[łl]abowidz)|dost[ęe]pn\w* dla os[óo]b (z niepe[łl]nosprawn|na w[óo]zkach)|bez barier|relaxed performance|spektakl\w* wyciszon|neuror[óo][żz]norodn|przyjazn\w* (osobom )?(w spektrum|autyzm|sensoryczn)$re$),
      ('szanty', 's', null::text[], null::int[], $re$szant$re$),
      ('blues', 's', null::text[], null::int[], $re$\mblues$re$),
      ('muzyka-filmowa', 's', null::text[], null::int[], $re$muzyk\w* (filmow|z film)|film music|\mhans zimmer|ennio morricone|\mkilar\M|john williams|soundtracks\M$re$),
      ('muzyka-na-zywo', 's', array['koncerty']::text[], null::int[], $re$muzyk\w* na [żz]ywo|\mlive music|zagra na [żz]ywo|graj[ąa] na [żz]ywo|koncert\w* na [żz]ywo$re$),
      ('kuchnia-regionalna', 's', null::text[], null::int[], $re$kuchni\w* (regionaln|polsk|ludow|tradycyjn|staropolsk|[śs]l[ąa]sk|kaszubsk|g[óo]ralsk|podlask)|potraw\w* (regionaln|tradycyjn)|produkt\w* (regionaln|lokaln)|\mpierog|smak\w* (regionu|tradycji|regionaln)|kulinarn\w* (dziedzictw|tradycj)$re$),
      ('degustacje', 's', null::text[], null::int[], $re$degustac|\mtasting|winobrani|winograni|festiwal\w* (win|piw|whisk|kaw|czekolad|ser[óo]w)|\mwhisk(e)?y|piw\w* kraftow|craft beer|\mwina\M|m[łl]odego wina$re$),
      ('rekodzielo', 's', null::text[], null::int[], $re$r[ęe]kodzie[łl]|handmade|hand made|ceramik|garncar|\mhaft|szyde[łl]k|makram|decoupage|rzemios[łl]|rzemie[śs]lnicz|wikliniar|bi[żz]uteri\w* (handmade|r[ęe]czn)|filcowan|\mpająk\w* ludow|paj[ąa]k\w* ludow$re$),
      ('historia', 's', null::text[], null::int[], $re$(konkurs|wyk[łl]ad|spacer|lekcj|rajd|gr[aey]|wyjazd|piknik|spotkani|prelekcj|festiwal|inscenizac)\w* (edukacyjno-)?historyczn|edukacyjno-historyczn|histori\w* (miasta|regionu|wsi|ziemi)|lekcj\w* histori|wyk[łl]ad\w* histor|dziedzictw|[śs]redniowiecz|patriotyczn|powsta[ńn]\w* (warszawsk|wielkopolsk|styczniow|listopadow|[śs]l[ąa]sk)|powstanie wielkopolskie|rocznic\w* (bitwy|powstania|wybuchu)$re$),
      ('rekonstrukcje', 's', null::text[], null::int[], $re$rekonstrukc\w* (historyczn|bitw|walk)|rekonstruktor|grup\w* rekonstrukc|inscenizac\w* (historyczn|bitw)|piknik\w* (historyczn|militarn|wojskow)|militar$re$),
      ('folklor', 's', null::text[], null::int[], $re$folklor|obrz[ęe]d|tradycj\w* ludow|sztuk\w* ludow|zesp[óo][łl]\w* (pie[śs]ni i ta[ńn]ca|folklorystyczn|regionaln)|kapel\w* ludow|stroj\w* ludow|wycinank|pisank|kultur\w* ludow|wierzeni\w* ludow|ko[łl]\w* gospody[ńn]|paj[ąa]k\w* ludow$re$),
      ('motocykle', 's', null::text[], null::int[], $re$motocykl|moto ?(piknik|zlot|show|serce)|harley|motocross|\mchopper|zlot\w* motor$re$),
      ('gaming', 's', null::text[], null::int[], $re$gaming|\mgamer|e-?sport|gier wideo|gry wideo|gry komputer|gier komputer|\mkonsol(a|e|i|ach)\M|playstation|\mxbox|nintendo|retro ?gam|minecraft|fortnite|league of legends|counter[- ]strike|\mlan party$re$),
      ('fantastyka', 's', null::text[], null::int[], $re$fantasy|fantastyk|sci-?fi|science fiction|star wars|gwiezdn\w* wojn|tolkien|harry potter|harrego pottera|wied[źz]min|\mlarp|konwent\w* (fantast|mang|anime|gier|gry|popkult|komiks)|\mcosplay|dungeons|\mrpg\M$re$),
      ('anime', 's', null::text[], null::int[], $re$\manime|\mmanga|\mmangi\M|\mk-?pop|\mj-?pop|\mcosplay|kultur\w* japo[ńn]sk|japo[ńn]sk\w* (festiwal|dzie[ńn]|kultur)|\motaku$re$),
      ('ekologia', 's', null::text[], null::int[], $re$\meko\M|ekolog|recykl|zero ?waste|zmian\w* klimat|kryzys\w* klimat|przyrodnicz|sprz[ąa]tani\w* ([śs]wiata|las|rzek|park|g[óo]r|pla[żz])|sadzeni\w* drzew|wymian\w* ro[śs]lin|ochron\w* (przyrody|[śs]rodowiska|klimatu|ptak)|bior[óo][żz]norodno$re$),
      ('nauka', 's', null::text[], null::int[], $re$naukow|festiwal\w* nauki|noc\w* naukowc|eksperyment\w* (naukow|chemiczn|fizyczn|dla dzieci)|pokaz\w* (naukow|eksperyment|chemiczn|fizyczn)|astronom|planetari|obserwatori|robotyk|\mchemi[ai]\M|\mfizyk[ai]\M|popularnonaukow|centrum nauki|kosmos|kosmiczn$re$),
      ('technologia', 's', null::text[], null::int[], $re$nowe technologie|nowych technologii|nowoczesn\w* technolog|technologi\w* (cyfrow|informacyjn)|sztuczn\w* inteligenc|\mai\M|programowani|kodowani|startup|start-up|hackathon|hakaton|druk\w* 3d|drukark\w* 3d|wirtualn\w* rzeczywisto|\mvr\M|robotyk|\mrobot\M|\mrobot(ów|ami)\M|\mdron|cyberbezpiecze|\mlego (education|robot|mindstorms|spike)$re$),
      ('fotografia', 's', null::text[], null::int[], $re$fotograf|\mphoto|fotoreporta|wystaw\w* zdj[ęe]|fotokonkurs|talbotypi|camera obscura$re$),
      ('taniec', 's', null::text[], null::int[], $re$ta[ńn]ca\M|ta[ńn]cz|ta[ńn]iec|ta[ńn]c[eó]w|potańc|potan[cć]|\mdancing|\mtango|\msalsa|bachat|\mzumb|\mbalet|milong|flamenco|breakdance|line dance|\mbal\M|\mbal (karnawa|przebiera|sylwest|walentynk|andrzejk|charytatyw|maskow)|roztańcz|roztancz$re$),
      ('moda', 's', null::text[], null::int[], $re$\mmod[ay]\M|fashion|pokaz\w* mod|projektan|\mvintage|second ?hand|wymian\w* (ubra|ciuch)|szafing|stylizac$re$),
      ('zwierzeta', 's', null::text[], null::int[], $re$zwierz(ę|ą|e|a)(t|\M|k|m)|\mzoo\M|zoolog|psiak|\mps[óo]w\M|\mkot[óo]w\M|\mkoni\M|\mkonie\M|je[źz]dzieck|hipik|hipoterap|ptak[óo]w|\mptaki\M|ornitolog|schronisk\w* (dla zwierz|dla ps|dla kot)|w schronisku|alpak|wystaw\w* go[łl][ęe]bi|terrary|akwary|dinozaur|egzotyczn\w* zwierz$re$),
      ('ksiazki', 's', null::text[], null::int[], $re$ksi[ąa][żz]k|literac|literatur|spotkani\w* autorsk|wiecz[óo]r\w* autorsk|poezj|poetyck|\mpoet|pisar|g[łl]o[śs]ne czytanie|czytani\w* (ksi|bajek|dzieciom)|kryminał|reporta[żz]|premier\w* ksi$re$),
      ('podroze', 's', null::text[], null::int[], $re$podr[óo][żz]nik|podr[óo][żz]nicz|slajdowisk|festiwal\w* podr|z plecakiem|\mtravel$re$),
      ('aktywnie', 's', null::text[], null::int[], $re$\mbieg|\mrun\M|parkrun|nordic|\mrower|rowerow|kolarsk|trekking|wspinacz|wspinan|\mjog[ai]\M|\myog[ai]\M|fitness|\mzumb|crossfit|triathlon|duathlon|sp[łl]yw|kajak|narciar|[łl]y[żz]w|lodowisk|parkour|morsowani|\mrolk|rolkowisk|wrotk|na orientacj|marszobieg|\mpilates|trening\w* (otwart|dla)|zaj[ęe]cia sportow|sportow\w* (piknik|dzie[ńn]|zaj)$re$),
      ('edukacyjne', 's', null::text[], null::int[], $re$edukacyjn|\mlekcj|zaj[ęe]cia edukac|wyk[łl]ad|prelekcj|popularnonaukow|dla szk[óo][łl]|dla przedszkol|warsztat\w* edukac|\mkonkurs wiedzy|olimpiad$re$),
      ('relaks', 's', null::text[], null::int[], $re$relaks|relax|\mchill|odpr[ęe][żz]|medytac|mindful|k[ąa]piel\w* (w d[źz]wi|gong|d[źz]wi)|\mgong|mis\w* tybet|d[źz]wi[ęe]k\w* mis|\msaun|\mspa\M|wyciszeni$re$),
      ('zdrowie', 's', null::text[], null::int[], $re$zdrowi[ae]\M|zdrowy|zdrowe|zdrowego|wellness|profilaktyk|badani\w* (bezp|profil|przesiew)|mammogra|krwiodaw|oddaj krew|\mjog[ai]\M|\myog[ai]\M|\mpilates|dietety|od[żz]ywiani|pierwsz\w* pomoc|ratownictw\w* (medycz|przedmedycz)|psycholog|dzie[ńn] pacjenta$re$),
      ('zwiedzanie', 's', null::text[], null::int[], $re$zwiedzani|zwiedzamy|oprowadzani|spacer\w* (z przewodnik|tematyczn|histor|architekton|kuratorsk|miejsk)|z przewodnikiem|\mprzewodnik\w* po|wycieczk\w* (po|z przewodnik|piesz|rowerow|autokar)|dzie[ńn] otwart|dni otwart|drzwi otwart|noc\w* muze|tras\w* (turystyczn|zwiedzan)$re$),
      ('gry-terenowe', 's', null::text[], null::int[], $re$gr[aęy] (terenow|miejsk|plenerow)|gier (terenow|miejsk)|questing|\mquest\M|podchod|geocach|escape ?room|poszukiwani\w* skarb|na orientacj$re$),
      ('dni-otwarte', 's', null::text[], null::int[], $re$dzie[ńn] otwart|dni otwart|drzwi otwart|\mopen day|otwart\w* (dzie[ńn]|drzwi)$re$),
      ('networking', 's', null::text[], null::int[], $re$networking|meetup|meet-up|spotkani\w* (biznes|przedsi[ęe]biorc|bran[żz]ow)|biznes\w* (mixer|[śs]niadan)|\mbiznes|\mbusiness\M|forum gospodarcz|konferencj\w* (biznes|bran[żz]|kobiet)|przedsi[ęe]biorczo$re$),
      ('na-wodzie', 's', null::text[], null::int[], $re$sp[łl]yw|kajak|\m[żz]egl|\mregat|rejs\w* (statk|[łl]odzi|po |wycieczk)|wycieczk\w* (statk|[łl]odzi)|\m[łl][óo]d(ka|ki|kach|kami|ek|kę)\M|\mstatk(iem|u|i)\M|\msup\M|paddle|windsurf|kitesurf|wakeboard|nurkow|motor[óo]wk|morsowani|smocz\w* [łl][óo]d|dragon boat$re$),
      ('walentynki', 's', null::text[], array[1, 2]::int[], $re$walentynk|valentine|dzie[ńn] zakochanych$re$),
      ('dzien-kobiet', 's', null::text[], array[2, 3]::int[], $re$dzie[ńn] kobiet|dnia kobiet|\m8 marca|[śs]wi[ęe]t\w* kobiet$re$),
      ('wielkanoc', 's', null::text[], array[3, 4]::int[], $re$wielkanoc|wielkanocn|pisank|[śs]migus|lany poniedzia|rze[żz]uch|\mr[ęe]kawk|\memaus|kraszank|[śs]wi[ęe]conk|niedziel\w* palmow|[śs]wi[ąa]teczn$re$),
      ('dzien-matki', 's', null::text[], array[5]::int[], $re$dzie[ńn] matki|dnia matki|dzie[ńn] mamy|dnia mamy|dla mamy\M$re$),
      ('dzien-dziecka', 's', null::text[], array[5, 6]::int[], $re$dzie[ńn] dziecka|dnia dziecka|dzie[ńn] dzieci\M|children'?s day$re$),
      ('dzien-ojca', 's', null::text[], array[6]::int[], $re$dzie[ńn] ojca|dnia ojca|dla taty|dla tat\M|dzie[ńn] taty$re$),
      ('wakacje', 's', null::text[], array[6, 7, 8, 9]::int[], $re$wakac|lato w mie[śs]cie|p[óo][łl]koloni\w* (letni|wakac)|\mkolonie\M|letni\w* (zaj[ęe]|warsztat|akcj|p[óo][łl]kol|kino)$re$),
      ('ferie-zimowe', 's', null::text[], array[1, 2, 3]::int[], $re$\mferi(e|i|ach|om)\M|zima w mie[śs]cie|zimow\w* (zaj[ęe]|warsztat|akcj|p[óo][łl]kol)|p[óo][łl]koloni\w* zimow$re$),
      ('halloween', 's', null::text[], array[10, 11]::int[], $re$halloween|helo[łl]in|noc\w* (duch[óo]w|potwor[óo]w|strach[óo]w|wied[źz]m)|dyniobrani|dyniow\w* (festiwal|piknik|warsztat)$re$),
      ('andrzejki', 's', null::text[], array[11, 12]::int[], $re$andrzejk|wr[óo][żz]b|lani\w* wosku$re$),
      ('boze-narodzenie', 's', null::text[], array[11, 12, 1]::int[], $re$bo[żz]onarodzen|wigili|jase[łl]k|\mszopk|betlejem|[śs]wi[ąa]teczn|gwiazdk|christmas|\mxmas|choink|\madwent|\madvent|op[łl]at(ek|k)|kol[ęe]dowan$re$),
      ('noc-muzeow', 's', null::text[], array[5, 6]::int[], $re$noc\w* muze[óo]w$re$),
      ('dni-miasta', 's', null::text[], null::int[], $re$dni (miasta|gminy|wsi|osiedla|powiatu|ziemi)|[śs]wi[ęe]t\w* (miasta|gminy|wsi|ziemi)|urodzin\w* miasta$re$),
      ('swieto-niepodleglosci', 's', null::text[], array[10, 11]::int[], $re$niepodleg[łl]|11 listopada|\m11\.11\M$re$);

  for r in select * from hashtag_rule order by slug loop
    insert into public.event_tags (event_id, tag_id)
    select s.id, t.id
    from hashtag_source s
    join public.tags t on t.slug = r.slug
    where (case r.scope when 'f' then s.full_text else s.short_text end) ~ r.pattern
      and (r.exclude_categories is null or s.category_slug is null or s.category_slug <> all(r.exclude_categories))
      and (r.months is null or s.start_month = any(r.months))
      and not exists (select 1 from public.event_tags et where et.event_id = s.id and et.tag_id = t.id);
    get diagnostics added = row_count;
    total := total + added;
    if added > 0 then per_tag := per_tag || r.slug || ' ' || added || ', '; end if;
  end loop;

  -- Post-check ---------------------------------------------------------------------------------
  if (select count(*) from public.tags where slug = any(array['dla-maluchow', 'dla-studentow', 'dla-doroslych', 'dla-singli', 'ferie-zimowe', 'walentynki', 'dzien-kobiet', 'wielkanoc', 'noc-muzeow', 'dzien-matki', 'dzien-dziecka', 'dzien-ojca', 'wakacje', 'dni-miasta', 'halloween', 'swieto-niepodleglosci', 'andrzejki', 'boze-narodzenie', 'blues', 'muzyka-filmowa', 'szanty', 'muzyka-na-zywo', 'kuchnia-regionalna', 'degustacje', 'rekodzielo', 'folklor', 'historia', 'rekonstrukcje', 'ksiazki', 'fotografia', 'taniec', 'moda', 'nauka', 'technologia', 'ekologia', 'zwierzeta', 'podroze', 'gaming', 'fantastyka', 'anime', 'motocykle', 'aktywnie', 'na-wodzie', 'zwiedzanie', 'dni-otwarte', 'gry-terenowe', 'edukacyjne', 'relaks', 'zdrowie', 'networking', 'kameralne', 'lokalne', 'integracyjne', 'cykliczne', 'zapisy', 'bez-barier']::text[])) <> 56 then
    raise exception 'new tags missing after insert';
  end if;
  if total = 0 then
    raise exception 'no event matched any rule; the text cleaning or regex flavour differs from the dry run, stop and review';
  end if;

  raise notice 'hashtags expansion: PASS (56 tags, % event tags) %', total, rtrim(per_tag, ', ');
end $hashtags$;
