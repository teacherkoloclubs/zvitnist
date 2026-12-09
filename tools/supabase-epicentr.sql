-- Епіцентр (маркетплейс epicentrm.com.ua) для «Постачання та замовлення» (9119): замовлення в розділ «Онлайн продажі».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 10 хвилин питає Merchant API Епіцентру через pg_net:
--   GET https://merchant-api.epicentrm.com.ua/v4/oms/orders — замовлення, створені за останні 14 днів (але не раніше дати,
--   з якої ви дозволили забирати), і другим запитом — замовлення, змінені за останні 3 дні (статус, ТТН, оплата, склад товарів).
-- Стисла відповідь пишеться в окремий рядок zv_data (app 'z9119-epicentr', key 'Епіцентр/замовлення'). Програма читає цей рядок
-- і сама створює замовлення (кожне лише один раз) та оновлює вже створені. Дані замовлень програми сервер не змінює.
-- Токен Епіцентру (кабінет продавця → «Налаштування компанії» → вкладка «API») лежить у таблиці zv_epic без жодних прав для сайту:
-- прочитати його через сайт не можна, записати може лише власник даних (функція zv_ep_key).

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_epic (
  owner uuid primary key references auth.users(id) on delete cascade,
  token text,
  start date,
  req bigint[] not null default '{}',
  req2 bigint[] not null default '{}',
  sent_at timestamptz,
  ok_at timestamptz,
  ok_n int,
  err text
);
alter table public.zv_epic enable row level security;
revoke all on public.zv_epic from anon, authenticated;

create or replace function public.zv_ep_num_(p text) returns numeric
language sql immutable set search_path = '' as $$
  select coalesce(nullif(regexp_replace(replace(coalesce(p, ''), ',', '.'), '[^0-9.]', '', 'g'), '')::numeric, 0)
$$;

