-- «Прайс за посиланням» для «Постачання та замовлення» (9119): прайси постачальників (XML/YML) за постійною адресою у розділ «Прайси».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: раз на добу після 7:00 або за кнопкою «Оновити зараз» сервер завантажує файл постачальника, бере з нього товари в наявності
-- і пише стислий перелік цін у zv_data (app 'z9119-feed', ключ 'Прайс/<постачальник>'). Назви, фото, описи й характеристики лишаються в zv_feed_item,
-- програма бере їх лише для вибраних карток (zv_fd_cards). Друга адреса — той самий прайс російською: з неї беруться тільки назва й опис.
-- Адреси лежать у таблиці zv_feed без прав для сайту (в адресі може бути ключ доступу): записати їх може лише власник даних, прочитати назад через сайт не можна.
-- Якщо у файлі раптом менше половини попередніх товарів, прайс не змінюється, доки людина не натисне «Оновити зараз» ще раз.

create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

create table if not exists public.zv_feed (
  owner uuid not null references auth.users(id) on delete cascade,
  sup text not null,               -- id постачальника в програмі
  url text not null,
  url2 text,                       -- російська версія
  want boolean not null default true,
  stage int not null default 1,    -- 1 — ціни й тексти, 2 — російська версія
  go_at timestamptz,               -- черга дійшла: читає zv_fd_run
  asked timestamptz not null default now(),
  tries int not null default 0,
  gen int not null default 0,
  ok_at timestamptz,
  n int,
  tot int,
  ru_n int,
  low boolean not null default false,   -- файл підозріло малий, чекаємо підтвердження
  force boolean not null default false,
  err text,
  primary key (owner, sup)
);
alter table public.zv_feed add column if not exists wait_at timestamptz;  -- сайт просить не звертатися раніше
create table if not exists public.zv_feed_item (
  owner uuid not null, sup text not null, lang text not null, id text not null, gen int not null,
  h text, x text,                  -- частина XML товару для картки: назва, опис, фото, характеристики
  line text,                       -- рядок прайсу
  primary key (owner, sup, lang, id), foreign key (owner, sup) references public.zv_feed(owner, sup) on delete cascade
);
alter table public.zv_feed enable row level security;
alter table public.zv_feed_item enable row level security;
revoke all on public.zv_feed, public.zv_feed_item from anon, authenticated;

create or replace function public.zv_fd_get_(p_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response; w int;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '110');
  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT', '30');  -- типово розширення чекає на з’єднання лише секунду
  begin
    r := extensions.http(row('GET', p_url, null, null, null)::extensions.http_request);
  exception when character_not_in_repertoire or untranslatable_character then raise exception 'файл не в кодуванні UTF-8';
    when others then
      if sqlerrm ~* 'timed out|timeout|refused|could not connect|couldn.t connect' then raise exception 'сайт постачальника не відповідає серверу (%). Перевірте, чи відкривається посилання у вашому браузері.', left(replace(sqlerrm, p_url, '…'), 120) using errcode = 'ZF001', hint = '86400'; end if;
      raise exception 'не вдалося завантажити файл: %', left(replace(sqlerrm, p_url, '…'), 200); end;
  -- відмова сайту: не повторюємо щохвилини. HINT — скільки секунд чекати (Retry-After, інакше доба для сторінки перевірки і 3 години для решти)
  if r.status in (401, 403, 429, 503) then
    select least(substring(h.value from '^\d{1,7}$')::int, 604800) into w from unnest(r.headers) h where lower(h.field) = 'retry-after' limit 1;
    if r.content ~* 'перевірка безпеки|проверка безопасности|security check|captcha|just a moment' then
      raise exception 'сайт постачальника не віддає файл автоматичним запитам: замість нього показує сторінку «Перевірка безпеки». Попросіть постачальника дозволити автоматичне завантаження цього посилання. Поки що відкрийте посилання в браузері, збережіть файл і завантажте його кнопкою «Оновити прайс».' using errcode = 'ZF001', hint = greatest(coalesce(w, 0), 86400)::text;
    elsif r.status in (429, 503) then
      raise exception 'сайт постачальника зараз не приймає запитів (HTTP %). Сервер сам спробує пізніше.', r.status using errcode = 'ZF001', hint = greatest(coalesce(w, 0), 10800)::text;
    end if;
    raise exception 'сайт постачальника закрив доступ до файлу (HTTP %). Перевірте посилання або ключ у ньому.', r.status using errcode = 'ZF001', hint = '86400';
  end if;
  if r.status <> 200 then raise exception 'сайт постачальника відповів HTTP %', r.status; end if;
  return r.content;
end $$;

