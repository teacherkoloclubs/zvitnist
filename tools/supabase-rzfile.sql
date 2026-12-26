-- «Rozetka за посиланням» для «Постачання та замовлення» (9119): товари з посилання Prom, своя націнка, власне посилання для Rozetka.
-- Запускається разом із tools/supabase-feeds.sql (кнопка «Скопіювати SQL» копіює обидва). Повторний запуск безпечний.
--
-- Як працює: щогодини з 7:00 до 23:00 сервер читає файл експорту Prom (YML), бере товари в наявності, додає націнку й складає файл для Rozetka.
-- Файл відкритий за посиланням із випадковим ключем: у ньому лише те, що побачить покупець. Закупівельних цін, постачальників і посилання Prom там немає.
-- Адреси Prom лежать у таблиці без прав для сайту: записати їх може лише власник даних, прочитати назад не можна.
-- Якщо Prom раптом віддав менше половини товарів або не відповідає, діє попередній файл. Якщо даних немає понад 3 доби, товари у файлі стають «немає в наявності».

create table if not exists public.zv_rf (
  owner uuid primary key references auth.users(id) on delete cascade,
  url text not null,
  url2 text,                       -- той самий експорт російською
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  want boolean not null default true,
  stage int not null default 1,    -- 1 — товари, 2 — російські тексти, 3 — файл для Rozetka
  go_at timestamptz default now(),
  asked timestamptz not null default now(),
  tries int not null default 0,
  gen int not null default 0,
  ok_at timestamptz, ru_at timestamptz, wait_at timestamptz,
  n int, tot int, ru_n int,
  low boolean not null default false, force boolean not null default false,
  err text
);
-- налаштування окремо, щоб їх можна було зберегти, поки сервер читає файл
create table if not exists public.zv_rf_cfg (
  owner uuid primary key references auth.users(id) on delete cascade,
  cfg jsonb not null default '{}'::jsonb,   -- {m, rnd, low, old, ven, qty, dup, live, cats:{id:{off, m, rz, rn}}, par:{id:{назва:назва Rozetka}}}
  fl jsonb not null default '{}'::jsonb,    -- код → найменша ціна, за якої ще є заробіток (рахує програма); у файл не потрапляє
  dirty boolean not null default false
);
create table if not exists public.zv_rf_cat (owner uuid not null references auth.users(id) on delete cascade, id text not null, name text, primary key (owner, id));
create table if not exists public.zv_rf_item (
  owner uuid not null references auth.users(id) on delete cascade, id text not null, gen int not null, h text,
  k text, code text, name text, vendor text, cat text, price numeric, old numeric, qty numeric, pics text[], par jsonb, ds text, nr text, dr text,
  seen timestamptz not null default now(),
  dup boolean,                     -- уже був на Rozetka до цього посилання
  outed boolean not null default false,  -- Rozetka його вже отримувала: далі передаємо й тоді, коли його немає
  p numeric, up boolean, why text,
  primary key (owner, id)
);
create index if not exists zv_rf_item_k on public.zv_rf_item(owner, k);
create table if not exists public.zv_rf_out (owner uuid primary key references auth.users(id) on delete cascade, x text not null, n int, off_n int, size bigint, at timestamptz not null default now(), upd timestamptz not null default now());
alter table public.zv_rf enable row level security; alter table public.zv_rf_cfg enable row level security; alter table public.zv_rf_cat enable row level security; alter table public.zv_rf_item enable row level security; alter table public.zv_rf_out enable row level security;
revoke all on public.zv_rf, public.zv_rf_cfg, public.zv_rf_cat, public.zv_rf_item, public.zv_rf_out from anon, authenticated;

