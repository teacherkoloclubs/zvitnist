-- Prom.ua для «Постачання та замовлення» (9119): нові замовлення з Prom у розділ «Онлайн продажі».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 10 хвилин питає Prom (GET /api/v1/orders/list, замовлення за останні 14 днів,
-- але не раніше дати, з якої ви дозволили забирати) через pg_net і записує стислу відповідь в окремий рядок
-- zv_data (app 'z9119-prom', key 'Prom/замовлення'). Програма читає цей рядок і сама створює замовлення
-- (кожне замовлення Prom лише один раз). Дані замовлень програми сервер не змінює.
-- API-токен Prom лежить у таблиці zv_prom без жодних прав для сайту: прочитати його через сайт не можна,
-- записати може лише власник даних (функція zv_prom_key).

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_prom (
  owner uuid primary key references auth.users(id) on delete cascade,
  token text,
  start date,
  req bigint[] not null default '{}',
  sent_at timestamptz,
  ok_at timestamptz,
  ok_n int,
  err text
);
alter table public.zv_prom enable row level security;
revoke all on public.zv_prom from anon, authenticated;

-- число з рядка Prom («1 200,50 грн» → 1200.50)
create or replace function public.zv_prom_num_(p text) returns numeric
language sql immutable set search_path = '' as $$
  select coalesce(nullif(regexp_replace(replace(coalesce(p, ''), ',', '.'), '[^0-9.]', '', 'g'), '')::numeric, 0)
$$;

