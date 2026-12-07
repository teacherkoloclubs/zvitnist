-- Нова пошта для «Постачання та замовлення» (9119): статуси ТТН кожні 15 хвилин.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 15 хвилин бере ТТН із замовлень 9119 (рядки zv_data, app 'z9119'),
-- надсилає їх у Нову пошту (TrackingDocument.getStatusDocuments, до 100 ТТН за запит) через pg_net
-- і записує відповідь в окремий рядок zv_data (app 'z9119-np', key 'НП/статуси'). Програма читає цей рядок
-- і сама ставить дати оплати/відвантаження. Дані замовлень сервер не змінює.
-- API-ключ НП лежить у таблиці zv_np без жодних прав для сайту: прочитати його через сайт не можна,
-- записати може лише власник даних (функція zv_np_key).

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_np (
  owner uuid primary key references auth.users(id) on delete cascade,
  api_key text,
  req bigint[] not null default '{}',
  sent_at timestamptz,
  sent_n int,
  ok_at timestamptz,
  err text
);
alter table public.zv_np enable row level security;
revoke all on public.zv_np from anon, authenticated;

-- ТТН із замовлень власника: track = чи варто питати НП зараз
create or replace function public.zv_np_ttns_(p_owner uuid)
returns table(ttn text, ph text, track boolean)
language sql stable security definer set search_path = '' as $$
  with src as (
    select o from public.zv_data d,
      lateral jsonb_array_elements(coalesce(case when d.key = 'Замовлення/замовлення.json' then d.body::jsonb -> 'orders' else d.body::jsonb -> 'n9orders' end, '[]'::jsonb)) o
    where d.owner = p_owner and d.app = 'z9119' and d.key in ('Замовлення/замовлення.json', 'Замовлення 9119/замовлення-9119.json')
  ), t as (
    select regexp_replace(coalesce(o ->> 'ttn', ''), '\D', '', 'g') as ttn,
           regexp_replace(coalesce(o ->> 'phone', ''), '\D', '', 'g') as ph,
           coalesce(o ->> 'date', '') as dt,
           (coalesce(o ->> 'payDate', '') <> '' and coalesce(o ->> 'shipDate', '') <> '') as done
    from src where coalesce(o ->> 'cancel', 'false') <> 'true'
  ), u as (
    select distinct on (t.ttn) t.ttn, t.ph, t.dt, t.done from t
    where length(t.ttn) between 11 and 14 and t.dt >= to_char(now() - interval '150 days', 'YYYY-MM-DD')
    order by t.ttn, t.dt desc
  )
  select u.ttn,
         case when length(u.ph) = 9 then '380' || u.ph when length(u.ph) = 10 and u.ph like '0%' then '38' || u.ph
              when length(u.ph) = 12 and u.ph like '380%' then u.ph else '' end,
         not (u.done and u.dt < to_char(now() - interval '45 days', 'YYYY-MM-DD'))
  from u
$$;

