-- Prom.ua для «Постачання та замовлення» (9119): нові замовлення з Prom у розділ «Онлайн продажі».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 10 хвилин питає Prom (GET /api/v1/orders/list, замовлення за останні 14 днів,
-- але не раніше дати, з якої ви дозволили забирати) через pg_net і записує стислу відповідь в окремий рядок
-- zv_data (app 'z9119-prom', key 'Prom/замовлення'). Програма читає цей рядок і сама створює замовлення
-- (кожне замовлення Prom лише один раз). Дані замовлень програми сервер не змінює.
-- Другим запитом сервер забирає замовлення, ЗМІНЕНІ за останні 3 дні (last_modified_from), навіть якщо їх створено давно:
-- так у програму доходять скасування, оплата, ТТН і статус «Виконано» для старіших замовлень.
-- Статус з програми в Prom: програма просить сервер (zv_prom_status) змінити статус замовлення в Prom
-- (Прийнято / Виконано / Скасовано або власний статус кабінету «custom-N», напр. «Отправлен»); сервер надсилає POST /api/v1/orders/set_status і записує результат у zv_prom_job.
-- Для цього токену потрібне право «Замовлення: читання та запис».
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
alter table public.zv_prom add column if not exists req2 bigint[] not null default '{}';  -- запити «змінені за 3 дні»
alter table public.zv_prom enable row level security;
revoke all on public.zv_prom from anon, authenticated;

-- зміна статусу замовлення в Prom з програми
create table if not exists public.zv_prom_job (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  prom_id bigint not null,        -- № замовлення Prom
  ref text,                       -- id замовлення в програмі
  status text not null,           -- pending | received | delivered | canceled | paid
  reason text, txt text,
  req bigint, st text not null default 'sent',  -- sent | done | error
  err text, tries int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists zv_prom_job_owner on public.zv_prom_job(owner, st, created_at);
alter table public.zv_prom_job enable row level security;
revoke all on public.zv_prom_job from anon, authenticated;
revoke all on sequence public.zv_prom_job_id_seq from anon, authenticated;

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

-- стисле замовлення Prom для програми (u — коли сервер востаннє бачив замовлення, за ним рядок чиститься)
create or replace function public.zv_prom_item_(o jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare dp jsonb;
begin
  dp := case when jsonb_typeof(o -> 'delivery_provider_data') = 'object' then o -> 'delivery_provider_data' else '{}'::jsonb end;
  return jsonb_strip_nulls(jsonb_build_object(
        'id', o ->> 'id',
        'd', public.zv_prom_dt_(o ->> 'date_created'), 'm', public.zv_prom_dt_(o ->> 'date_modified'),
        'u', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'),
        'st', nullif(o ->> 'status', ''), 'stn', nullif(o ->> 'status_name', ''),
        'fn', nullif(o ->> 'client_first_name', ''), 'sn', nullif(o ->> 'client_second_name', ''), 'ln', nullif(o ->> 'client_last_name', ''),
        'ph', nullif(o ->> 'phone', ''), 'em', nullif(o ->> 'email', ''),
        'rcp', case when jsonb_typeof(o -> 'delivery_recipient') = 'object' then o -> 'delivery_recipient' end,
        'adr', nullif(o ->> 'delivery_address', ''),
        'dlv', nullif(o -> 'delivery_option' ->> 'name', ''),
        'pv', nullif(dp ->> 'provider', ''), 'ttn', coalesce(nullif(dp ->> 'declaration_number', ''), nullif(o ->> 'declaration_number', ''), nullif(o -> 'delivery_data' ->> 'declaration_number', ''), nullif(o ->> 'ttn', '')), 'wh', nullif(dp ->> 'recipient_warehouse_id', ''),
        'pay', nullif(o -> 'payment_option' ->> 'name', ''),
        'pt', nullif(o -> 'payment_data' ->> 'type', ''), 'pst', nullif(o -> 'payment_data' ->> 'status', ''),
        'psd', public.zv_prom_dt_(o -> 'payment_data' ->> 'status_modified'),
        'sum', nullif(public.zv_prom_num_(coalesce(o ->> 'full_price', o ->> 'price')), 0),
        'note', nullif(o ->> 'client_notes', ''), 'src', nullif(o ->> 'source', ''), 'fz', public.zv_mk_fisc_(o),
        'p', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                 's', nullif(trim(coalesce(p ->> 'sku', '')), ''), 'n', nullif(p ->> 'name', ''), 'e', nullif(p ->> 'external_id', ''),
                 'q', public.zv_prom_num_(p ->> 'quantity'), 'pr', public.zv_prom_num_(p ->> 'price'),
                 't', nullif(public.zv_prom_num_(p ->> 'total_price'), 0), 'u', nullif(p ->> 'measure_unit', '')))), '[]'::jsonb)
              from jsonb_array_elements(case when jsonb_typeof(o -> 'products') = 'array' then o -> 'products' else '[]'::jsonb end) p)));
end $$;