-- код без пробілів і з однаковими літерами-двійниками, як prKey у програмі
create or replace function public.zv_rf_k_(p text) returns text language sql immutable set search_path = '' as $$ select translate(regexp_replace(lower(coalesce(p, '')), '\s+', '', 'g'), 'авсенікмортху', 'abcehikmoptxy') $$;
create or replace function public.zv_rf_num_(p text) returns numeric language sql immutable set search_path = '' as $$ select case when p ~ '^-?\d{1,9}(\.\d+)?$' then p::numeric end $$;
create or replace function public.zv_rf_e_(p text) returns text language sql immutable set search_path = '' as $$ select replace(replace(replace(replace(regexp_replace(coalesce(p, ''), '[\x01-\x08\x0b\x0c\x0e-\x1f]', '', 'g'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;') $$;
-- опис: проста розмітка без посилань, картинок, скриптів і стилів
create or replace function public.zv_rf_d_(p text, p_tag text) returns text
language plpgsql immutable set search_path = '' as $$
declare r text := split_part(split_part(p, '<' || p_tag || '>', 2), '</' || p_tag || '>', 1);
begin
  if r like '%<![CDATA[%' then r := replace(replace(r, '<![CDATA[', ''), ']]>', '');
  else r := replace(replace(replace(replace(replace(r, '&quot;', '"'), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&'); end if;
  r := regexp_replace(r, '<{1,1}?(script|style|iframe|object|video|form)\M[^>]*>.*?</\1>', ' ', 'gi');
  r := regexp_replace(r, '<!--.*?-->', ' ', 'g');
  r := regexp_replace(r, '</?(a|img|span|font|div|section|article|input|button|iframe|script|style|link|meta|object|video|form)\M[^>]*>', ' ', 'gi');
  r := regexp_replace(r, '<(\w+)\s[^>]*>', '<\1>', 'g');
  r := regexp_replace(r, '(https?://|www\.)[^\s<"]+', '', 'gi');
  return left(trim(regexp_replace(regexp_replace(replace(r, ']]>', ''), '[\x01-\x1f]|&nbsp;', ' ', 'g'), '\s+', ' ', 'g')), 49000);
end $$;

-- прочитати файл Prom. Повертає кількість товарів у файлі й у наявності
create or replace function public.zv_rf_read_(p_owner uuid, p_lang text, p_gen int, p_was int, p_t text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare hd text; tot int; k int; ru int; two boolean;
begin
  if position('<offer ' in p_t) = 0 then raise exception 'у файлі немає товарів. Потрібне посилання на експорт у форматі YML. Початок файлу: %', left(regexp_replace(p_t, '\s+', ' ', 'g'), 100); end if;
  hd := split_part(p_t, '<offer ', 1);
  drop table if exists pg_temp.zv_rf_x;
  create temp table zv_rf_x on commit drop as select regexp_replace(substring(s from '^[^>]*?\mid="([^"]+)"'), '[^A-Za-z0-9]', '', 'g') id, s, split_part(s, '>', 1) !~ 'available="(false)?"' av from (select split_part(q, '</offer>', 1) s, ord from string_to_table(p_t, '<offer ') with ordinality u(q, ord)) z where ord > 1;
  delete from pg_temp.zv_rf_x where coalesce(id, '') = ''; select count(*) into tot from pg_temp.zv_rf_x;
  delete from pg_temp.zv_rf_x where not av or coalesce(public.zv_fd_n_(coalesce(nullif(public.zv_fd_t_(s, 'stock_quantity'), ''), nullif(public.zv_fd_t_(s, 'quantity_in_stock'), ''), public.zv_fd_t_(s, 'quantity'))), 1) <= 0;
  select count(*) into k from pg_temp.zv_rf_x;
  if k = 0 then raise exception 'у файлі % товарів, але жодного в наявності', tot; end if;
  if p_lang = 'r' then
    update public.zv_rf_item i set nr = nullif(left(public.zv_fd_t_(f.s, 'name'), 250), ''), dr = nullif(public.zv_rf_d_(f.s, 'description'), '') from pg_temp.zv_rf_x f where i.owner = p_owner and i.id = f.id;
    get diagnostics k = row_count; drop table pg_temp.zv_rf_x;
    if k = 0 then raise exception 'номери товарів не збігаються з українським файлом'; end if;
    return jsonb_build_object('tot', tot, 'n', k);
  end if;
  if p_was > 20 and k < p_was * 0.5 then raise exception '%', format('Prom віддав лише %s товарів у наявності, а минулого разу було %s. Файл для Rozetka не змінено. Якщо це правильно, натисніть «Оновити зараз».', k, p_was) using errcode = 'ZF002'; end if;
  select bool_or(position('<name_ua>' in s) > 0), count(*) filter (where position('<name_ua>' in s) = 0 and public.zv_fd_t_(s, 'name') ~* '[ыэъё]') into two, ru from pg_temp.zv_rf_x;
  if ru > 5 and ru > k * 0.15 then raise exception 'перше посилання віддає товари російською. Виберіть у Prom українську мову експорту, а російське посилання вставте в друге поле.'; end if;
  insert into public.zv_rf_cat as c (owner, id, name) select distinct on (m[1]) p_owner, m[1], left(public.zv_fd_t_('<c>' || m[2] || '</c>', 'c'), 200) from regexp_matches(hd, '<category\s(?:[^>]*\s)?id="([^"]+)"[^>]*>([^<]*)', 'g') m on conflict (owner, id) do update set name = excluded.name;
  insert into public.zv_rf_item as t (owner, id, gen, h, k, code, name, vendor, cat, price, old, qty, pics, par, ds, nr, dr)
    select distinct on (x.id) p_owner, x.id, p_gen, md5(x.s), public.zv_rf_k_(x.code), x.code, left(x.nm, 250), nullif(public.zv_fd_t_(x.s, 'vendor'), ''), public.zv_fd_t_(x.s, 'categoryId'), public.zv_fd_n_(public.zv_fd_t_(x.s, 'price')), public.zv_fd_n_(coalesce(nullif(public.zv_fd_t_(x.s, 'oldprice'), ''), public.zv_fd_t_(x.s, 'price_old'))),
      public.zv_fd_n_(coalesce(nullif(public.zv_fd_t_(x.s, 'stock_quantity'), ''), nullif(public.zv_fd_t_(x.s, 'quantity_in_stock'), ''), public.zv_fd_t_(x.s, 'quantity'))),
      (select array_agg(z.u order by z.o) from (select replace(trim(m[1]), '&amp;', '&') u, o from regexp_matches(x.s, '<picture>([^<]*)</picture>', 'g') with ordinality q(m, o)) z where z.u ~ '^https://[!-~]+$' and z.o <= 15),
      (select coalesce(jsonb_agg(jsonb_build_array(z.n, z.u, z.v) order by z.o), '[]'::jsonb) from (select public.zv_fd_t_('<c>' || substring(m[1] from 'name="([^"]*)"') || '</c>', 'c') n, coalesce(public.zv_fd_t_('<c>' || substring(m[1] from 'unit="([^"]*)"') || '</c>', 'c'), '') u, left(public.zv_fd_t_('<c>' || m[2] || '</c>', 'c'), 480) v, o from regexp_matches(x.s || case when x.ctr <> '' and x.s !~* 'name="Країна' then '<param name="Країна-виробник товару">' || x.ctr || '</param>' else '' end, '<param\s([^>]*)>([^<]*(?:<!\[CDATA\[[^\]]*\]\]>)?[^<]*)</param>', 'g') with ordinality q(m, o)) z where z.n <> '' and z.v <> '' and z.n !~* 'постачальн|закупів|закупоч|поставщик'),
      coalesce(nullif(public.zv_rf_d_(x.s, 'description_ua'), ''), public.zv_rf_d_(x.s, 'description')),
      case when two then nullif(left(public.zv_fd_t_(x.s, 'name'), 250), '') end, case when two then nullif(public.zv_rf_d_(x.s, 'description'), '') end
    from (select f.id, f.s, coalesce(nullif(public.zv_fd_t_(f.s, 'vendorCode'), ''), public.zv_fd_t_(f.s, 'article')) code, coalesce(nullif(public.zv_fd_t_(f.s, 'name_ua'), ''), public.zv_fd_t_(f.s, 'name')) nm, coalesce(nullif(split_part(split_part(f.s, '<country_of_origin>', 2), '</country_of_origin>', 1), ''), split_part(split_part(f.s, '<country>', 2), '</country>', 1)) ctr
      from pg_temp.zv_rf_x f where not exists (select 1 from public.zv_rf_item i where i.owner = p_owner and i.id = f.id and i.h = md5(f.s))) x
    on conflict (owner, id) do update set gen = excluded.gen, h = excluded.h, k = excluded.k, code = excluded.code, name = excluded.name, vendor = excluded.vendor, cat = excluded.cat, price = excluded.price, old = excluded.old, qty = excluded.qty, pics = excluded.pics, par = excluded.par, ds = excluded.ds, nr = coalesce(excluded.nr, t.nr), dr = coalesce(excluded.dr, t.dr), seen = now();
  update public.zv_rf_item i set gen = p_gen, seen = now() from pg_temp.zv_rf_x f where i.owner = p_owner and i.id = f.id and i.gen <> p_gen;
  drop table pg_temp.zv_rf_x;
  return jsonb_build_object('tot', tot, 'n', k);
end $$;

-- ціни й причини, а потім сам файл
create or replace function public.zv_rf_build_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_rf; c jsonb; f jsonb; rz text; b text; ct text; k int; offn int; live boolean; m0 numeric; rnd text; o text;
begin
  select * into v from public.zv_rf z where z.owner = p_owner;
  insert into public.zv_rf_cfg(owner) values (p_owner) on conflict do nothing;
  update public.zv_rf_cfg g set dirty = false where g.owner = p_owner returning g.cfg, g.fl into c, f;
  live := coalesce((c ->> 'live') = '1', false); m0 := coalesce(public.zv_rf_num_(c ->> 'm'), 0); rnd := coalesce(c ->> 'rnd', '1');
  select d.body::jsonb ->> 'rows' into rz from public.zv_data d where d.owner = p_owner and d.app = 'z9119-tariff' and d.key = 'Комісії/rozetka';
  -- «вже на Rozetka» вирішується один раз: після підключення наші товари теж з’являться в її переліку
  if rz is not null then
    create temp table if not exists zv_rf_dk (k text primary key) on commit drop; truncate pg_temp.zv_rf_dk;
    insert into pg_temp.zv_rf_dk select distinct a from (select public.zv_rf_k_(split_part(l, E'\t', j)) a from string_to_table(rz, E'\n') l, generate_series(1, 2) j) q where a <> '' on conflict do nothing;
    update public.zv_rf_item i set dup = exists (select 1 from pg_temp.zv_rf_dk d where d.k = i.k) where i.owner = p_owner and not i.outed and (not live or i.dup is null);
  end if;
  update public.zv_rf_item i set p = q.p, up = q.up, why = q.why from (
    select y.id, coalesce(y.upn, false) up, case when y.p1 > 0 then case rnd when '5' then ceil(y.p1 / 5) * 5 when '10' then ceil(y.p1 / 10) * 10 when '9' then ceil((y.p1 + 1) / 10) * 10 - 1 else y.p1 end end p,
      case when y.gen <> v.gen then 'gone' when y.off then 'cat' when y.dup and coalesce(c ->> 'dup', 'skip') = 'skip' then 'dup' when coalesce(y.price, 0) <= 0 then 'price' when y.name = '' or y.name is null then 'name' when y.pics is null then 'pic'
        when coalesce(y.vendor, nullif(c ->> 'ven', '')) is null then 'ven' when length(regexp_replace(coalesce(y.ds, ''), '<[^>]*>', '', 'g')) < 20 then 'desc' when jsonb_array_length(y.par) = 0 then 'par' when y.fmin > y.p0 and (coalesce(c ->> 'low', 'up') = 'skip' or (coalesce(c ->> 'low', 'up') = 'up' and y.fmin > y.p0 * 1.5)) then 'min' end why
    from (select t.*, z.p0, z.fmin, z.off, z.fmin > z.p0 and z.fmin <= z.p0 * 1.5 and coalesce(c ->> 'low', 'up') = 'up' upn, case when z.fmin > z.p0 and z.fmin <= z.p0 * 1.5 and coalesce(c ->> 'low', 'up') = 'up' then ceil(z.fmin) else z.p0 end p1
      from public.zv_rf_item t cross join lateral (select ceil(round(t.price * (1 + coalesce(public.zv_rf_num_(c #>> array['cats', t.cat, 'm']), m0) / 100), 2)) p0, public.zv_rf_num_(f ->> t.k) fmin, coalesce(c #>> array['cats', t.cat, 'off'], '') = '1' off) z where t.owner = p_owner) y) q
    where i.owner = p_owner and i.id = q.id and (i.p is distinct from q.p or i.up is distinct from q.up or i.why is distinct from q.why);
  if live then update public.zv_rf_item i set outed = true where i.owner = p_owner and i.why is null and not i.outed; end if;
  delete from public.zv_rf_item i where i.owner = p_owner and i.gen <> v.gen and i.seen < now() - interval '60 days';
  select string_agg('<category id="' || public.zv_rf_e_(q.id) || '"' || case when coalesce(c #>> array['cats', q.id, 'rz'], '') ~ '^\d+$' then ' rz_id="' || (c #>> array['cats', q.id, 'rz']) || '"' else '' end || '>' || public.zv_rf_e_(coalesce(nullif(c #>> array['cats', q.id, 'rn'], ''), a.name, q.id)) || '</category>', '' order by q.id) into ct
    from (select distinct i.cat id from public.zv_rf_item i where i.owner = p_owner and (i.why is null or (i.outed and i.p > 0 and i.seen > now() - interval '30 days'))) q left join public.zv_rf_cat a on a.owner = p_owner and a.id = q.id;
  select count(*) filter (where q.ok), count(*) filter (where not q.ok), string_agg('<offer id="' || q.id || '" available="' || q.ok || '"><price>' || trim_scale(q.p) || '</price>' || case when q.po > q.p then '<price_old>' || trim_scale(q.po) || '</price_old>' else '' end || '<currencyId>UAH</currencyId><categoryId>' || public.zv_rf_e_(q.cat) || '</categoryId>'
      || (select string_agg('<picture>' || public.zv_rf_e_(u) || '</picture>', '' order by o2) from unnest(q.pics) with ordinality w(u, o2)) || '<vendor>' || public.zv_rf_e_(coalesce(q.vendor, c ->> 'ven')) || '</vendor><article>' || public.zv_rf_e_(coalesce(nullif(q.code, ''), q.id)) || '</article><stock_quantity>' || case when q.ok then greatest(1, floor(coalesce(q.qty, public.zv_rf_num_(c ->> 'qty'), 10))) else 0 end || '</stock_quantity>'
      || '<name>' || public.zv_rf_e_(coalesce(q.nr, q.name) || q.sfx) || '</name><name_ua>' || public.zv_rf_e_(q.name || q.sfx) || '</name_ua><description><![CDATA[' || coalesce(q.dr, q.ds) || ']]></description><description_ua><![CDATA[' || q.ds || ']]></description_ua>'
      || coalesce((select string_agg('<param name="' || public.zv_rf_e_(w.n) || '">' || public.zv_rf_e_(w.v || case when w.u <> '' then ' ' || w.u else '' end) || '</param>', '' order by w.o3) from (select coalesce(nullif(c #>> array['par', q.cat, a ->> 0], ''), a ->> 0) n, a ->> 1 u, a ->> 2 v, o3 from jsonb_array_elements(q.par) with ordinality e(a, o3)) w where w.n <> '-'), '') || '</offer>', E'\n' order by q.id)
    into k, offn, b from (select i.*, i.why is null ok, case when c ->> 'old' = '0' then null else ceil(i.old * i.p / nullif(i.price, 0)) end po, case when count(*) over (partition by lower(i.name)) > 1 then ' (' || coalesce(nullif(i.code, ''), i.id) || ')' else '' end sfx from public.zv_rf_item i where i.owner = p_owner and (i.why is null or (i.outed and i.p > 0 and i.seen > now() - interval '30 days' and i.pics is not null))) q;
  o := '<shop><name>9119</name><company>9119</company><currencies><currency id="UAH" rate="1"/></currencies><categories>' || coalesce(ct, '') || E'</categories><offers>\n' || coalesce(b, '') || E'\n</offers></shop></yml_catalog>';
  insert into public.zv_rf_out as t (owner, x, n, off_n, size) values (p_owner, o, k, offn, octet_length(o)) on conflict (owner) do update set x = excluded.x, n = excluded.n, off_n = excluded.off_n, size = excluded.size, at = now(), upd = now() where t.x is distinct from excluded.x;
end $$;

create or replace function public.zv_rf_run() returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_rf; m jsonb; w text; e text;
begin
  select * into v from public.zv_rf f where (f.want and f.go_at > now() - interval '150 seconds') or (not f.want and f.ok_at is not null and exists (select 1 from public.zv_rf_cfg g where g.owner = f.owner and g.dirty)) order by f.want desc, f.go_at limit 1 for update skip locked;
  if not found then return; end if; if not v.want then v.stage := 3; end if;
  begin
    if v.stage = 3 then
      perform public.zv_rf_build_(v.owner); update public.zv_rf f set want = false, go_at = null, stage = 1, tries = 0 where f.owner = v.owner; return;
    end if;
    m := public.zv_rf_read_(v.owner, case v.stage when 1 then 'u' else 'r' end, v.gen + 1, case when v.force then 0 else v.n end, public.zv_fd_get_(case v.stage when 1 then v.url else v.url2 end));
    if v.stage = 1 then
      update public.zv_rf f set gen = v.gen + 1, n = (m ->> 'n')::int, tot = (m ->> 'tot')::int, ok_at = now(), low = false, force = false, err = null, tries = 0, go_at = now(),
        stage = case when v.url2 is not null and (v.ru_at is null or v.ru_at < now() - interval '20 hours' or exists (select 1 from public.zv_rf_item i where i.owner = v.owner and i.gen = v.gen + 1 and i.nr is null)) then 2 else 3 end where f.owner = v.owner;
    else update public.zv_rf f set ru_at = now(), ru_n = (m ->> 'n')::int, stage = 3, tries = 0, go_at = now() where f.owner = v.owner; end if;
  exception when sqlstate 'ZF002' then
    update public.zv_rf f set want = false, stage = 1, low = true, go_at = null, tries = 0, err = sqlerrm where f.owner = v.owner;
  when others then
    get stacked diagnostics w = pg_exception_hint; e := replace(replace(case when sqlerrm ~ 'Перевірка безпеки' then 'Prom не віддає файл автоматичним запитам: замість нього показує сторінку «Перевірка безпеки».' else sqlerrm end, 'сайт постачальника', 'Prom'), v.url, '…');
    e := left(case v.stage when 2 then 'Російська версія: ' when 3 then 'Не вдалося скласти файл для Rozetka: ' else '' end || e, 500);
    -- без російських текстів файл усе одно складається: Rozetka перекладе сама
    if v.stage = 2 and (sqlstate = 'ZF001' or v.tries >= 2) then update public.zv_rf f set stage = 3, tries = 0, go_at = now(), ru_at = now(), err = e where f.owner = v.owner;
    elsif sqlstate = 'ZF001' then update public.zv_rf f set want = false, stage = 1, tries = 0, go_at = null, wait_at = now() + make_interval(secs => w::int), err = e where f.owner = v.owner;
    else if v.stage = 3 then update public.zv_rf_cfg g set dirty = false where g.owner = v.owner; end if;
      update public.zv_rf f set tries = f.tries + 1, want = f.tries < 2 and v.want, stage = case when f.tries < 2 then v.stage else 1 end, go_at = null, err = e where f.owner = v.owner; end if;
  end;
end $$;

create or replace function public.zv_rf_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.zv_rf set want = true, stage = 1, tries = 0, asked = now(), go_at = now() where not want and not low and extract(hour from now() at time zone 'Europe/Kyiv') between 7 and 22 and asked < now() - interval '55 minutes' and (wait_at is null or wait_at < now());
  update public.zv_rf set tries = tries + 1, want = tries < 1, stage = 1, go_at = null, err = 'Сервер не впорався з файлом Prom: він завеликий або Prom довго не відповідає. Експортуйте лише ті групи, які йдуть на Rozetka.' where want and go_at < now() - interval '6 minutes';
  update public.zv_rf set go_at = now() where want and go_at is null;
end $$;

-- файл для Rozetka: відкривається без входу, лише з правильним ключем
do $$ begin create domain public."*/*" as bytea; exception when duplicate_object then null; end $$;
create or replace function public.zv_rf_xml(k text) returns public."*/*"
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $$
declare t text; a timestamptz;
begin
  select o.x, z.ok_at into t, a from public.zv_rf z join public.zv_rf_out o on o.owner = z.owner where z.token = k;
  if t is null then raise sqlstate 'PT404' using message = 'not found'; end if;
  if a < now() - interval '3 days' then t := regexp_replace(replace(t, '" available="true"><price>', '" available="false"><price>'), '<stock_quantity>\d+<', '<stock_quantity>0<', 'g'); end if;
  perform set_config('response.headers', '[{"Content-Type": "application/xml; charset=utf-8"}, {"Cache-Control": "no-store"}, {"X-Robots-Tag": "noindex"}]', true);
  return convert_to('<?xml version="1.0" encoding="UTF-8"?>' || E'\n<yml_catalog date="' || to_char(a at time zone 'Europe/Kyiv', 'YYYY-MM-DD HH24:MI') || '">' || t, 'UTF8');
end $$;

-- для програми. Адреси й ключ змінює лише власник даних; p_url null — прибрати все; '' — лишити як є; p_url2 '-' — без російської версії
create or replace function public.zv_rf_save(p_url text, p_url2 text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); u text := trim(coalesce(p_url, '')); u2 text := trim(coalesce(p_url2, '')); re constant text := '^https?://[^\s<>"]+$';
begin
  if me is null or not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'z9119') then raise exception 'Посилання може зберегти лише власник даних'; end if;
  if p_url is null then delete from public.zv_rf_out where owner = me; delete from public.zv_rf_item where owner = me; delete from public.zv_rf_cat where owner = me; delete from public.zv_rf where owner = me; update public.zv_rf_cfg set cfg = cfg - 'live' where owner = me; return json_build_object('ok', true); end if;
  if (u <> '' and u !~ re) or (u2 not in ('', '-') and u2 !~ re) then raise exception 'Посилання має починатися з https://'; end if;
  if u = '' then
    update public.zv_rf f set url2 = case u2 when '' then f.url2 when '-' then null else u2 end, ru_at = null, want = true, stage = 1, tries = 0, go_at = now(), asked = now(), err = null, wait_at = null where f.owner = me;
    if not found then raise exception 'Впишіть посилання'; end if;
  else
    insert into public.zv_rf as f (owner, url, url2) values (me, u, case when u2 in ('', '-') then null else u2 end)
      on conflict (owner) do update set url = excluded.url, url2 = case when u2 = '' then f.url2 else excluded.url2 end, ru_at = null, want = true, stage = 1, tries = 0, go_at = now(), asked = now(), err = null, low = false, force = true, wait_at = null;
  end if;
  return json_build_object('ok', true);
end $$;
create or replace function public.zv_rf_token() returns json
language plpgsql security definer set search_path = '' as $$
begin update public.zv_rf set token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') where owner = auth.uid(); if not found then raise exception 'Посилання може змінити лише власник даних'; end if; return json_build_object('ok', true); end $$;
create or replace function public.zv_rf_set(p_owner uuid, p_cfg jsonb, p_fl jsonb) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if pg_column_size(p_cfg) > 500000 or pg_column_size(p_fl) > 3000000 then raise exception 'завеликі налаштування'; end if;
  insert into public.zv_rf_cfg as g (owner, cfg, fl, dirty) values (p_owner, coalesce(p_cfg, '{}'::jsonb), coalesce(p_fl, '{}'::jsonb), true)
    on conflict (owner) do update set cfg = coalesce(p_cfg, g.cfg), fl = coalesce(p_fl, g.fl), dirty = g.dirty or g.cfg is distinct from coalesce(p_cfg, g.cfg) or g.fl is distinct from coalesce(p_fl, g.fl);
  return json_build_object('ok', true);
end $$;
create or replace function public.zv_rf_ask(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  update public.zv_rf f set want = true, stage = 1, tries = 0, asked = now(), err = null, force = f.low, low = false, go_at = now(), wait_at = null where f.owner = p_owner and (not f.want or f.go_at is null);
  return json_build_object('ok', true);
end $$;
create or replace function public.zv_rf_info(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return json_build_object('v', 1, 'cfg', (select g.cfg from public.zv_rf_cfg g where g.owner = p_owner), 'dirty', (select g.dirty from public.zv_rf_cfg g where g.owner = p_owner), 'S', (select json_build_object('host', substring(f.url from '^https?://([^/:?#]+)'), 'two', f.url2 is not null, 'want', f.want, 'stage', f.stage, 'ok_at', f.ok_at, 'n', f.n, 'tot', f.tot, 'ru_n', f.ru_n, 'low', f.low, 'wait_at', case when f.wait_at > now() then f.wait_at end, 'err', f.err, 'key', case when f.owner = auth.uid() then f.token end) from public.zv_rf f where f.owner = p_owner),
    'rzl', exists (select 1 from public.zv_data d where d.owner = p_owner and d.app = 'z9119-tariff' and d.key = 'Комісії/rozetka'), 'O', (select json_build_object('n', o.n, 'off', o.off_n, 'size', o.size, 'at', o.at) from public.zv_rf_out o where o.owner = p_owner));
end $$;
-- перелік товарів: id, код, назва, група, ціна Prom, ціна Rozetka, причина, піднято, фото, характеристик, бренд
create or replace function public.zv_rf_list(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return json_build_object('cats', (select coalesce(json_object_agg(c.id, c.name), '{}'::json) from public.zv_rf_cat c where c.owner = p_owner),
    'rows', (select string_agg(concat_ws(E'\t', i.id, coalesce(i.code, ''), i.name, i.cat, coalesce(trim_scale(i.price)::text, ''), coalesce(trim_scale(i.p)::text, ''), coalesce(i.why, ''), case when i.up then '1' else '' end, coalesce(cardinality(i.pics), 0), jsonb_array_length(i.par), coalesce(i.vendor, '')), E'\n' order by i.name) from public.zv_rf_item i join public.zv_rf z on z.owner = i.owner and z.gen = i.gen where i.owner = p_owner));
end $$;
-- характеристики групи: назва, у скількох товарів, приклади значень
create or replace function public.zv_rf_pars(p_owner uuid, p_cat text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return (select coalesce(json_agg(json_build_array(q.n, q.c, q.v) order by q.c desc, q.n), '[]'::json) from (select a ->> 0 n, count(*) c, (array_agg(distinct left(a ->> 2, 40)))[1:3] v from public.zv_rf_item i join public.zv_rf z on z.owner = i.owner and z.gen = i.gen, jsonb_array_elements(i.par) a where i.owner = p_owner and i.cat = p_cat group by 1) q);
end $$;
-- картка товару з Prom для програми
create or replace function public.zv_rf_card(p_owner uuid, p_id text, p_code text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return (select json_build_object('id', i.id, 'code', i.code, 'name', i.name, 'nr', i.nr, 'vendor', i.vendor, 'cat', i.cat, 'pics', i.pics, 'par', i.par, 'ds', i.ds, 'dr', i.dr, 'seen', i.seen) from public.zv_rf_item i where i.owner = p_owner and (i.id = p_id or (i.k <> '' and i.k = public.zv_rf_k_(p_code))) order by i.id = p_id desc limit 1);
end $$;

revoke all on function public.zv_rf_k_(text), public.zv_rf_num_(text), public.zv_rf_e_(text), public.zv_rf_d_(text, text), public.zv_rf_read_(uuid, text, int, int, text), public.zv_rf_build_(uuid), public.zv_rf_run(), public.zv_rf_tick() from public, anon, authenticated;
revoke all on function public.zv_rf_save(text, text), public.zv_rf_token(), public.zv_rf_set(uuid, jsonb, jsonb), public.zv_rf_ask(uuid), public.zv_rf_info(uuid), public.zv_rf_list(uuid), public.zv_rf_pars(uuid, text), public.zv_rf_card(uuid, text, text), public.zv_rf_xml(text) from public, anon;
grant execute on function public.zv_rf_save(text, text), public.zv_rf_token(), public.zv_rf_set(uuid, jsonb, jsonb), public.zv_rf_ask(uuid), public.zv_rf_info(uuid), public.zv_rf_list(uuid), public.zv_rf_pars(uuid, text), public.zv_rf_card(uuid, text, text) to authenticated;
grant execute on function public.zv_rf_xml(text) to anon, authenticated;

select cron.schedule('zv-rf', '* * * * *', $$select public.zv_rf_tick()$$);
select cron.schedule('zv-rf-run', '* * * * *', $$set statement_timeout = '5min'; select public.zv_rf_run()$$);
notify pgrst, 'reload schema';
