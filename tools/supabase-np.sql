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