-- забрати відповіді Prom і записати замовлення в рядок 'Prom/замовлення'
create or replace function public.zv_prom_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_prom; r record; j jsonb; o jsonb; x jsonb; items jsonb := '{}'; keep bigint[] := '{}';
  errs text; n int := 0; got boolean := false; body text; h text; allr bigint[]; nmain int; keep2 bigint[] := '{}';
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select * into v from public.zv_prom z where z.owner = p_owner for update;
  if not found or cardinality(v.req) + cardinality(v.req2) = 0 then return 0; end if;
  allr := v.req || v.req2; nmain := cardinality(v.req);
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-prom' and z.key = 'Prom/замовлення';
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
    -- помилка запиту «змінені замовлення» не заважає основному: просто пропускаємо
    if i > nmain and (j is null or r.status_code is distinct from 200 or jsonb_typeof(j -> 'orders') is distinct from 'array') then continue; end if;
    got := true;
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
      x := public.zv_prom_item_(o);
      if x ->> 'd' < to_char(now() - interval '45 days', 'YYYY-MM-DD') and not (items ? (o ->> 'id')) then x := x || jsonb_build_object('old', 1); end if;
      items := items || jsonb_build_object(o ->> 'id', x);
      n := n + 1;
    end loop;
  end loop;
  if got then
    -- зберігаємо замовлення, створені або змінені (побачені сервером) за останні 45 днів
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items
      from jsonb_each(items) e where greatest(coalesce(e.value ->> 'd', '9999'), coalesce(e.value ->> 'u', '')) >= to_char(now() - interval '45 days', 'YYYY-MM-DD');
    h := md5(items::text || coalesce(errs, ''));
    body := jsonb_build_object('type', 'z9119-prom', 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'),
                               'start', v.start, 'err', errs, 'items', items)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'z9119-prom', 'Prom/замовлення', body, h, nowms, 'Prom')
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash;
  end if;
  update public.zv_prom z set req = keep, req2 = keep2,
    ok_at = case when got and errs is null then now() else z.ok_at end,
    ok_n = case when got and errs is null then n else z.ok_n end,
    err = case when got then errs else z.err end
  where z.owner = p_owner;
  return n;
end $$;