-- дата/час Епіцентру (UTC) → місцевий час Києва 'YYYY-MM-DDTHH:MI'
create or replace function public.zv_ep_dt_(p text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(p, '') = '' then return null; end if;
  return to_char(p::timestamptz at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI');
exception when others then return left(p, 16);
end $$;

-- стисле замовлення для програми (u — коли сервер востаннє бачив замовлення, за ним рядок чиститься)
-- build 68: фіскальний чек, створений на самій платформі (Prom / Rozetka / Епіцентр). Назви полів у відповідях платформ не описані однаково,
-- тож беремо всі прості значення з полів, у назві яких є fiscal / receipt / cheque / prro / check_url тощо (до 12 штук, кожне до 300 символів).
create or replace function public.zv_mk_fisc_(o jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  with recursive t(k, v, hit, lv) as (
    select e.key, e.value, e.key ~* '(fiscal|receipt|cheque|prro|(^|_)rro($|_)|check_?(url|link|id|number|no|num)|^checks?$|чек)', 1
      from jsonb_each(case when jsonb_typeof(o) = 'object' then o else '{}'::jsonb end) e
    union all
    select t.k || '.' || c.key, c.value, t.hit or c.key ~* '(fiscal|receipt|cheque|prro|(^|_)rro($|_)|check_?(url|link|id|number|no|num)|^checks?$|чек)', t.lv + 1
      from t cross join lateral (
        select key, value from jsonb_each(case when jsonb_typeof(t.v) = 'object' then t.v else '{}'::jsonb end)
        union all
        select (i - 1)::text, a.v from jsonb_array_elements(case when jsonb_typeof(t.v) = 'array' then t.v else '[]'::jsonb end) with ordinality a(v, i)
      ) c
      where t.lv < 6 and jsonb_typeof(t.v) in ('object', 'array')
  )
  select jsonb_object_agg(k, val) from (
    select k, left(v #>> '{}', 300) val from t
     where hit and jsonb_typeof(v) in ('string', 'number', 'boolean')
       and coalesce(nullif(trim(v #>> '{}'), ''), 'false') not in ('false', '0', 'null')
     order by k limit 12) q;
$$;
revoke all on function public.zv_mk_fisc_(jsonb) from public, anon, authenticated;

create or replace function public.zv_ep_item_(o jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare a jsonb; sh jsonb; rc jsonb; alt boolean;
begin
  a := case when jsonb_typeof(o -> 'address') = 'object' then o -> 'address' else '{}'::jsonb end;
  sh := case when jsonb_typeof(a -> 'shipment') = 'object' then a -> 'shipment' else '{}'::jsonb end;
  rc := case when jsonb_typeof(a -> 'recipient') = 'object' then a -> 'recipient' else '{}'::jsonb end;
  alt := (a ->> 'isAlternateRecipient') = 'true';
  return jsonb_strip_nulls(jsonb_build_object(
        'id', o ->> 'id', 'n', nullif(o ->> 'number', ''),
        'd', public.zv_ep_dt_(o ->> 'createdAt'), 'm', public.zv_ep_dt_(o ->> 'updatedAt'),
        'u', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'),
        'st', nullif(o ->> 'statusCode', ''),
        'fn', nullif(coalesce(case when alt then rc ->> 'firstName' end, a ->> 'firstName'), ''),
        'ln', nullif(coalesce(case when alt then rc ->> 'lastName' end, a ->> 'lastName'), ''),
        'sn', nullif(coalesce(case when alt then rc ->> 'patronymic' end, a ->> 'patronymic'), ''),
        'ph', nullif(coalesce(case when alt then rc ->> 'phone' end, a ->> 'phone'), ''), 'em', nullif(a ->> 'email', ''),
        'pv', nullif(sh ->> 'provider', ''), 'ttn', coalesce(nullif(sh ->> 'number', ''), nullif(sh ->> 'ttn', ''), nullif(sh ->> 'trackingNumber', ''), nullif(sh ->> 'declarationNumber', ''), nullif(o ->> 'ttn', '')),
        'pay', nullif(sh ->> 'paymentProvider', ''), 'pst', nullif(sh ->> 'paymentStatus', ''),
        'paid', case when (o ->> 'payed') = 'true' then 1 end,
        'sum', nullif(public.zv_ep_num_(o ->> 'subtotal'), 0),
        'note', nullif(o ->> 'comment', ''), 'fz', public.zv_mk_fisc_(o),
        'cxr', case when jsonb_typeof(o -> 'cancel') = 'object' then nullif(coalesce(nullif(o -> 'cancel' ->> 'comment', ''), o -> 'cancel' ->> 'reasonCode'), '') end,
        'p', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                 's', nullif(trim(coalesce(p ->> 'productExternalId', '')), ''), 'e', nullif(trim(coalesce(p ->> 'sku', '')), ''),
                 'n', nullif(p ->> 'title', ''),
                 'q', public.zv_ep_num_(p ->> 'quantity'), 'pr', public.zv_ep_num_(p ->> 'price'),
                 't', nullif(public.zv_ep_num_(p ->> 'subtotal'), 0), 'u', nullif(p ->> 'measure', '')))), '[]'::jsonb)
              from jsonb_array_elements(case when jsonb_typeof(o -> 'items') = 'array' then o -> 'items' else '[]'::jsonb end) p)));
end $$;

-- забрати відповіді Епіцентру і записати замовлення в рядок 'Епіцентр/замовлення'
create or replace function public.zv_ep_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_epic; r record; j jsonb; o jsonb; x jsonb; items jsonb := '{}'; keep bigint[] := '{}'; keep2 bigint[] := '{}';
  errs text; n int := 0; got boolean := false; body text; h text; allr bigint[]; nmain int;
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select * into v from public.zv_epic z where z.owner = p_owner for update;
  if not found or cardinality(v.req) + cardinality(v.req2) = 0 then return 0; end if;
  allr := v.req || v.req2; nmain := cardinality(v.req);
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-epicentr' and z.key = 'Епіцентр/замовлення';
  exception when others then items := null; end;
  items := coalesce(items, '{}'::jsonb);
  for i in 1 .. cardinality(allr) loop
    select h2.status_code, h2.content, h2.timed_out, h2.error_msg into r from net._http_response h2 where h2.id = allr[i];
    if not found then
      if v.sent_at > now() - interval '10 minutes' then
        if i <= nmain then keep := keep || allr[i]; else keep2 := keep2 || allr[i]; end if;
      end if;
      continue;
    end if;
    begin j := r.content::jsonb; exception when others then j := null; end;
    -- помилка запиту «змінені замовлення» не заважає основному
    if i > nmain and (j is null or r.status_code is distinct from 200 or jsonb_typeof(j -> 'items') is distinct from 'array') then continue; end if;
    got := true;
    if r.status_code in (401, 403) then
      errs := 'Епіцентр: токен недійсний або не має доступу до замовлень'; continue;
    end if;
    if j is null or r.status_code is distinct from 200 or jsonb_typeof(j -> 'items') is distinct from 'array' then
      errs := left(coalesce(j ->> 'message', j ->> 'error', j ->> 'detail', r.error_msg,
                       case when r.timed_out then 'Епіцентр не відповів вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end), 300);
      continue;
    end if;
    for o in select * from jsonb_array_elements(j -> 'items') loop
      if coalesce(o ->> 'number', '') = '' then continue; end if;
      x := public.zv_ep_item_(o);
      if x ->> 'd' < to_char(now() - interval '45 days', 'YYYY-MM-DD') and not (items ? (o ->> 'number')) then x := x || jsonb_build_object('old', 1); end if;
      items := items || jsonb_build_object(o ->> 'number', x);
      n := n + 1;
    end loop;
  end loop;
  if got then
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items
      from jsonb_each(items) e where greatest(coalesce(e.value ->> 'd', '9999'), coalesce(e.value ->> 'u', '')) >= to_char(now() - interval '45 days', 'YYYY-MM-DD');
    h := md5(items::text || coalesce(errs, ''));
    body := jsonb_build_object('type', 'z9119-epicentr', 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'),
                               'start', v.start, 'err', errs, 'items', items)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'z9119-epicentr', 'Епіцентр/замовлення', body, h, nowms, 'Епіцентр')
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash;
  end if;
  update public.zv_epic z set req = keep, req2 = keep2,
    ok_at = case when got and errs is null then now() else z.ok_at end,
    ok_n = case when got and errs is null then n else z.ok_n end,
    err = case when got then errs else z.err end
  where z.owner = p_owner;
  return n;
end $$;

-- надіслати запити в Епіцентр; відповіді забирає zv_ep_collect_
create or replace function public.zv_ep_send_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_epic; d date; id bigint; id2 bigint; hd jsonb;
begin
  select * into v from public.zv_epic z where z.owner = p_owner for update;
  if not found or coalesce(v.token, '') = '' then return 0; end if;
  d := greatest(coalesce(v.start, current_date), (now() at time zone 'Europe/Kyiv')::date - 14);
  hd := jsonb_build_object('Authorization', 'Bearer ' || v.token, 'Accept', 'application/json', 'Accept-Language', 'uk');
  -- filter[createdAt][from]=YYYY-MM-DD, sort[]=-createdAt
  id := net.http_get(
    url => 'https://merchant-api.epicentrm.com.ua/v4/oms/orders?filter%5BcreatedAt%5D%5Bfrom%5D=' || to_char(d - 1, 'YYYY-MM-DD') || '&sort%5B%5D=-createdAt&limit=100',
    headers => hd, timeout_milliseconds => 20000);
  -- змінені за останні 3 дні: статуси, ТТН, оплата й товари старіших замовлень
  id2 := net.http_get(
    url => 'https://merchant-api.epicentrm.com.ua/v4/oms/orders?filter%5BupdatedAt%5D%5Bfrom%5D=' || to_char((now() at time zone 'Europe/Kyiv')::date - 3, 'YYYY-MM-DD') || '&sort%5B%5D=-updatedAt&limit=100',
    headers => hd, timeout_milliseconds => 20000);
  update public.zv_epic z set req = z.req || id, req2 = z.req2 || id2, sent_at = now() where z.owner = p_owner;
  return 1;
end $$;

-- для розкладу
create or replace function public.zv_ep_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_epic z where coalesce(z.token, '') <> '' loop
    begin perform public.zv_ep_collect_(o); perform public.zv_ep_send_(o);
    exception when others then update public.zv_epic z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;
create or replace function public.zv_ep_collect_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_epic z where cardinality(z.req) + cardinality(z.req2) > 0 loop
    begin perform public.zv_ep_collect_(o);
    exception when others then update public.zv_epic z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;

-- для програми: зберегти токен і дату, з якої забирати замовлення (лише власник даних; null — не міняти токен, '' — видалити)
create or replace function public.zv_ep_key(p_token text, p_start date) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text := nullif(trim(coalesce(p_token, '')), ''); n int := 0;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'Токен може зберегти лише власник даних'; end if;
  insert into public.zv_epic(owner, token, start, err) values (me, k, coalesce(p_start, current_date), null)
    on conflict (owner) do update set token = case when p_token is null then public.zv_epic.token else excluded.token end,
                                      start = coalesce(p_start, public.zv_epic.start, current_date), err = null;
  if exists (select 1 from public.zv_epic z where z.owner = me and coalesce(z.token, '') <> '') then n := public.zv_ep_send_(me); end if;
  return json_build_object('ok', true, 'sent', n);
end $$;

-- для програми: стан (без токена)
create or replace function public.zv_ep_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_epic;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_epic z where z.owner = p_owner;
  return json_build_object('v', 2, 'key', coalesce(v.token, '') <> '', 'start', v.start, 'sent_at', v.sent_at, 'ok_at', v.ok_at, 'ok_n', v.ok_n, 'err', v.err,
    'pending', coalesce(cardinality(v.req), 0), 'cron', exists (select 1 from cron.job j where j.jobname = 'zv-ep-send'));
end $$;

-- для кнопки «Отримати з Епіцентру»: забрати готове і надіслати новий запит (не частіше ніж раз на 20 с)
create or replace function public.zv_ep_refresh(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_epic; got int; n int := 0;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_ep_collect_(p_owner);
  select * into v from public.zv_epic z where z.owner = p_owner;
  if not found or coalesce(v.token, '') = '' then return json_build_object('key', false, 'got', got); end if;
  if v.sent_at is not null and v.sent_at > now() - interval '20 seconds' then return json_build_object('key', true, 'got', got, 'wait', true, 'pending', cardinality(v.req)); end if;
  n := public.zv_ep_send_(p_owner);
  return json_build_object('key', true, 'got', got, 'sent', n, 'pending', (select cardinality(z.req) from public.zv_epic z where z.owner = p_owner));
end $$;

-- для кнопки: забрати відповідь, що вже надійшла
create or replace function public.zv_ep_pull(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_ep_collect_(p_owner);
  return json_build_object('got', got, 'pending', (select coalesce(cardinality(z.req), 0) from public.zv_epic z where z.owner = p_owner),
                           'err', (select z.err from public.zv_epic z where z.owner = p_owner));
end $$;

revoke all on function public.zv_ep_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_ep_send_(uuid) from public, anon, authenticated;
revoke all on function public.zv_ep_tick() from public, anon, authenticated;
revoke all on function public.zv_ep_collect_all() from public, anon, authenticated;
revoke all on function public.zv_ep_item_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_ep_key(text, date) from public, anon;
revoke all on function public.zv_ep_state(uuid) from public, anon;
revoke all on function public.zv_ep_refresh(uuid) from public, anon;
revoke all on function public.zv_ep_pull(uuid) from public, anon;
grant execute on function public.zv_ep_key(text, date) to authenticated;
grant execute on function public.zv_ep_state(uuid) to authenticated;
grant execute on function public.zv_ep_refresh(uuid) to authenticated;
grant execute on function public.zv_ep_pull(uuid) to authenticated;

-- розклад: кожні 10 хвилин надіслати запит, через хвилину забрати відповідь (зсунуто відносно Prom і Rozetka)
select cron.schedule('zv-ep-send', '4,14,24,34,44,54 * * * *', $$select public.zv_ep_tick()$$);
select cron.schedule('zv-ep-collect', '5,15,25,35,45,55 * * * *', $$select public.zv_ep_collect_all()$$);
