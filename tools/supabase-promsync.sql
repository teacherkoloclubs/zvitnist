-- «Prom автоматично» для «Постачання та замовлення» (9119): ціни й наявність товарів вибраних постачальників оновлюються на Prom через API.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний. Потрібен уже підключений Prom (supabase-prom.sql).
--
-- Як працює: раз на добу сервер читає з Prom перелік ваших товарів (GET /products/list), програма надсилає ціни й наявність за своїми правилами,
-- сервер порівнює і передає лише відмінності (POST /products/edit): ціну, знижку, наявність, залишок і гуртову ціну. Назви, фото, описи, категорії й нові товари він не чіпає.
-- Поки оновлення не ввімкнено в програмі, сервер лише читає й показує, що змінилося б. Якщо раптом треба зняти з наявності понад 30% товарів одного постачальника (наприклад, прийшов неповний прайс), сервер їх не знімає й чекає підтвердження.
-- Для токена Prom потрібне право «Товари: читання та запис».

create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

create table if not exists public.zv_ps (
  owner uuid primary key references auth.users(id) on delete cascade,
  live boolean not null default false,     -- надсилати зміни
  cfg jsonb not null default '{}'::jsonb,
  reading boolean not null default false, cur bigint, gen int not null default 0, rgen int not null default 0, rn int not null default 0, -- читання переліку: з якого id продовжити
  go_at timestamptz, asked timestamptz, tries int not null default 0,
  list_at timestamptz, n int, rows_at timestamptz,
  force boolean not null default false,    -- людина підтвердила масове зняття з наявності
  sent_at timestamptz, sent_n int, wait_at timestamptz, err text
);
create table if not exists public.zv_ps_item (
  owner uuid not null references auth.users(id) on delete cascade, id bigint not null, gen int not null, k text, sku text, name text, cur text,
  p numeric, disc numeric, dend date, pres text, ins boolean, qty numeric, uni boolean, opt numeric, optn numeric, var boolean,
  okp numeric,                             -- ціна зі стрибком, яку людина дозволила
  sent_h text, sent_at timestamptz, err text,
  primary key (owner, id)
);
create index if not exists zv_ps_item_k on public.zv_ps_item(owner, k);
-- чого хоче програма: стара ціна, ціна для покупця, наявність ('!' готово до відправлення, '+' є, число — днів під замовлення, '-' немає), залишок (лише якщо на Prom нуль), гуртова ціна, постачальник
create table if not exists public.zv_ps_want (owner uuid not null references auth.users(id) on delete cascade, k text not null, old numeric, price numeric, av text, qty numeric, opt numeric, optn numeric, s text, primary key (owner, k));
alter table public.zv_ps enable row level security; alter table public.zv_ps_item enable row level security; alter table public.zv_ps_want enable row level security;
revoke all on public.zv_ps, public.zv_ps_item, public.zv_ps_want from anon, authenticated;

-- код без пробілів і з однаковими літерами-двійниками, як prKey у програмі
create or replace function public.zv_ps_k_(p text) returns text language sql immutable set search_path = '' as $$ select translate(regexp_replace(lower(coalesce(p, '')), '\s+', '', 'g'), 'авсенікмортху', 'abcehikmoptxy') $$;
create or replace function public.zv_ps_n_(p text) returns numeric language sql immutable set search_path = '' as $$ select case when replace(p, ',', '.') ~ '^\d{1,9}(\.\d+)?$' then replace(p, ',', '.')::numeric end $$;
create or replace function public.zv_ps_d_(p text) returns date language sql immutable set search_path = '' as $$ select case when p ~ '^\d\d\.\d\d\.\d{4}' then to_date(left(p, 10), 'DD.MM.YYYY') when p ~ '^\d{4}-\d\d-\d\d' then to_date(left(p, 10), 'YYYY-MM-DD') end $$;