-- дата/час Prom → місцевий час Києва 'YYYY-MM-DDTHH:MI'
create or replace function public.zv_prom_dt_(p text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(p, '') = '' then return null; end if;
  return to_char(p::timestamptz at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI');
exception when others then return left(p, 16);
end $$;

-- забрати відповіді Prom і записати замовлення в рядок 'Prom/замовлення'
create or replace function public.zv_prom_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_prom; r record; j jsonb; o jsonb; x jsonb; items jsonb := '{}'; keep bigint[] := '{}';
  errs text; n int := 0; got boolean := false; body text; h text; dp jsonb;
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select * into v from public.zv_prom z where z.owner = p_owner for update;
  if not found or cardinality(v.req) = 0 then return 0; end if;
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-prom' and z.key = 'Prom/замовлення';
  exception when others then items := null; end;
  items := coalesce(items, '{}'::jsonb);
  for i in 1 .. cardinality(v.req) loop
    select h2.status_code, h2.content, h2.timed_out, h2.error_msg into r from net._http_response h2 where h2.id = v.req[i];
    if not found then
      if v.sent_at > now() - interval '10 minutes' then keep := keep || v.req[i]; end if;
      continue;
    end if;
    got := true;
    begin j := r.content::jsonb; exception when others then j := null; end;
    if r.status_code in (401, 403) then
      errs := 'Prom: токен недійсний або не має права читати замовлення'; continue;
    end if;
    if j is null or r.status_code is distinct from 200 or jsonb_typeof(j -> 'orders') is distinct from 'array' then
      errs := coalesce(j ->> 'error', j ->> 'message', r.error_msg,
                       case when r.timed_out then 'Prom не відповів вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end);
      continue;
    end if;
    for o in select * from jsonb_array_elements(j -> 'orders') loop
      if coalesce(o ->> 'id', '') = '' then continue; end if;
      dp := case when jsonb_typeof(o -> 'delivery_provider_data') = 'object' then o -> 'delivery_provider_data' else '{}'::jsonb end;
      x := jsonb_strip_nulls(jsonb_build_object(
        'id', o ->> 'id',
        'd', public.zv_prom_dt_(o ->> 'date_created'),
        'st', nullif(o ->> 'status', ''), 'stn', nullif(o ->> 'status_name', ''),
        'fn', nullif(o ->> 'client_first_name', ''), 'sn', nullif(o ->> 'client_second_name', ''), 'ln', nullif(o ->> 'client_last_name', ''),
        'ph', nullif(o ->> 'phone', ''), 'em', nullif(o ->> 'email', ''),
        'rcp', case when jsonb_typeof(o -> 'delivery_recipient') = 'object' then o -> 'delivery_recipient' end,
        'adr', nullif(o ->> 'delivery_address', ''),
        'dlv', nullif(o -> 'delivery_option' ->> 'name', ''),
        'pv', nullif(dp ->> 'provider', ''), 'ttn', nullif(dp ->> 'declaration_number', ''), 'wh', nullif(dp ->> 'recipient_warehouse_id', ''),
        'pay', nullif(o -> 'payment_option' ->> 'name', ''),
        'pt', nullif(o -> 'payment_data' ->> 'type', ''), 'pst', nullif(o -> 'payment_data' ->> 'status', ''),
        'psd', public.zv_prom_dt_(o -> 'payment_data' ->> 'status_modified'),
        'sum', nullif(public.zv_prom_num_(coalesce(o ->> 'full_price', o ->> 'price')), 0),
        'note', nullif(o ->> 'client_notes', ''), 'src', nullif(o ->> 'source', ''),
        'p', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                 's', nullif(trim(coalesce(p ->> 'sku', '')), ''), 'n', nullif(p ->> 'name', ''), 'e', nullif(p ->> 'external_id', ''),
                 'q', public.zv_prom_num_(p ->> 'quantity'), 'pr', public.zv_prom_num_(p ->> 'price'),
                 't', nullif(public.zv_prom_num_(p ->> 'total_price'), 0), 'u', nullif(p ->> 'measure_unit', '')))), '[]'::jsonb)
              from jsonb_array_elements(case when jsonb_typeof(o -> 'products') = 'array' then o -> 'products' else '[]'::jsonb end) p)));
      items := items || jsonb_build_object(o ->> 'id', x);
      n := n + 1;
    end loop;
  end loop;
  if got then
    -- зберігаємо лише замовлення за останні 45 днів
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items
      from jsonb_each(items) e where coalesce(e.value ->> 'd', '9999') >= to_char(now() - interval '45 days', 'YYYY-MM-DD');
    h := md5(items::text || coalesce(errs, ''));
    body := jsonb_build_object('type', 'z9119-prom', 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'),
                               'start', v.start, 'err', errs, 'items', items)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'z9119-prom', 'Prom/замовлення', body, h, nowms, 'Prom')
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash;
  end if;
  update public.zv_prom z set req = keep,
    ok_at = case when got and errs is null then now() else z.ok_at end,
    ok_n = case when got and errs is null then n else z.ok_n end,
    err = case when got then errs else z.err end
  where z.owner = p_owner;
  return n;
end $$;

-- надіслати запит у Prom; відповідь забирає zv_prom_collect_
create or replace function public.zv_prom_send_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_prom; d date; id bigint;
begin
  select * into v from public.zv_prom z where z.owner = p_owner for update;
  if not found or coalesce(v.token, '') = '' then return 0; end if;
  d := greatest(coalesce(v.start, current_date), (now() at time zone 'Europe/Kyiv')::date - 14);
  id := net.http_get(
    url => 'https://my.prom.ua/api/v1/orders/list?limit=100&date_from=' || to_char(d - 1, 'YYYY-MM-DD') || 'T21:00:00',
    headers => jsonb_build_object('Authorization', 'Bearer ' || v.token, 'Accept', 'application/json', 'X-LANGUAGE', 'uk'),
    timeout_milliseconds => 20000);
  update public.zv_prom z set req = z.req || id, sent_at = now() where z.owner = p_owner;
  return 1;
end $$;

-- для розкладу
create or replace function public.zv_prom_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_prom z where coalesce(z.token, '') <> '' loop
    begin perform public.zv_prom_collect_(o); perform public.zv_prom_send_(o);
    exception when others then update public.zv_prom z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;