-- текст тега: без CDATA, XML-позначок і зайвих пробілів
create or replace function public.zv_fd_t_(p text, p_tag text) returns text
language sql immutable set search_path = '' as $$
  select trim(regexp_replace(replace(replace(replace(replace(replace(replace(replace(split_part(split_part(p, '<' || p_tag || '>', 2), '</' || p_tag || '>', 1),
    '<![CDATA[', ''), ']]>', ''), '&quot;', '"'), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&'), '\s+', ' ', 'g')) $$;
create or replace function public.zv_fd_n_(p text) returns numeric
language sql immutable set search_path = '' as $$ select case when replace(replace(p, ' ', ''), ',', '.') ~ '^\d+(\.\d+)?$' then replace(replace(p, ' ', ''), ',', '.')::numeric end $$;

-- один файл: розібрати на товари й записати ті, що є в наявності. Повертає, скільки товарів у файлі
create or replace function public.zv_fd_read_(p_owner uuid, p_sup text, p_lang text, p_gen int, p_t text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare tag text := case when position('<offer ' in p_t) > 0 then 'offer' when position('<item ' in p_t) > 0 then 'item' end; hd text; cats jsonb; cur jsonb; tot int; bt text; bs text[] := array['personal_price', 'price2', 'purchase_price', 'price_opt', 'opt_price', 'wholesale_price', 'price_drop', 'drop_price', 'dealer_price'];
begin
  if tag is null then raise exception 'у файлі немає товарів. Початок файлу: %', left(regexp_replace(p_t, '\s+', ' ', 'g'), 120); end if;
  hd := split_part(p_t, '<' || tag || ' ', 1);
  if hd ~* 'encoding=["''](?!utf-?8)' then raise exception 'файл не в кодуванні UTF-8'; end if;
  select coalesce(jsonb_object_agg(m[1], left(public.zv_fd_t_('<c>' || m[2] || '</c>', 'c'), 120)), '{}'::jsonb) into cats from regexp_matches(hd, '<category\s(?:[^>]*\s)?id="([^"]+)"[^>]*>([^<]*)', 'g') m;
  select coalesce(jsonb_object_agg(m[1], m[2]), '{}'::jsonb) into cur from regexp_matches(hd, '<currency\s+id="([A-Z]{3})"\s+rate="([\d.]+)"', 'g') m;
  drop table if exists pg_temp.zv_fd_x;
  create temp table zv_fd_x on commit drop as select substring(s from '^[^>]*?\mid="([^"]+)"') id, s, split_part(s, '>', 1) !~ 'available="false"' av from (select split_part(q, '</' || tag || '>', 1) s, ord from string_to_table(p_t, '<' || tag || ' ') with ordinality u(q, ord)) z where ord > 1;
  delete from pg_temp.zv_fd_x where id is null; select count(*) into tot from pg_temp.zv_fd_x;
  if tot = 0 then raise exception 'у файлі немає товарів з номером id'; end if;
  if p_lang = 'u' then
    select b into bt from unnest(bs) with ordinality u(b, o) where exists (select 1 from pg_temp.zv_fd_x where position('<' || b || '>' in s) > 0) order by o limit 1;
  end if;
  insert into public.zv_feed_item as t (owner, sup, lang, id, gen, h, x, line)
    select distinct on (id) p_owner, p_sup, p_lang, id, p_gen, md5(c), c, l from (
      select f.id, regexp_replace(substr(f.s, position('>' in f.s) + 1), '<(price\w*|\w+_price|personal_currency|currencyId|\w*stock_quantity|quantity_in_stock|keywords\w*|url|barcode)>[^<]*(<!\[CDATA\[[^\]]*\]\]>)?</\1>\s*', '', 'g') c,
        case when p_lang = 'u' then concat_ws(E'\t', f.id, public.zv_fd_t_(f.s, 'vendorCode'), public.zv_fd_t_(f.s, 'article'), coalesce(nullif(public.zv_fd_t_(f.s, 'name_ua'), ''), public.zv_fd_t_(f.s, 'name')), public.zv_fd_t_(f.s, 'vendor'),
          coalesce(cats ->> public.zv_fd_t_(f.s, 'categoryId'), ''), coalesce(public.zv_fd_n_(public.zv_fd_t_(f.s, 'price'))::text, ''), coalesce(public.zv_fd_n_(public.zv_fd_t_(f.s, bt))::text, ''), case when bt = 'personal_price' then public.zv_fd_t_(f.s, 'personal_currency') else public.zv_fd_t_(f.s, 'currencyId') end, f.q) end l
        from (select e.*, coalesce(nullif(public.zv_fd_t_(e.s, 'stock_quantity'), ''), public.zv_fd_t_(e.s, 'quantity_in_stock')) q from pg_temp.zv_fd_x e where e.av) f
        where coalesce(public.zv_fd_n_(f.q), 1) > 0 and (p_lang = 'u' or exists (select 1 from public.zv_feed_item i where i.owner = p_owner and i.sup = p_sup and i.lang = 'u' and i.id = f.id))) y
    on conflict (owner, sup, lang, id) do update set gen = excluded.gen, line = excluded.line, h = excluded.h, x = case when t.h = excluded.h then t.x else excluded.x end;
  drop table pg_temp.zv_fd_x;
  return jsonb_build_object('tot', tot, 'cur', cur, 'buyf', bt);
end $$;

-- один крок: файл одного постачальника. Черговість призначає zv_fd_tick; якщо сервер упаде посередині, розклад не повторюватиме спробу по колу
create or replace function public.zv_fd_run() returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_feed; m jsonb; k int; b text; g int; w text;
begin
  select * into v from public.zv_feed f where f.want and f.go_at > now() - interval '150 seconds' order by f.go_at limit 1 for update skip locked;
  if not found then return; end if;
  begin
    g := v.gen + case when v.stage = 1 then 1 else 0 end;
    m := public.zv_fd_read_(v.owner, v.sup, case when v.stage = 1 then 'u' else 'r' end, g, public.zv_fd_get_(case when v.stage = 1 then v.url else v.url2 end));
    if v.stage = 1 then
      select count(*), string_agg(i.line, E'\n' order by i.id) into k, b from public.zv_feed_item i where i.owner = v.owner and i.sup = v.sup and i.lang = 'u' and i.gen = g;
      if k = 0 then raise exception 'у файлі % товарів, але жодного в наявності', m ->> 'tot'; end if;
      if v.n > 20 and k < v.n * 0.5 and not v.force then
        update public.zv_feed f set want = false, go_at = null, low = true, tries = 0, err = format('У файлі лише %s товарів у наявності, а минулого разу було %s. Прайс не змінено. Якщо це правильно, натисніть «Оновити зараз».', k, v.n) where f.owner = v.owner and f.sup = v.sup;
        return;
      end if;
      b := (jsonb_build_object('at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'n', k, 'rows', b) || m)::text;
      insert into public.zv_data(owner, app, key, body, hash, ts, dev) values (v.owner, 'z9119-feed', 'Прайс/' || v.sup, b, md5(b), (extract(epoch from clock_timestamp()) * 1000)::bigint, 'Прайс')
        on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev;
      delete from public.zv_feed_item i where i.owner = v.owner and i.sup = v.sup and i.lang = 'u' and i.gen < g;
      update public.zv_feed f set gen = g, ok_at = now(), n = k, tot = (m ->> 'tot')::int, low = false, force = false, err = null, tries = 0, go_at = null, stage = case when v.url2 is null then 1 else 2 end, want = v.url2 is not null where f.owner = v.owner and f.sup = v.sup;
    else
      delete from public.zv_feed_item i where i.owner = v.owner and i.sup = v.sup and i.lang = 'r' and i.gen < g;
      select count(*) into k from public.zv_feed_item i where i.owner = v.owner and i.sup = v.sup and i.lang = 'r';
      if k = 0 then raise exception 'номери товарів не збігаються з українським файлом'; end if;
      update public.zv_feed f set ru_n = k, want = false, stage = 1, tries = 0, err = null, go_at = null where f.owner = v.owner and f.sup = v.sup;
    end if;
  exception when sqlstate 'ZF001' then
    get stacked diagnostics w = pg_exception_hint;
    update public.zv_feed f set want = false, stage = 1, tries = 0, go_at = null, wait_at = now() + make_interval(secs => w::int), err = left(case when v.stage = 2 then 'Російська версія: ' else '' end || sqlerrm, 500) where f.owner = v.owner and f.sup = v.sup;
  when others then
    -- ще три спроби, потім — завтра або за кнопкою
    update public.zv_feed f set tries = f.tries + 1, want = f.tries < 3, stage = case when f.tries < 3 then f.stage else 1 end, go_at = null, err = left(case when v.stage = 2 then 'Російська версія: ' else '' end || sqlerrm, 400) where f.owner = v.owner and f.sup = v.sup;
  end;
end $$;

create or replace function public.zv_fd_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare k timestamp := now() at time zone 'Europe/Kyiv';
begin
  update public.zv_feed set want = true, stage = 1, tries = 0, asked = now() where not want and not low and extract(hour from k) >= 7 and (ok_at is null or (ok_at at time zone 'Europe/Kyiv')::date < k::date) and asked < now() - interval '3 hours' and (wait_at is null or wait_at < now());
  update public.zv_feed set tries = tries + 1, want = tries < 1, stage = 1, go_at = null, err = 'Сервер не впорався з файлом: він завеликий або сайт постачальника не відповідає.' where want and go_at < now() - interval '6 minutes';
  if not exists (select 1 from public.zv_feed where want and go_at is not null) then
    update public.zv_feed f set go_at = now() from (select owner, sup from public.zv_feed where want order by stage, tries, asked limit 1) q where f.owner = q.owner and f.sup = q.sup;
  end if;
end $$;

-- для програми: зберегти адреси (лише власник даних). p_url null — прибрати посилання; '' — лишити як є; p_url2 '-' — без російської версії
create or replace function public.zv_fd_save(p_sup text, p_url text, p_url2 text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); u text := trim(coalesce(p_url, '')); u2 text := trim(coalesce(p_url2, '')); re constant text := '^https?://[^\s<>"]+$';
begin
  if me is null or not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'z9119') then raise exception 'Посилання може зберегти лише власник даних'; end if;
  if coalesce(p_sup, '') !~ '^[\w-]{1,60}$' then raise exception 'невідомий постачальник'; end if;
  if p_url is null then
    delete from public.zv_feed f where f.owner = me and f.sup = p_sup; delete from public.zv_data d where d.owner = me and d.app = 'z9119-feed' and d.key = 'Прайс/' || p_sup;
    return json_build_object('ok', true);
  end if;
  if (u <> '' and u !~ re) or (u2 not in ('', '-') and u2 !~ re) then raise exception 'Посилання має починатися з https:// або http://'; end if;
  if u = '' then
    update public.zv_feed f set url2 = case u2 when '' then f.url2 when '-' then null else u2 end, want = true, stage = 1, tries = 0, go_at = null, asked = now(), err = null where f.owner = me and f.sup = p_sup;
    if not found then raise exception 'Впишіть посилання'; end if;
  else
    insert into public.zv_feed as f (owner, sup, url, url2) values (me, p_sup, u, case when u2 in ('', '-') then null else u2 end)
      on conflict (owner, sup) do update set url = excluded.url, url2 = case when u2 = '' then f.url2 else excluded.url2 end, want = true, stage = 1, tries = 0, go_at = null, asked = now(), err = null, low = false, force = true, wait_at = null;
  end if;
  return json_build_object('ok', true);
end $$;

create or replace function public.zv_fd_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return json_build_object('v', 4, 'L', (select coalesce(json_agg(json_build_object('sup', f.sup, 'host', substring(f.url from '^https?://([^/:?#]+)'), 'two', f.url2 is not null, 'want', f.want, 'stage', f.stage, 'go', f.go_at is not null, 'ok_at', f.ok_at, 'n', f.n, 'tot', f.tot, 'ru_n', f.ru_n, 'low', f.low, 'wait_at', case when f.wait_at > now() then f.wait_at end, 'err', f.err) order by f.sup), '[]'::json) from public.zv_feed f where f.owner = p_owner));
end $$;

create or replace function public.zv_fd_ask(p_owner uuid, p_sup text) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  update public.zv_feed f set want = true, stage = 1, tries = 0, asked = now(), err = null, force = f.low, low = false, go_at = null, wait_at = null where f.owner = p_owner and f.sup = p_sup and not f.want;
  return json_build_object('ok', true);
end $$;

-- вміст карток: XML товару українською (x) і російською (r)
create or replace function public.zv_fd_cards(p_owner uuid, p_sup text, p_ids text[]) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return (select coalesce(json_agg(json_build_object('id', u.id, 'x', u.x, 'r', r.x)), '[]'::json) from public.zv_feed_item u left join public.zv_feed_item r on r.owner = u.owner and r.sup = u.sup and r.lang = 'r' and r.id = u.id
    where u.owner = p_owner and u.sup = p_sup and u.lang = 'u' and u.id = any(p_ids[1:200]));
end $$;

revoke all on function public.zv_fd_get_(text), public.zv_fd_t_(text, text), public.zv_fd_n_(text), public.zv_fd_read_(uuid, text, text, int, text), public.zv_fd_run(), public.zv_fd_tick() from public, anon, authenticated;
revoke all on function public.zv_fd_save(text, text, text), public.zv_fd_state(uuid), public.zv_fd_ask(uuid, text), public.zv_fd_cards(uuid, text, text[]) from public, anon;
grant execute on function public.zv_fd_save(text, text, text), public.zv_fd_state(uuid), public.zv_fd_ask(uuid, text), public.zv_fd_cards(uuid, text, text[]) to authenticated;

select cron.schedule('zv-feed', '* * * * *', $$select public.zv_fd_tick()$$);
select cron.schedule('zv-feed-run', '* * * * *', $$set statement_timeout = '5min'; select public.zv_fd_run()$$);
-- прайс, який попередня версія не змогла прочитати, одразу пробуємо ще раз
update public.zv_feed set want = true, stage = 1, tries = 0, go_at = null, asked = now(), err = null where ok_at is null and wait_at is null;