create or replace function public.zv_ps_api_(p_token text, p_method text, p_path text, p_body text, p_sec int default 30) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response; j jsonb;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', p_sec::text); perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT', '15');
  begin
    r := extensions.http(row(p_method, 'https://my.prom.ua/api/v1' || p_path, array[row('Authorization', 'Bearer ' || p_token)::extensions.http_header, row('X-LANGUAGE', 'uk')::extensions.http_header], case when p_body is null then null else 'application/json' end, p_body)::extensions.http_request);
  exception when others then raise exception 'Prom не відповідає серверу: %', left(replace(sqlerrm, p_token, '…'), 150); end;
  begin j := r.content::jsonb; exception when others then j := null; end;
  if r.status in (401, 403) then raise exception '%', case when p_method = 'POST' then 'токен Prom не має права змінювати товари. У кабінеті Prom дайте токену право «Товари: читання та запис» або створіть новий і впишіть його в «Налаштування» → «Prom».' else 'токен Prom недійсний або не має права читати товари. У кабінеті Prom дайте токену право «Товари: читання та запис».' end using errcode = 'ZP001', hint = '86400'; end if;
  if r.status = 429 then raise exception 'Prom просить робити запити рідше, сервер продовжить пізніше' using errcode = 'ZP001', hint = '1800'; end if;
  if r.status <> 200 or j is null then raise exception 'Prom відповів HTTP %: %', r.status, left(coalesce(j ->> 'message', j ->> 'error', regexp_replace(r.content, '\s+', ' ', 'g'), ''), 200); end if;
  return j;
end $$;

-- відмінності між програмою і Prom. held: 'jump' — ціна змінюється більш як у півтора раза, 'cur' — ціна на Prom не в гривні, 'off' — зникло забагато товарів постачальника
create or replace function public.zv_ps_diff_(p_owner uuid) returns table (id bigint, body jsonb, held text, off boolean, was numeric, now_p numeric, w_av text)
language sql stable security definer set search_path = '' as $$
  select q.id, q.b, q.held, q.goff, q.was, q.price, q.av from (
    select z.id, z.was, z.price, z.av, z.av = '-' and z.pres <> 'not_available' goff, z.sent_h, z.sent_at,
      case when z.av = '-' then case when z.pres <> 'not_available' and not z.force and z.noff > 5 and z.noff > z.non * 0.3 then 'off' end when z.pch and coalesce(z.cur, 'UAH') <> 'UAH' then 'cur' when z.pch and z.was > 0 and (z.price > z.was * 1.5 or z.price < z.was / 1.5) and z.okp is distinct from z.price then 'jump' end held,
      jsonb_build_object('id', z.id)
        || case when z.av = '-' then case when z.pres <> 'not_available' then '{"presence": "not_available"}'::jsonb else '{}'::jsonb end
           else case when z.pch then jsonb_build_object('price', z.old, 'discount', case when z.dsc > 0 then jsonb_build_object('value', z.dsc, 'type', 'amount', 'date_start', to_char(z.d, 'DD.MM.YYYY'), 'date_end', to_char(z.d + 40, 'DD.MM.YYYY')) end) else '{}'::jsonb end
             || case when z.av ~ '^\d+$' then case when z.pres <> 'order' then '{"presence": "order"}'::jsonb else '{}'::jsonb end
                when z.pres <> 'available' or z.ins is distinct from (z.av = '!') then jsonb_build_object('presence', 'available', 'in_stock', z.av = '!') else '{}'::jsonb end
             || case when not z.var and z.qty <= 0 then jsonb_build_object('quantity_in_stock', greatest(1, floor(coalesce(z.wq, 100)))) else '{}'::jsonb end
             || case when z.wopt > 0 and z.uni and (z.opt is distinct from z.wopt or z.optn is distinct from z.woptn) then jsonb_build_object('prices', jsonb_build_array(jsonb_build_object('price', z.wopt, 'minimum_order_quantity', z.woptn))) else '{}'::jsonb end end b
    from (select i.*, w.old, w.price, w.av, w.qty wq, w.opt wopt, w.optn woptn, w.old - w.price dsc, i.p - i.disc was, v.force, count(*) filter (where w.av = '-' and i.pres <> 'not_available') over (partition by w.s) noff, count(*) filter (where i.pres <> 'not_available') over (partition by w.s) non, (now() at time zone 'Europe/Kyiv')::date d,
        abs(i.p - w.old) > 0.009 or abs(i.disc - (w.old - w.price)) > 0.009 or (w.old > w.price and coalesce(i.dend, '2000-01-01') < (now() at time zone 'Europe/Kyiv')::date + 3) pch
      from public.zv_ps v join public.zv_ps_item i on i.owner = v.owner and i.gen = v.gen join public.zv_ps_want w on w.owner = i.owner and w.k = i.k where v.owner = p_owner and i.k <> '' and (w.old is null or (w.old > 0 and w.price > 0))) z) q
  -- те саме вдруге поспіль не надсилаємо: якщо Prom не прийняв частину змін, спробуємо за дві доби
  where q.b <> jsonb_build_object('id', q.id) and not coalesce(q.sent_h = md5(q.b::text) and q.sent_at > now() - interval '2 days', false)