-- забрати відповіді НП на надіслані запити і записати статуси в рядок 'НП/статуси'
create or replace function public.zv_np_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_np; r record; j jsonb; d jsonb; x jsonb; items jsonb := '{}'; keep bigint[] := '{}';
  errs text; n int := 0; got boolean := false; c int; cod numeric; ap numeric; gm text; body text; h text;
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select * into v from public.zv_np z where z.owner = p_owner for update;
  if not found or cardinality(v.req) = 0 then return 0; end if;
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-np' and z.key = 'НП/статуси';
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
    if j is null or coalesce(j ->> 'success', '') <> 'true' then
      errs := coalesce(j -> 'errors' ->> 0, r.error_msg,
                       case when r.timed_out then 'Нова пошта не відповіла вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end);
      continue;
    end if;
    for d in select * from jsonb_array_elements(coalesce(j -> 'data', '[]'::jsonb)) loop
      if coalesce(d ->> 'Number', '') = '' then continue; end if;
      c := nullif(regexp_replace(coalesce(d ->> 'StatusCode', ''), '\D', '', 'g'), '')::int;
      cod := coalesce(nullif(regexp_replace(coalesce(d ->> 'RedeliverySum', ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
      ap := coalesce(nullif(regexp_replace(coalesce(d ->> 'AfterpaymentOnGoodsCost', ''), '[^0-9.]', '', 'g'), '')::numeric, 0);
      gm := coalesce(d ->> 'LastTransactionStatusGM', '');
      x := jsonb_strip_nulls(jsonb_build_object(
        'c', c, 's', nullif(d ->> 'Status', ''),
        'cod', nullif(cod, 0), 'ap', nullif(ap, 0),
        'gm', nullif(gm, ''), 'gmd', nullif(d ->> 'LastTransactionDateTimeGM', ''), 'gma', nullif(d ->> 'LastAmountTransferGM', ''),
        'ps', nullif(d ->> 'PaymentStatus', ''), 'psd', nullif(d ->> 'PaymentStatusDate', ''),
        'rd', nullif(d ->> 'RecipientDateTime', ''), 'ad', nullif(d ->> 'ActualDeliveryDate', ''),
        'dc', nullif(d ->> 'DateCreated', ''), 'ds', nullif(d ->> 'DateScan', ''), 'dm', nullif(d ->> 'DateMoving', ''),
        'sd', nullif(d ->> 'ScheduledDeliveryDate', ''),
        'dfs', nullif(d ->> 'DateFirstDayStorage', ''), 'sa', nullif(nullif(d ->> 'StorageAmount', ''), '0'),
        'rt', nullif(d ->> 'LastCreatedOnTheBasisNumber', ''),
        'city', nullif(d ->> 'CityRecipient', ''), 'wh', nullif(d ->> 'WarehouseRecipient', ''),
        'ur', nullif(coalesce(nullif(d ->> 'UndeliveryReasonsSubtypeDescription', ''), d ->> 'UndeliveryReasons'), ''),
        'f', case when c in (2, 11, 102, 103) or (c in (9, 10) and cod = 0 and ap = 0) or (ap > 0 and gm <> '') then 1 end));
      items := items || jsonb_build_object(d ->> 'Number', x);
      n := n + 1;
    end loop;
  end loop;
  if got then
    -- зберігаємо лише ТТН замовлень за останні 150 днів
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items
      from jsonb_each(items) e where e.key in (select t.ttn from public.zv_np_ttns_(p_owner) t);
    h := md5(items::text || coalesce(errs, ''));
    body := jsonb_build_object('type', 'z9119-np', 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'err', errs, 'items', items)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'z9119-np', 'НП/статуси', body, h, nowms, 'Нова пошта')
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev;
  end if;
  update public.zv_np z set req = keep,
    ok_at = case when got and errs is null then now() else z.ok_at end,
    err = case when got then errs else z.err end
  where z.owner = p_owner;
  return n;
end $$;

-- надіслати ТТН у Нову пошту (по 100 у запиті); відповіді забирає zv_np_collect_
create or replace function public.zv_np_send_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_np; items jsonb; b jsonb; ids bigint[] := '{}'; n int := 0;
begin
  select * into v from public.zv_np z where z.owner = p_owner for update;
  if not found or coalesce(v.api_key, '') = '' then return 0; end if;
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-np' and z.key = 'НП/статуси';
  exception when others then items := null; end;
  items := coalesce(items, '{}'::jsonb);
  for b in
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('DocumentNumber', w.ttn, 'Phone', nullif(w.ph, ''))))
    from (select t.ttn, t.ph, row_number() over (order by t.ttn) - 1 as rn from public.zv_np_ttns_(p_owner) t
          where t.track and coalesce(items -> t.ttn ->> 'f', '') <> '1') w
    group by w.rn / 100
  loop
    ids := ids || net.http_post(
      url => 'https://api.novaposhta.ua/v2.0/json/',
      body => jsonb_build_object('apiKey', v.api_key, 'modelName', 'TrackingDocument', 'calledMethod', 'getStatusDocuments',
                                 'methodProperties', jsonb_build_object('Documents', b)),
      timeout_milliseconds => 20000);
    n := n + jsonb_array_length(b);
  end loop;
  update public.zv_np z set req = z.req || ids, sent_at = now(), sent_n = n where z.owner = p_owner;
  return n;
end $$;

-- для розкладу
create or replace function public.zv_np_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_np z where coalesce(z.api_key, '') <> '' loop
    begin perform public.zv_np_collect_(o); perform public.zv_np_send_(o);
    exception when others then update public.zv_np z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;
create or replace function public.zv_np_collect_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_np z where cardinality(z.req) > 0 loop
    begin perform public.zv_np_collect_(o);
    exception when others then update public.zv_np z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;

-- для програми: зберегти ключ (лише власник даних)
create or replace function public.zv_np_key(p_key text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text := nullif(trim(coalesce(p_key, '')), ''); n int := 0;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'Ключ може зберегти лише власник даних'; end if;
  insert into public.zv_np(owner, api_key, err) values (me, k, null)
    on conflict (owner) do update set api_key = excluded.api_key, err = null;
  if k is not null then n := public.zv_np_send_(me); end if;
  return json_build_object('ok', true, 'sent', n);
end $$;

-- для програми: стан (без ключа)
create or replace function public.zv_np_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_np;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_np z where z.owner = p_owner;
  return json_build_object('key', coalesce(v.api_key, '') <> '', 'sent_at', v.sent_at, 'sent_n', v.sent_n, 'ok_at', v.ok_at, 'err', v.err,
    'pending', coalesce(cardinality(v.req), 0), 'cron', exists (select 1 from cron.job j where j.jobname = 'zv-np-send'));
end $$;

-- для кнопки «Оновити статуси»: забрати готове і надіслати нові запити (не частіше ніж раз на 20 с)
create or replace function public.zv_np_refresh(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_np; got int; n int := 0;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_np_collect_(p_owner);
  select * into v from public.zv_np z where z.owner = p_owner;
  if not found or coalesce(v.api_key, '') = '' then return json_build_object('key', false, 'got', got); end if;
  if v.sent_at is not null and v.sent_at > now() - interval '20 seconds' then return json_build_object('key', true, 'got', got, 'wait', true, 'pending', cardinality(v.req)); end if;
  n := public.zv_np_send_(p_owner);
  return json_build_object('key', true, 'got', got, 'sent', n, 'pending', (select cardinality(z.req) from public.zv_np z where z.owner = p_owner));
end $$;

-- для кнопки: забрати відповіді, що вже надійшли
create or replace function public.zv_np_pull(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_np_collect_(p_owner);
  return json_build_object('got', got, 'pending', (select coalesce(cardinality(z.req), 0) from public.zv_np z where z.owner = p_owner),
                           'err', (select z.err from public.zv_np z where z.owner = p_owner));
end $$;

revoke all on function public.zv_np_ttns_(uuid) from public, anon, authenticated;
revoke all on function public.zv_np_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_np_send_(uuid) from public, anon, authenticated;
revoke all on function public.zv_np_tick() from public, anon, authenticated;
revoke all on function public.zv_np_collect_all() from public, anon, authenticated;
revoke all on function public.zv_np_key(text) from public, anon;
revoke all on function public.zv_np_state(uuid) from public, anon;
revoke all on function public.zv_np_refresh(uuid) from public, anon;
revoke all on function public.zv_np_pull(uuid) from public, anon;
grant execute on function public.zv_np_key(text) to authenticated;
grant execute on function public.zv_np_state(uuid) to authenticated;
grant execute on function public.zv_np_refresh(uuid) to authenticated;
grant execute on function public.zv_np_pull(uuid) to authenticated;

-- розклад: о :00, :15, :30, :45 надіслати запити, через 2 хвилини забрати відповіді
select cron.schedule('zv-np-send', '*/15 * * * *', $$select public.zv_np_tick()$$);
select cron.schedule('zv-np-collect', '2,17,32,47 * * * *', $$select public.zv_np_collect_all()$$);

-- ======================================================================================================
-- Створення ТТН (експрес-накладних) з програми, друк наклейки і передача номера ТТН у Prom / Rozetka.
-- Програма просить сервер виконати один запит до API Нової пошти (функція zv_np_ask): сервер додає ключ і надсилає
-- запит через pg_net, програма за секунду-дві забирає відповідь (zv_np_res). Ключ у браузер не потрапляє.
-- Дозволені лише довідники (міста, відділення, відправник), одержувач-приватна особа, розрахунок вартості, створення і видалення ТТН та друк наклейки.
-- Створені ТТН сервер записує в рядок zv_data (app 'z9119-np', key 'НП/створені'), тож номер з’явиться в замовленні,
-- навіть якщо програму закрили одразу після натискання. Повторне «Створити ТТН» для того самого замовлення друге ТТН не створить.
-- Номер ТТН для замовлень Prom і Rozetka сервер сам передає в маркетплейс (через хвилину, бо Prom перевіряє ТТН у НП;
-- якщо Prom ще не бачить ТТН, сервер пробує знову кожні 5 хвилин протягом години).
-- Rozetka приймає номер лише запитом PUT, якого pg_net не вміє, тому для неї потрібне розширення http (вмикається нижче).
-- ======================================================================================================

create extension if not exists http with schema extensions;

alter table public.zv_np add column if not exists snd jsonb;

create table if not exists public.zv_np_call (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  kind text not null,                 -- api | print | prom | rozetka
  method text,                        -- для api: Модель.метод; для print: marking100 | marking85 | document
  ref text,                           -- id замовлення в програмі
  props jsonb,
  req bigint,
  st text not null default 'sent',    -- sent | done | error | wait (маркетплейс: спробувати пізніше)
  res jsonb, err text, tries int not null default 0, next_at timestamptz,
  by_user uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists zv_np_call_owner on public.zv_np_call(owner, st, created_at);
alter table public.zv_np_call enable row level security;
revoke all on public.zv_np_call from anon, authenticated;
revoke all on sequence public.zv_np_call_id_seq from anon, authenticated;

-- які методи НП можна викликати з програми
create or replace function public.zv_np_allowed_(p_method text) returns boolean
language sql immutable set search_path = '' as $$
  select p_method in ('Address.searchSettlements', 'Address.getCities', 'Address.getWarehouses',
    'Counterparty.getCounterparties', 'Counterparty.getCounterpartyContactPersons', 'Counterparty.save',
    'InternetDocument.getDocumentPrice', 'InternetDocument.save', 'InternetDocument.delete')
$$;

-- рядок 'НП/створені': {items:{id замовлення:{ttn, doc, cost, est, at, del, mkt:{src, st, err, at}}}}
create or replace function public.zv_np_made_set_(p_owner uuid, p_ref text, p_val jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare items jsonb; body text; nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if p_ref is null then return; end if;
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-np' and z.key = 'НП/створені' for update;
  exception when others then items := null; end;
  items := coalesce(items, '{}'::jsonb);
  if p_val is null then items := items - p_ref;
  else items := items || jsonb_build_object(p_ref, coalesce(items -> p_ref, '{}'::jsonb) || p_val); end if;
  -- зберігаємо записи за 150 днів
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items from jsonb_each(items) e
    where coalesce(e.value ->> 'at', '9999') >= to_char(now() - interval '150 days', 'YYYY-MM-DD');
  body := jsonb_build_object('type', 'z9119-np-made', 'ts', nowms, 'items', items)::text;
  insert into public.zv_data(owner, app, key, body, hash, ts, dev)
    values (p_owner, 'z9119-np', 'НП/створені', body, md5(items::text), nowms, 'Нова пошта')
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev;
end $$;

-- надіслати номер ТТН у Prom (pg_net) або Rozetka (http, PUT)
create or replace function public.zv_np_mkt_go_(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.zv_np_call; tok text; r record; j jsonb; ok boolean; msg text; body text; rid bigint; n_try int;
begin
  select * into c from public.zv_np_call x where x.id = p_id for update skip locked;
  if not found or c.st not in ('wait') then return; end if;
  n_try := c.tries + 1;
  if c.kind = 'prom' then
    select z.token into tok from public.zv_prom z where z.owner = c.owner;
    if coalesce(tok, '') = '' then
      update public.zv_np_call x set st = 'error', err = 'Немає токена Prom', updated_at = now() where x.id = p_id;
      perform public.zv_np_made_set_(c.owner, c.ref, jsonb_build_object('mkt', jsonb_build_object('src', 'prom', 'st', 'error', 'err', 'Немає токена Prom', 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'))));
      return;
    end if;
    rid := net.http_post(url => 'https://my.prom.ua/api/v1/delivery/save_declaration_id',
      body => jsonb_build_object('order_id', (c.props ->> 'id')::bigint, 'declaration_id', c.props ->> 'ttn', 'delivery_type', 'nova_poshta'),
      headers => jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/json', 'Content-Type', 'application/json', 'X-LANGUAGE', 'uk'),
      timeout_milliseconds => 20000);
    update public.zv_np_call x set st = 'sent', req = rid, tries = n_try, updated_at = now() where x.id = p_id;
  elsif c.kind = 'rozetka' then
    begin execute 'select token from public.zv_rozetka where owner = $1 and not bad' into tok using c.owner;
    exception when undefined_table then tok := null; end;
    if coalesce(tok, '') = '' then
      ok := false; msg := 'Немає токена Rozetka';
    else
      begin
        perform set_config('http.timeout_msec', '15000', true);
        body := jsonb_build_object('ttn', c.props ->> 'ttn')::text;
        if n_try > 1 then body := jsonb_build_object('ttn', c.props ->> 'ttn', 'status', 3)::text; end if;
        select h.status, h.content into r from extensions.http((
          'PUT', 'https://api-seller.rozetka.com.ua/orders/' || (c.props ->> 'id'),
          array[extensions.http_header('Authorization', 'Bearer ' || tok), extensions.http_header('Accept', 'application/json'),
                extensions.http_header('Content-Language', 'uk')],
          'application/json', body)::extensions.http_request) h;
        begin j := r.content::jsonb; exception when others then j := null; end;
        ok := r.status between 200 and 299 and coalesce(j ->> 'success', 'true') = 'true';
        msg := case when ok then null else left(coalesce(j -> 'errors' ->> 'message', j -> 'errors' ->> 'description', j ->> 'message', 'HTTP ' || r.status), 300) end;
      exception when others then ok := false; msg := 'Rozetka: ' || sqlerrm; end;
    end if;
    if ok then
      update public.zv_np_call x set st = 'done', res = j, err = null, tries = n_try, updated_at = now() where x.id = p_id;
    elsif n_try < 3 and tok is not null then
      update public.zv_np_call x set st = 'wait', err = msg, tries = n_try, next_at = now() + interval '5 minutes', updated_at = now() where x.id = p_id;
    else
      update public.zv_np_call x set st = 'error', err = msg, tries = n_try, updated_at = now() where x.id = p_id;
    end if;
    perform public.zv_np_made_set_(c.owner, c.ref, jsonb_build_object('mkt', jsonb_strip_nulls(jsonb_build_object('src', 'rozetka',
      'st', case when ok then 'done' when n_try < 3 and tok is not null then 'wait' else 'error' end, 'err', msg,
      'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI')))));
  end if;
end $$;

-- забрати відповідь на один запит (якщо вже прийшла) і обробити її
create or replace function public.zv_np_call_collect_(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.zv_np_call; r record; j jsonb; k text; d jsonb; ok boolean; msg text; html text; m jsonb; src text;
begin
  select * into c from public.zv_np_call x where x.id = p_id for update skip locked;
  if not found or c.st <> 'sent' or c.req is null then return; end if;
  select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = c.req;
  if not found then
    if c.updated_at < now() - interval '2 minutes' then
      update public.zv_np_call x set st = 'error', err = 'Сервер не відповів вчасно', updated_at = now() where x.id = p_id;
      if c.kind = 'prom' then
        perform public.zv_np_made_set_(c.owner, c.ref, jsonb_build_object('mkt', jsonb_build_object('src', 'prom', 'st', 'error', 'err', 'Prom не відповів', 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'))));
      end if;
    end if;
    return;
  end if;
  begin j := r.content::jsonb; exception when others then j := null; end;

  if c.kind = 'print' then
    select z.api_key into k from public.zv_np z where z.owner = c.owner;
    html := coalesce(r.content, '');
    if coalesce(k, '') <> '' then html := replace(html, k, ''); end if;
    if r.status_code between 200 and 299 and length(html) > 50 then
      update public.zv_np_call x set st = 'done', res = jsonb_build_object('html', html), updated_at = now() where x.id = p_id;
    else
      update public.zv_np_call x set st = 'error', err = coalesce(r.error_msg, 'HTTP ' || coalesce(r.status_code::text, '?')), updated_at = now() where x.id = p_id;
    end if;
    return;
  end if;

  if c.kind = 'prom' then
    ok := r.status_code between 200 and 299 and j is not null and coalesce(j ->> 'status', '') = 'success';
    msg := case when ok then null else left(coalesce(j ->> 'message', j ->> 'error', j -> 'errors' ->> 0, r.error_msg, 'HTTP ' || coalesce(r.status_code::text, '?')), 300) end;
    if not ok and c.tries < 12 and (msg ~* '(не існує|не знайден|does not exist|not found|не найден|не существует)' or r.status_code is null or r.status_code >= 500 or r.timed_out) then
      update public.zv_np_call x set st = 'wait', err = msg, next_at = now() + interval '5 minutes', updated_at = now() where x.id = p_id;
      src := 'wait';
    elsif ok then
      update public.zv_np_call x set st = 'done', res = j, err = null, updated_at = now() where x.id = p_id; src := 'done';
    else
      update public.zv_np_call x set st = 'error', err = msg, updated_at = now() where x.id = p_id; src := 'error';
    end if;
    perform public.zv_np_made_set_(c.owner, c.ref, jsonb_build_object('mkt', jsonb_strip_nulls(jsonb_build_object('src', 'prom', 'st', src, 'err', msg,
      'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI')))));
    return;
  end if;

  -- api
  ok := j is not null and coalesce(j ->> 'success', '') = 'true';
  msg := case when ok then null else left(coalesce(
           (select string_agg(e, '; ') from jsonb_array_elements_text(case when jsonb_typeof(j -> 'errors') = 'array' then j -> 'errors' else '[]'::jsonb end) e),
           r.error_msg, case when r.timed_out then 'Нова пошта не відповіла вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end), 500) end;
  if ok and c.method = 'Address.getWarehouses' then
    -- лише потрібні поля відділень (відповідь НП дуже велика)
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('Ref', w ->> 'Ref', 'Number', w ->> 'Number', 'Description', w ->> 'Description',
             'ShortAddress', w ->> 'ShortAddress', 'CategoryOfWarehouse', w ->> 'CategoryOfWarehouse', 'CityRef', w ->> 'CityRef',
             'CityDescription', w ->> 'CityDescription', 'SettlementAreaDescription', w ->> 'SettlementAreaDescription',
             'SettlementRegionsDescription', w ->> 'SettlementRegionsDescription', 'SettlementTypeDescription', w ->> 'SettlementTypeDescription',
             'PlaceMaxWeightAllowed', w ->> 'PlaceMaxWeightAllowed', 'TotalMaxWeightAllowed', w ->> 'TotalMaxWeightAllowed',
             'WarehouseStatus', w ->> 'WarehouseStatus', 'SendingLimitationsOnDimensions', w -> 'SendingLimitationsOnDimensions',
             'ReceivingLimitationsOnDimensions', w -> 'ReceivingLimitationsOnDimensions'))), '[]'::jsonb)
      into d from jsonb_array_elements(case when jsonb_typeof(j -> 'data') = 'array' then j -> 'data' else '[]'::jsonb end) w;
    j := jsonb_set(j, '{data}', d);
  end if;
  update public.zv_np_call x set st = case when ok then 'done' else 'error' end,
    res = jsonb_strip_nulls(jsonb_build_object('data', j -> 'data', 'warnings', j -> 'warnings', 'info', j -> 'info')), err = msg, updated_at = now()
    where x.id = p_id;

  if ok and c.method = 'InternetDocument.save' and c.ref is not null then
    d := j -> 'data' -> 0;
    perform public.zv_np_made_set_(c.owner, c.ref, null);  -- нове ТТН замість видаленого: старий запис прибираємо цілком
    perform public.zv_np_made_set_(c.owner, c.ref, jsonb_strip_nulls(jsonb_build_object('ttn', d ->> 'IntDocNumber', 'doc', d ->> 'Ref',
      'cost', d ->> 'CostOnSite', 'est', d ->> 'EstimatedDeliveryDate', 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'), 'call', c.id)));
    m := c.props -> '_mkt';
    if m is not null and m ->> 'src' in ('prom', 'rozetka') and coalesce(m ->> 'id', '') <> '' and coalesce(d ->> 'IntDocNumber', '') <> '' then
      insert into public.zv_np_call(owner, kind, ref, props, st, next_at, by_user)
        values (c.owner, m ->> 'src', c.ref, jsonb_build_object('id', m ->> 'id', 'ttn', d ->> 'IntDocNumber'), 'wait', now() + interval '1 minute', c.by_user);
      perform public.zv_np_made_set_(c.owner, c.ref, jsonb_build_object('mkt', jsonb_build_object('src', m ->> 'src', 'st', 'wait', 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'))));
    end if;
  elsif ok and c.method = 'InternetDocument.delete' and c.ref is not null then
    perform public.zv_np_made_set_(c.owner, c.ref, jsonb_build_object('del', 1, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI')));
  end if;
end $$;

-- для програми: попросити сервер виконати запит до НП. Повертає {id} (відповідь забирати zv_np_res) або {dup:{…}}, якщо ТТН для цього замовлення вже є.
create or replace function public.zv_np_ask(p_owner uuid, p_method text, p_props jsonb, p_ref text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_np; me uuid := auth.uid(); n int; i bigint; rid bigint; props jsonb := coalesce(p_props, '{}'::jsonb); x public.zv_np_call;
        made jsonb; mdl text; mth text; url text; refs text;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_np z where z.owner = p_owner;
  if not found or coalesce(v.api_key, '') = '' then return json_build_object('nokey', true); end if;
  select count(*) into n from public.zv_np_call c where c.owner = p_owner and c.created_at > now() - interval '1 minute' and c.kind in ('api', 'print');
  if n >= 60 then return json_build_object('err', 'Забагато запитів до Нової пошти. Спробуйте за хвилину.'); end if;

  if p_method like 'print:%' then
    mth := substr(p_method, 7);
    if mth not in ('marking100', 'marking85', 'document') then raise exception 'bad print'; end if;
    select string_agg('orders[]/' || regexp_replace(e, '[^0-9A-Za-z-]', '', 'g'), '/') into refs
      from jsonb_array_elements_text(case when jsonb_typeof(props -> 'refs') = 'array' then props -> 'refs' else '[]'::jsonb end) e;
    if refs is null then raise exception 'no refs'; end if;
    url := 'https://my.novaposhta.ua/orders/' || case mth when 'marking100' then 'printMarking100x100' when 'marking85' then 'printMarking85x85' else 'printDocument' end
           || '/' || refs || '/type/html/apiKey/' || v.api_key;
    rid := net.http_get(url => url, timeout_milliseconds => 20000);
    insert into public.zv_np_call(owner, kind, method, ref, props, req, by_user) values (p_owner, 'print', mth, p_ref, props, rid, me) returning id into i;
    return json_build_object('id', i);
  end if;

  if not public.zv_np_allowed_(p_method) then raise exception 'method not allowed'; end if;
  mdl := split_part(p_method, '.', 1); mth := split_part(p_method, '.', 2);
  -- з програми можна створити лише одержувача-приватну особу (для ТТН)
  if p_method = 'Counterparty.save' and (coalesce(props ->> 'CounterpartyProperty', '') <> 'Recipient' or coalesce(props ->> 'CounterpartyType', '') <> 'PrivatePerson') then
    raise exception 'only private recipient';
  end if;
  if mth in ('searchSettlements', 'getCities', 'getWarehouses') then
    props := props || jsonb_build_object('Limit', least(greatest(coalesce(nullif(props ->> 'Limit', '')::int, 50), 1), 150)::text, 'Page', coalesce(props ->> 'Page', '1'));
  end if;
  if p_method = 'InternetDocument.save' then
    if p_ref is null then raise exception 'no order'; end if;
    select (z.body::jsonb) -> 'items' -> p_ref into made from public.zv_data z where z.owner = p_owner and z.app = 'z9119-np' and z.key = 'НП/створені';
    if made is not null and coalesce(made ->> 'ttn', '') <> '' and coalesce(made ->> 'del', '') = '' then
      return json_build_object('dup', made);
    end if;
    select * into x from public.zv_np_call c where c.owner = p_owner and c.kind = 'api' and c.method = 'InternetDocument.save' and c.ref = p_ref
      and c.st = 'sent' and c.created_at > now() - interval '2 minutes' order by c.id desc limit 1;
    if found then return json_build_object('id', x.id, 'same', true); end if;
  end if;
  rid := net.http_post(url => 'https://api.novaposhta.ua/v2.0/json/',
    body => jsonb_build_object('apiKey', v.api_key, 'modelName', mdl, 'calledMethod', mth, 'methodProperties', props - '_mkt'),
    timeout_milliseconds => 25000);
  insert into public.zv_np_call(owner, kind, method, ref, props, req, by_user) values (p_owner, 'api', p_method, p_ref, props, rid, me) returning id into i;
  return json_build_object('id', i);
end $$;

-- для програми: стан запитів (і забрати відповіді, що вже прийшли)
create or replace function public.zv_np_res(p_owner uuid, p_ids bigint[]) returns json
language plpgsql security definer set search_path = '' as $$
declare i bigint;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  foreach i in array coalesce(p_ids, array[]::bigint[]) loop
    perform public.zv_np_call_collect_(c.id) from public.zv_np_call c where c.id = i and c.owner = p_owner;
  end loop;
  return coalesce((select json_agg(json_build_object('id', c.id, 'st', c.st, 'res', c.res, 'err', c.err) order by c.id)
                   from public.zv_np_call c where c.owner = p_owner and c.id = any(p_ids)), '[]'::json);
end $$;

-- для програми: відправник і типові параметри ТТН (лише власник; без ключа)
create or replace function public.zv_np_snd(p_snd jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_np z where z.owner = me) then raise exception 'Спочатку збережіть API-ключ'; end if;
  update public.zv_np z set snd = p_snd where z.owner = me;
  return json_build_object('ok', true);
end $$;

-- для програми: відправник (усім, хто має доступ до 9119; ключа тут немає)
create or replace function public.zv_np_snd_get(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return (select json_build_object('key', coalesce(z.api_key, '') <> '', 'snd', z.snd) from public.zv_np z where z.owner = p_owner);
end $$;

-- для власника: посилання на PDF-наклейку (у посиланні є ключ, тому лише власнику)
create or replace function public.zv_np_pdf(p_refs text[], p_kind text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text; refs text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select z.api_key into k from public.zv_np z where z.owner = me;
  if coalesce(k, '') = '' then raise exception 'Лише власник ключа'; end if;
  select string_agg('orders[]/' || regexp_replace(e, '[^0-9A-Za-z-]', '', 'g'), '/') into refs from unnest(p_refs) e;
  return json_build_object('url', 'https://my.novaposhta.ua/orders/' || case p_kind when 'marking85' then 'printMarking85x85' when 'document' then 'printDocument' else 'printMarking100x100' end
    || '/' || refs || '/type/pdf/apiKey/' || k);
end $$;

-- для розкладу: дозбирати відповіді, надіслати номери ТТН у маркетплейси, прибрати старі запити
create or replace function public.zv_np_calls_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  for c in select x.id from public.zv_np_call x where x.st = 'sent' order by x.id limit 200 loop
    begin perform public.zv_np_call_collect_(c.id); exception when others then
      update public.zv_np_call y set st = 'error', err = sqlerrm, updated_at = now() where y.id = c.id; end;
  end loop;
  for c in select x.id from public.zv_np_call x where x.st = 'wait' and x.next_at <= now() order by x.id limit 50 loop
    begin perform public.zv_np_mkt_go_(c.id); exception when others then
      update public.zv_np_call y set st = 'error', err = sqlerrm, updated_at = now() where y.id = c.id; end;
  end loop;
  delete from public.zv_np_call x where x.created_at < now() - interval '3 days' and (x.kind in ('api', 'print') or x.st in ('done', 'error'))
    and not (x.method = 'InternetDocument.save' and x.st = 'done' and x.created_at > now() - interval '30 days');
end $$;

-- для програми: надіслати номер ТТН у маркетплейс зараз (кнопка «Надіслати ще раз»)
create or replace function public.zv_np_mkt(p_owner uuid, p_ref text, p_src text, p_id text, p_ttn text) returns json
language plpgsql security definer set search_path = '' as $$
declare i bigint;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if p_src not in ('prom', 'rozetka') or coalesce(p_id, '') = '' or length(regexp_replace(coalesce(p_ttn, ''), '\D', '', 'g')) not between 11 and 14 then raise exception 'bad args'; end if;
  insert into public.zv_np_call(owner, kind, ref, props, st, next_at, by_user)
    values (p_owner, p_src, p_ref, jsonb_build_object('id', p_id, 'ttn', regexp_replace(p_ttn, '\D', '', 'g')), 'wait', now(), auth.uid()) returning id into i;
  perform public.zv_np_made_set_(p_owner, p_ref, jsonb_build_object('mkt', jsonb_build_object('src', p_src, 'st', 'wait', 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'))));
  perform public.zv_np_mkt_go_(i);
  return json_build_object('id', i);
end $$;

revoke all on function public.zv_np_allowed_(text) from public, anon, authenticated;
revoke all on function public.zv_np_made_set_(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_np_mkt_go_(bigint) from public, anon, authenticated;
revoke all on function public.zv_np_call_collect_(bigint) from public, anon, authenticated;
revoke all on function public.zv_np_calls_tick() from public, anon, authenticated;
revoke all on function public.zv_np_ask(uuid, text, jsonb, text) from public, anon;
revoke all on function public.zv_np_res(uuid, bigint[]) from public, anon;
revoke all on function public.zv_np_snd(jsonb) from public, anon;
revoke all on function public.zv_np_snd_get(uuid) from public, anon;
revoke all on function public.zv_np_pdf(text[], text) from public, anon;
revoke all on function public.zv_np_mkt(uuid, text, text, text, text) from public, anon;
grant execute on function public.zv_np_ask(uuid, text, jsonb, text) to authenticated;
grant execute on function public.zv_np_res(uuid, bigint[]) to authenticated;
grant execute on function public.zv_np_snd(jsonb) to authenticated;
grant execute on function public.zv_np_snd_get(uuid) to authenticated;
grant execute on function public.zv_np_pdf(text[], text) to authenticated;
grant execute on function public.zv_np_mkt(uuid, text, text, text, text) to authenticated;

-- розклад: щохвилини дозбирати відповіді і передати ТТН у маркетплейси
select cron.schedule('zv-np-calls', '* * * * *', $$select public.zv_np_calls_tick()$$);