-- надіслати запит у Prom; відповідь забирає zv_prom_collect_
create or replace function public.zv_prom_send_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_prom; d date; id bigint; id2 bigint;
begin
  select * into v from public.zv_prom z where z.owner = p_owner for update;
  if not found or coalesce(v.token, '') = '' then return 0; end if;
  d := greatest(coalesce(v.start, current_date), (now() at time zone 'Europe/Kyiv')::date - 14);
  id := net.http_get(
    url => 'https://my.prom.ua/api/v1/orders/list?limit=100&date_from=' || to_char(d - 1, 'YYYY-MM-DD') || 'T21:00:00',
    headers => jsonb_build_object('Authorization', 'Bearer ' || v.token, 'Accept', 'application/json', 'X-LANGUAGE', 'uk'),
    timeout_milliseconds => 20000);
  -- замовлення, змінені за останні 3 дні (час Prom — UTC), щоб статуси старіших замовлень теж оновлювались
  id2 := net.http_get(
    url => 'https://my.prom.ua/api/v1/orders/list?limit=100&last_modified_from=' || to_char((now() - interval '3 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'),
    headers => jsonb_build_object('Authorization', 'Bearer ' || v.token, 'Accept', 'application/json', 'X-LANGUAGE', 'uk'),
    timeout_milliseconds => 20000);
  update public.zv_prom z set req = z.req || id, req2 = z.req2 || id2, sent_at = now() where z.owner = p_owner;
  return 1;
end $$;

-- відповіді Prom на зміну статусу (p_owner null — для всіх); після успіху статус одразу видно в рядку 'Prom/замовлення'
create or replace function public.zv_prom_jobs_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare c public.zv_prom_job; r record; j jsonb; ok boolean; msg text; n int := 0; items jsonb; body text; nowms bigint;
begin
  for c in select * from public.zv_prom_job x where x.st = 'sent' and (p_owner is null or x.owner = p_owner) order by x.id limit 200 for update skip locked loop
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = c.req;
    if not found then
      if c.updated_at < now() - interval '3 minutes' then
        update public.zv_prom_job x set st = 'error', err = 'Prom не відповів вчасно', updated_at = now() where x.id = c.id;
      end if;
      continue;
    end if;
    begin j := r.content::jsonb; exception when others then j := null; end;
    ok := r.status_code between 200 and 299 and j is not null and not (j ? 'error') and not (j ? 'errors')
          and (jsonb_typeof(j -> 'processed_ids') is distinct from 'array' or (j -> 'processed_ids') @> to_jsonb(c.prom_id) or (j -> 'processed_ids') @> to_jsonb(c.prom_id::text));
    msg := case when ok then null when r.status_code in (401, 403) then 'Prom: токен не має права змінювати замовлення (потрібно «Замовлення: читання та запис»)'
                else left(coalesce(j ->> 'error', j ->> 'message', j -> 'errors' ->> 0, (j -> 'errors')::text, r.error_msg,
                  case when r.timed_out then 'Prom не відповів вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end), 300) end;
    update public.zv_prom_job x set st = case when ok then 'done' else 'error' end, err = msg, updated_at = now() where x.id = c.id;
    n := n + 1;
    if ok then
      begin
        select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = c.owner and z.app = 'z9119-prom' and z.key = 'Prom/замовлення' for update;
      exception when others then items := null; end;
      if items is not null and items ? (c.prom_id::text) then
        items := jsonb_set(items, array[c.prom_id::text], ((items -> (c.prom_id::text)) - 'stn') || jsonb_strip_nulls(jsonb_build_object('st', c.status, 'stn', case when c.status like 'custom-%' then nullif(c.txt, '') end)));
        nowms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
        update public.zv_data z set body = jsonb_set(z.body::jsonb, '{items}', items)::text, hash = md5(items::text || coalesce(z.body::jsonb ->> 'err', '')), ts = nowms
          where z.owner = c.owner and z.app = 'z9119-prom' and z.key = 'Prom/замовлення';
      end if;
    end if;
  end loop;
  delete from public.zv_prom_job x where x.created_at < now() - interval '30 days';
  return n;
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
  perform public.zv_prom_jobs_collect_(null);
end $$;
create or replace function public.zv_prom_collect_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_prom z where cardinality(z.req) + cardinality(z.req2) > 0 loop
    begin perform public.zv_prom_collect_(o);
    exception when others then update public.zv_prom z set err = sqlerrm where z.owner = o; end;
  end loop;
  perform public.zv_prom_jobs_collect_(null);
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

-- для програми: змінити статус замовлення в Prom (Прийнято / Виконано / Скасовано). Той самий статус удруге за 10 хв не надсилається.
create or replace function public.zv_prom_status(p_owner uuid, p_ref text, p_id text, p_status text, p_reason text default null, p_text text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare tok text; i bigint; rid bigint; b jsonb; v_oid bigint; rs text;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if (p_status not in ('pending', 'received', 'delivered', 'canceled', 'paid') and coalesce(p_status, '') !~ '^custom-\d{1,12}$') or coalesce(p_id, '') !~ '^\d{1,15}$' then raise exception 'bad args'; end if;
  v_oid := p_id::bigint;
  select z.token into tok from public.zv_prom z where z.owner = p_owner;
  if coalesce(tok, '') = '' then return json_build_object('nokey', true); end if;
  select x.id into i from public.zv_prom_job x where x.owner = p_owner and x.prom_id = v_oid and x.status = p_status and x.st <> 'error' and x.created_at > now() - interval '10 minutes' limit 1;
  if found then return json_build_object('id', i, 'dup', true); end if;
  -- власний статус кабінету передається окремим полем custom_status_id, без status
  b := case when p_status like 'custom-%' then jsonb_build_object('custom_status_id', substr(p_status, 8)::bigint, 'ids', jsonb_build_array(v_oid))
            else jsonb_build_object('status', p_status, 'ids', jsonb_build_array(v_oid)) end;
  if p_status = 'canceled' then
    rs := case when p_reason in ('not_available', 'price_changed', 'buyers_request', 'not_enough_fields', 'duplicate', 'invalid_phone_number', 'less_than_minimal_price') then p_reason else 'another' end;
    b := b || jsonb_build_object('cancellation_reason', rs);
    if rs in ('price_changed', 'not_enough_fields', 'another') then
      b := b || jsonb_build_object('cancellation_text', left(coalesce(nullif(trim(p_text), ''), 'Скасовано продавцем'), 250));
    end if;
  end if;
  rid := net.http_post(url => 'https://my.prom.ua/api/v1/orders/set_status', body => b,
    headers => jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/json', 'Content-Type', 'application/json', 'X-LANGUAGE', 'uk'),
    timeout_milliseconds => 20000);
  insert into public.zv_prom_job(owner, prom_id, ref, status, reason, txt, req) values (p_owner, v_oid, p_ref, p_status, p_reason, p_text, rid) returning id into i;
  return json_build_object('id', i);
end $$;

-- для програми: результат зміни статусу (забирає відповіді, що вже надійшли)
create or replace function public.zv_prom_status_res(p_owner uuid, p_ids bigint[]) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  perform public.zv_prom_jobs_collect_(p_owner);
  return coalesce((select json_agg(json_build_object('id', x.id, 'oid', x.prom_id, 'ref', x.ref, 'status', x.status, 'st', x.st, 'err', x.err, 'at', x.updated_at) order by x.id)
    from public.zv_prom_job x where x.owner = p_owner and (case when p_ids is null then x.created_at > now() - interval '3 days' else x.id = any(p_ids) end)), '[]'::json);
end $$;

-- для програми: стан (без токена)
create or replace function public.zv_prom_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_prom;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_prom z where z.owner = p_owner;
  return json_build_object('v', 4, 'key', coalesce(v.token, '') <> '', 'start', v.start, 'sent_at', v.sent_at, 'ok_at', v.ok_at, 'ok_n', v.ok_n, 'err', v.err,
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
revoke all on function public.zv_prom_item_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_prom_jobs_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_prom_status(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.zv_prom_status_res(uuid, bigint[]) from public, anon;
grant execute on function public.zv_prom_status(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.zv_prom_status_res(uuid, bigint[]) to authenticated;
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