create or replace function public.zv_prom_collect_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_prom z where cardinality(z.req) > 0 loop
    begin perform public.zv_prom_collect_(o);
    exception when others then update public.zv_prom z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;

-- для програми: зберегти токен і дату, з якої забирати замовлення (лише власник даних)
create or replace function public.zv_prom_key(p_token text, p_start date) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text := nullif(trim(coalesce(p_token, '')), ''); n int := 0;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'Токен може зберегти лише власник даних'; end if;
  insert into public.zv_prom(owner, token, start, err) values (me, k, coalesce(p_start, current_date), null)
    on conflict (owner) do update set token = case when p_token is null then public.zv_prom.token else excluded.token end,
                                      start = coalesce(p_start, public.zv_prom.start, current_date), err = null;
  if exists (select 1 from public.zv_prom z where z.owner = me and coalesce(z.token, '') <> '') then n := public.zv_prom_send_(me); end if;
  return json_build_object('ok', true, 'sent', n);
end $$;

-- для програми: стан (без токена)
create or replace function public.zv_prom_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_prom;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_prom z where z.owner = p_owner;
  return json_build_object('key', coalesce(v.token, '') <> '', 'start', v.start, 'sent_at', v.sent_at, 'ok_at', v.ok_at, 'ok_n', v.ok_n, 'err', v.err,
    'pending', coalesce(cardinality(v.req), 0), 'cron', exists (select 1 from cron.job j where j.jobname = 'zv-prom-send'));
end $$;

-- для кнопки «Отримати з Prom»: забрати готове і надіслати новий запит (не частіше ніж раз на 20 с)
create or replace function public.zv_prom_refresh(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_prom; got int; n int := 0;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_prom_collect_(p_owner);
  select * into v from public.zv_prom z where z.owner = p_owner;
  if not found or coalesce(v.token, '') = '' then return json_build_object('key', false, 'got', got); end if;
  if v.sent_at is not null and v.sent_at > now() - interval '20 seconds' then return json_build_object('key', true, 'got', got, 'wait', true, 'pending', cardinality(v.req)); end if;
  n := public.zv_prom_send_(p_owner);
  return json_build_object('key', true, 'got', got, 'sent', n, 'pending', (select cardinality(z.req) from public.zv_prom z where z.owner = p_owner));
end $$;

-- для кнопки: забрати відповідь, що вже надійшла
create or replace function public.zv_prom_pull(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_prom_collect_(p_owner);
  return json_build_object('got', got, 'pending', (select coalesce(cardinality(z.req), 0) from public.zv_prom z where z.owner = p_owner),
                           'err', (select z.err from public.zv_prom z where z.owner = p_owner));
end $$;

revoke all on function public.zv_prom_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_prom_send_(uuid) from public, anon, authenticated;
revoke all on function public.zv_prom_tick() from public, anon, authenticated;
revoke all on function public.zv_prom_collect_all() from public, anon, authenticated;
revoke all on function public.zv_prom_key(text, date) from public, anon;
revoke all on function public.zv_prom_state(uuid) from public, anon;
revoke all on function public.zv_prom_refresh(uuid) from public, anon;
revoke all on function public.zv_prom_pull(uuid) from public, anon;
grant execute on function public.zv_prom_key(text, date) to authenticated;
grant execute on function public.zv_prom_state(uuid) to authenticated;
grant execute on function public.zv_prom_refresh(uuid) to authenticated;
grant execute on function public.zv_prom_pull(uuid) to authenticated;

-- розклад: кожні 10 хвилин надіслати запит, через хвилину забрати відповідь
select cron.schedule('zv-prom-send', '*/10 * * * *', $$select public.zv_prom_tick()$$);
select cron.schedule('zv-prom-collect', '1,11,21,31,41,51 * * * *', $$select public.zv_prom_collect_all()$$);