$$;

create or replace function public.zv_ps_read_(p_owner uuid, p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v public.zv_ps; j jsonb; t0 timestamptz := clock_timestamp(); c int; m bigint;
begin
  select * into v from public.zv_ps z where z.owner = p_owner;
  loop
    j := public.zv_ps_api_(p_token, 'GET', '/products/list?limit=100' || case when v.cur is null then '' else '&last_id=' || v.cur end, null) -> 'products';
    if jsonb_typeof(j) is distinct from 'array' then raise exception 'Prom не віддав переліку товарів'; end if;
    select count(*), min((e ->> 'id')::bigint) into c, m from jsonb_array_elements(j) e where e ->> 'id' ~ '^\d+$';
    insert into public.zv_ps_item as t (owner, id, gen, k, sku, name, cur, p, disc, dend, pres, ins, qty, uni, opt, optn, var)
      select distinct on (e ->> 'id') p_owner, (e ->> 'id')::bigint, v.rgen, public.zv_ps_k_(e ->> 'sku'), left(e ->> 'sku', 60), left(coalesce(nullif(e #>> '{name_multilang,uk}', ''), e ->> 'name', ''), 200), nullif(e ->> 'currency', ''), coalesce(public.zv_ps_n_(e ->> 'price'), 0),
        case when jsonb_typeof(e -> 'discount') = 'object' then case when e #>> '{discount,type}' = 'percent' then round(coalesce(public.zv_ps_n_(e ->> 'price'), 0) * coalesce(public.zv_ps_n_(e #>> '{discount,value}'), 0) / 100, 2) else coalesce(public.zv_ps_n_(e #>> '{discount,value}'), 0) end else 0 end,
        public.zv_ps_d_(e #>> '{discount,date_end}'), coalesce(e ->> 'presence', ''), coalesce((e ->> 'in_stock') = 'true', false), case when e ->> 'quantity_in_stock' ~ '^-?\d+(\.\d+)?$' then (e ->> 'quantity_in_stock')::numeric end, coalesce(e ->> 'selling_type', '') in ('universal', 'wholesale'),
        public.zv_ps_n_(e #>> '{prices,0,price}'), public.zv_ps_n_(e #>> '{prices,0,minimum_order_quantity}'), coalesce((e ->> 'is_variation') = 'true', false)
      from jsonb_array_elements(j) e where e ->> 'id' ~ '^\d+$' and coalesce(e ->> 'status', '') not in ('deleted', 'deleted_by_moderator') and coalesce(e ->> 'selling_type', '') <> 'service'
      on conflict (owner, id) do update set gen = excluded.gen, k = excluded.k, sku = excluded.sku, name = excluded.name, cur = excluded.cur, p = excluded.p, disc = excluded.disc, dend = excluded.dend, pres = excluded.pres, ins = excluded.ins, qty = excluded.qty, uni = excluded.uni, opt = excluded.opt, optn = excluded.optn, var = excluded.var;
    v.rn := v.rn + c - case when v.cur is null then 0 else 1 end;
    if c = 0 or (v.cur is not null and m >= v.cur) then  -- last_id у Prom включно: остання сторінка — лише той самий товар
      select count(*) into c from public.zv_ps_item i where i.owner = p_owner and i.gen = v.rgen; if c = 0 then raise exception 'Prom віддав порожній перелік товарів'; end if;
      delete from public.zv_ps_item i where i.owner = p_owner and i.gen <> v.rgen;
      update public.zv_ps z set reading = false, cur = null, gen = v.rgen, n = c, list_at = now(), tries = 0, err = null where z.owner = p_owner; return true;
    end if;
    v.cur := m; update public.zv_ps z set cur = v.cur, rn = v.rn where z.owner = p_owner;
    if clock_timestamp() - t0 > interval '80 seconds' then return false; end if;
    perform pg_sleep(0.2);
  end loop;
end $$;

create or replace function public.zv_ps_send_(p_owner uuid, p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare a jsonb; r jsonb; t0 timestamptz := clock_timestamp(); s int := 0; sz int := 50; bad int := 0;
begin
  loop
    select jsonb_agg(q.body) into a from (select d.body from public.zv_ps_diff_(p_owner) d where d.held is null order by d.off desc, d.id limit sz) q;
    if a is null then update public.zv_ps z set force = false where z.owner = p_owner; exit; end if;
    begin
      r := public.zv_ps_api_(p_token, 'POST', '/products/edit', a::text, 60); bad := 0;
    exception when sqlstate 'ZP001' then raise; when others then
      -- Prom не прийняв пачку: шукаємо винний товар по одному; якщо не приймає підряд — справа не в товарі
      bad := bad + 1; if bad > 4 then raise; end if; if sz > 1 then sz := 1; continue; end if;
      r := jsonb_build_object('processed_ids', '[]'::jsonb, 'errors', jsonb_build_object(a #>> '{0,id}', sqlerrm));
    end;
    -- те, що Prom прийняв, одразу вважаємо поточним станом
    update public.zv_ps_item i set sent_h = md5(e::text), sent_at = now(), err = case when ok.y then null else left(coalesce(r -> 'errors' ->> (e ->> 'id'), 'Prom не прийняв зміну'), 200) end,
      p = case when ok.y and e ? 'price' then (e ->> 'price')::numeric else i.p end, disc = case when ok.y and e ? 'price' then coalesce((e #>> '{discount,value}')::numeric, 0) else i.disc end, dend = case when ok.y and e ? 'price' then public.zv_ps_d_(e #>> '{discount,date_end}') else i.dend end,
      pres = case when ok.y and e ? 'presence' then e ->> 'presence' else i.pres end, ins = case when ok.y and e ? 'in_stock' then (e ->> 'in_stock')::boolean else i.ins end, qty = case when ok.y and e ? 'quantity_in_stock' then (e ->> 'quantity_in_stock')::numeric else i.qty end,
      opt = case when ok.y and e ? 'prices' then (e #>> '{prices,0,price}')::numeric else i.opt end, optn = case when ok.y and e ? 'prices' then (e #>> '{prices,0,minimum_order_quantity}')::numeric else i.optn end
      from jsonb_array_elements(a) e cross join lateral (select coalesce(r -> 'processed_ids' @> (e -> 'id'), false) and not coalesce(r -> 'errors' ? (e ->> 'id'), false) y) ok where i.owner = p_owner and i.id = (e ->> 'id')::bigint;
    s := s + coalesce(jsonb_array_length(r -> 'processed_ids'), 0);
    exit when clock_timestamp() - t0 > interval '80 seconds';
    perform pg_sleep(0.3);
  end loop;
  update public.zv_ps z set err = null, tries = 0, sent_at = case when s > 0 then now() else z.sent_at end, sent_n = case when s > 0 then s else z.sent_n end where z.owner = p_owner;
end $$;

create or replace function public.zv_ps_run() returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_ps; t text; w text;
begin
  select * into v from public.zv_ps z where z.go_at > now() - interval '150 seconds' order by z.go_at limit 1 for update skip locked;
  if not found then return; end if;
  select p.token into t from public.zv_prom p where p.owner = v.owner;
  begin
    if coalesce(t, '') = '' then raise exception 'спершу підключіть Prom у «Налаштування» → «Prom»' using errcode = 'ZP001', hint = '3600'; end if;
    if v.reading then perform public.zv_ps_read_(v.owner, t); else perform public.zv_ps_send_(v.owner, t); end if;
    update public.zv_ps z set go_at = case when z.reading then now() end, tries = 0 where z.owner = v.owner;
  exception when sqlstate 'ZP001' then
    get stacked diagnostics w = pg_exception_hint; update public.zv_ps z set go_at = null, wait_at = now() + make_interval(secs => w::int), err = sqlerrm where z.owner = v.owner;
  when others then update public.zv_ps z set go_at = null, tries = z.tries + 1, wait_at = now() + case when z.tries < 3 then interval '3 minutes' else interval '3 hours' end, err = left(sqlerrm, 400) where z.owner = v.owner;
  end;
end $$;

create or replace function public.zv_ps_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  -- сервер упав посередині: продовжити за кілька хвилин, але не по колу щохвилини
  update public.zv_ps z set go_at = null, tries = z.tries + 1, wait_at = now() + case when z.tries < 3 then interval '3 minutes' else interval '3 hours' end where z.go_at < now() - interval '6 minutes';
  update public.zv_ps z set reading = true, cur = null, rgen = z.gen + 1, rn = 0, asked = now() where not z.reading and z.live and z.list_at < now() - interval '20 hours' and extract(hour from now() at time zone 'Europe/Kyiv') >= 5 and (z.wait_at is null or z.wait_at < now());
  for v in select * from public.zv_ps z where z.go_at is null and (z.wait_at is null or z.wait_at < now()) loop
    if v.reading or (v.live and v.list_at is not null and exists (select 1 from public.zv_ps_diff_(v.owner) d where d.held is null)) then update public.zv_ps z set go_at = now() where z.owner = v.owner; end if;
  end loop;
end $$;

-- для програми. p_rows: рядки «код, стара ціна, ціна, наявність, залишок, гуртова, від скількох, постачальник» через табуляцію; null — не змінювати
create or replace function public.zv_ps_set(p_owner uuid, p_cfg jsonb, p_rows text) returns json
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  insert into public.zv_ps(owner) values (p_owner) on conflict do nothing;
  if p_cfg is not null then if pg_column_size(p_cfg) > 50000 then raise exception 'завеликі налаштування'; end if; update public.zv_ps z set cfg = p_cfg where z.owner = p_owner; end if;
  if p_rows is not null then
    if length(p_rows) > 8000000 then raise exception 'завеликий перелік'; end if;
    delete from public.zv_ps_want w where w.owner = p_owner;
    insert into public.zv_ps_want(owner, k, old, price, av, qty, opt, optn, s) select distinct on (a[1]) p_owner, a[1], public.zv_ps_n_(a[2]), public.zv_ps_n_(a[3]), a[4], public.zv_ps_n_(a[5]), public.zv_ps_n_(a[6]), public.zv_ps_n_(a[7]), left(coalesce(a[8], ''), 60) from (select string_to_array(l, E'\t') a from string_to_table(p_rows, E'\n') l) q where coalesce(a[1], '') <> '' and a[4] ~ '^(-|!|\+|\d{1,3})$';
    get diagnostics n = row_count; update public.zv_ps z set rows_at = now() where z.owner = p_owner;
  end if;
  return json_build_object('ok', true, 'n', n);
end $$;
-- увімкнути чи вимкнути може лише власник даних
create or replace function public.zv_ps_live(p_on boolean) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from public.zv_data d where d.owner = auth.uid() and d.app = 'z9119') then raise exception 'Увімкнути оновлення може лише власник даних'; end if;
  update public.zv_ps z set live = p_on, force = false, wait_at = null, tries = 0, err = null where z.owner = auth.uid(); if not found then raise exception 'спершу прочитайте товари з Prom'; end if;
  return json_build_object('ok', true);
end $$;
-- p_what: 'read' — перечитати товари з Prom, 'off' — дозволити масове зняття з наявності, 'jump' — дозволити різкі зміни цін
create or replace function public.zv_ps_ask(p_owner uuid, p_what text) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  insert into public.zv_ps(owner) values (p_owner) on conflict do nothing;
  if p_what = 'read' then update public.zv_ps z set reading = true, cur = null, rgen = z.gen + 1, rn = 0, asked = now(), go_at = now(), wait_at = null, tries = 0, err = null where z.owner = p_owner and (not z.reading or z.go_at is null);
  elsif p_what = 'off' then update public.zv_ps z set force = true, wait_at = null where z.owner = p_owner;
  elsif p_what = 'jump' then update public.zv_ps_item i set okp = d.now_p from public.zv_ps_diff_(p_owner) d where i.owner = p_owner and i.id = d.id and d.held = 'jump'; end if;
  return json_build_object('ok', true);
end $$;
create or replace function public.zv_ps_info(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return json_build_object('v', 1, 'key', exists (select 1 from public.zv_prom p where p.owner = p_owner and coalesce(p.token, '') <> ''), 'P', (select json_build_object('live', z.live, 'cfg', z.cfg, 'reading', z.reading, 'rn', z.rn, 'go', z.go_at is not null, 'list_at', z.list_at, 'n', z.n, 'rows_at', z.rows_at, 'hold', (select count(*) from public.zv_ps_diff_(p_owner) d where d.held = 'off'), 'jump', (select count(*) from public.zv_ps_diff_(p_owner) d where d.held = 'jump'), 'sent_at', z.sent_at, 'sent_n', z.sent_n, 'wait_at', case when z.wait_at > now() then z.wait_at end, 'err', z.err,
      'on', (select count(*) from public.zv_ps_item i join public.zv_ps_want w on w.owner = i.owner and w.k = i.k where i.owner = p_owner and i.gen = z.gen), 'left', (select count(*) from public.zv_ps_diff_(p_owner) d where d.held is null)) from public.zv_ps z where z.owner = p_owner));
end $$;
-- коди товарів, що є на Prom: програма рахує ціни лише для них
create or replace function public.zv_ps_codes(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return json_build_object('k', (select string_agg(distinct i.k, E'\n') from public.zv_ps_item i join public.zv_ps z on z.owner = i.owner and z.gen = i.gen where i.owner = p_owner and i.k <> ''));
end $$;
-- що зміниться: id, код, назва, було, стане, наявність на Prom, наявність у програмі, притримано, що змінюється, помилка
create or replace function public.zv_ps_list(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return json_build_object('rows', (select string_agg(concat_ws(E'\t', q.id, coalesce(q.sku, ''), regexp_replace(q.name, '\s+', ' ', 'g'), coalesce(trim_scale(q.was)::text, ''), coalesce(trim_scale(q.now_p)::text, ''), q.pres, q.w_av, coalesce(q.held, ''), q.ch, coalesce(q.err, '')), E'\n' order by q.off desc, q.name) from
    (select d.id, i.sku, i.name, d.was, d.now_p, i.pres, d.w_av, d.held, d.off, i.err, (select string_agg(x, ',') from jsonb_object_keys(d.body) x where x not in ('id', 'discount', 'in_stock')) ch from public.zv_ps_diff_(p_owner) d join public.zv_ps_item i on i.owner = p_owner and i.id = d.id
     union all select i.id, i.sku, i.name, i.p - i.disc, null, i.pres, '', 'err', false, i.err, '' from public.zv_ps_item i where i.owner = p_owner and i.err is not null and i.sent_at > now() - interval '2 days' and not exists (select 1 from public.zv_ps_diff_(p_owner) d where d.id = i.id)) q));
end $$;

revoke all on function public.zv_ps_k_(text), public.zv_ps_n_(text), public.zv_ps_d_(text), public.zv_ps_api_(text, text, text, text, int), public.zv_ps_diff_(uuid), public.zv_ps_read_(uuid, text), public.zv_ps_send_(uuid, text), public.zv_ps_run(), public.zv_ps_tick() from public, anon, authenticated;
revoke all on function public.zv_ps_set(uuid, jsonb, text), public.zv_ps_live(boolean), public.zv_ps_ask(uuid, text), public.zv_ps_info(uuid), public.zv_ps_codes(uuid), public.zv_ps_list(uuid) from public, anon;
grant execute on function public.zv_ps_set(uuid, jsonb, text), public.zv_ps_live(boolean), public.zv_ps_ask(uuid, text), public.zv_ps_info(uuid), public.zv_ps_codes(uuid), public.zv_ps_list(uuid) to authenticated;

select cron.schedule('zv-ps', '* * * * *', $$select public.zv_ps_tick()$$);
select cron.schedule('zv-ps-run', '* * * * *', $$set statement_timeout = '5min'; select public.zv_ps_run()$$);
notify pgrst, 'reload schema';
