-- Rozetka для «Постачання та замовлення» (9119): нові замовлення з Rozetka у розділ «Онлайн продажі».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 10 хвилин питає Rozetka Seller API (GET /orders/search, замовлення за останні 14 днів,
-- але не раніше дати, з якої ви дозволили забирати) через pg_net і записує стислу відповідь в окремий рядок
-- zv_data (app 'z9119-rozetka', key 'Rozetka/замовлення'). Програма читає цей рядок і сама створює замовлення
-- (кожне замовлення Rozetka лише один раз). Дані замовлень програми сервер не змінює і в Rozetka нічого не пише.
-- Другим запитом сервер забирає замовлення, ЗМІНЕНІ за останні 3 дні (changed_from), навіть якщо їх створено давно:
-- так у програму доходять скасування, оплата, ТТН і новий статус старіших замовлень.
-- Вхід в API Rozetka: API-токен менеджера з кабінету продавця (Менеджери → «Токени API»), або, якщо токена немає,
-- логін і пароль кабінету (POST /sites → access_token, діє близько доби, сервер сам входить знову).
-- Токен, логін і пароль лежать у таблиці zv_rozetka без жодних прав для сайту: прочитати їх через сайт не можна,
-- записати може лише власник даних (функція zv_rz_key). Після відповіді «неправильний логін або пароль»
-- (або «токен недійсний») сервер більше не пробує, доки власник не збереже їх знову (щоб Rozetka не заблокувала кабінет).

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_rozetka (
  owner uuid primary key references auth.users(id) on delete cascade,
  login text,
  pass text,              -- пароль у base64, як його чекає Rozetka
  token text,
  token_at timestamptz,
  login_req bigint,
  bad boolean not null default false,
  start date,
  pages int not null default 1,
  req bigint[] not null default '{}',
  sent_at timestamptz,
  ok_at timestamptz,
  ok_n int,
  err text
);
alter table public.zv_rozetka add column if not exists api text;   -- API-токен з кабінету (тоді логін і пароль не потрібні)
alter table public.zv_rozetka add column if not exists req2 bigint[] not null default '{}';  -- запити «змінені за 3 дні»
alter table public.zv_rozetka enable row level security;
revoke all on public.zv_rozetka from anon, authenticated;

create or replace function public.zv_rz_num_(p text) returns numeric
language sql immutable set search_path = '' as $$
  select coalesce(nullif(regexp_replace(replace(coalesce(p, ''), ',', '.'), '[^0-9.]', '', 'g'), '')::numeric, 0)
$$;

-- надіслати запити пошуку замовлень (сторінки p_from..p_to по 20 замовлень); токен уже є
create or replace function public.zv_rz_search_(p_owner uuid, p_from int, p_to int) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_rozetka; d date; id bigint; ids bigint[] := '{}'; id2 bigint;
begin
  select * into v from public.zv_rozetka z where z.owner = p_owner;
  if not found or coalesce(v.token, '') = '' then return 0; end if;
  d := greatest(coalesce(v.start, current_date), (now() at time zone 'Europe/Kyiv')::date - 14);
  for pg in greatest(p_from, 1) .. least(p_to, 10) loop
    id := net.http_get(
      url => 'https://api-seller.rozetka.com.ua/orders/search?created_from=' || to_char(d, 'YYYY-MM-DD') || '&sort=-id&page=' || pg
             || '&expand=delivery,purchases,status_data,user,is_payed,payment_method_id',
      headers => jsonb_build_object('Authorization', 'Bearer ' || v.token, 'Accept', 'application/json', 'Content-Language', 'uk'),
      timeout_milliseconds => 20000);
    ids := ids || id;
  end loop;
  if p_from <= 1 then
    -- замовлення, змінені за останні 3 дні (статуси старіших замовлень)
    for pg in 1 .. 3 loop
      id2 := net.http_get(
        url => 'https://api-seller.rozetka.com.ua/orders/search?changed_from=' || to_char((now() at time zone 'Europe/Kyiv')::date - 3, 'YYYY-MM-DD') || '&sort=-id&page=' || pg
               || '&expand=delivery,purchases,status_data,user,is_payed,payment_method_id',
        headers => jsonb_build_object('Authorization', 'Bearer ' || v.token, 'Accept', 'application/json', 'Content-Language', 'uk'),
        timeout_milliseconds => 20000);
      update public.zv_rozetka z set req2 = z.req2 || id2 where z.owner = p_owner;
    end loop;
  end if;
  update public.zv_rozetka z set req = z.req || ids, sent_at = now() where z.owner = p_owner;
  return cardinality(ids);
end $$;

-- вхід в Rozetka: запит POST /sites, відповідь (токен) забирає zv_rz_collect_
create or replace function public.zv_rz_login_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_rozetka; id bigint;
begin
  select * into v from public.zv_rozetka z where z.owner = p_owner;
  if not found or coalesce(v.login, '') = '' or coalesce(v.pass, '') = '' or v.bad then return 0; end if;
  if v.login_req is not null and v.sent_at > now() - interval '5 minutes' then return 0; end if;
  id := net.http_post(
    url => 'https://api-seller.rozetka.com.ua/sites',
    body => jsonb_build_object('username', v.login, 'password', v.pass),
    headers => jsonb_build_object('Content-Type', 'application/json', 'Accept', 'application/json', 'Content-Language', 'uk'),
    timeout_milliseconds => 20000);
  update public.zv_rozetka z set login_req = id, sent_at = now() where z.owner = p_owner;
  return 1;
end $$;

-- забрати відповіді Rozetka (вхід і сторінки замовлень) і записати замовлення в рядок 'Rozetka/замовлення'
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

create or replace function public.zv_rz_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_rozetka; r record; j jsonb; o jsonb; x jsonb; dl jsonb; ct jsonb; ut jsonb; items jsonb := '{}'; keep bigint[] := '{}';
  errs text; n int := 0; got boolean := false; body text; h text; pc int; maxpc int := 0; relogin boolean := false; code text;
  allr bigint[]; nmain int; keep2 bigint[] := '{}';
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select * into v from public.zv_rozetka z where z.owner = p_owner for update;
  if not found then return 0; end if;
  -- відповідь на вхід
  if v.login_req is not null then
    select h2.status_code, h2.content, h2.timed_out, h2.error_msg into r from net._http_response h2 where h2.id = v.login_req;
    if found then
      begin j := r.content::jsonb; exception when others then j := null; end;
      if j is not null and (j ->> 'success') = 'true' and coalesce(j -> 'content' ->> 'access_token', '') <> '' then
        update public.zv_rozetka z set token = j -> 'content' ->> 'access_token', token_at = now(), login_req = null, err = null where z.owner = p_owner;
        perform public.zv_rz_search_(p_owner, 1, greatest(v.pages, 1));
      else
        code := coalesce(j -> 'errors' ->> 'message', '');
        update public.zv_rozetka z set login_req = null, token = null,
          bad = case when code ~* 'incorrect_username|password|username' then true else z.bad end,
          err = case when code ~* 'incorrect_username|password|username' then 'Rozetka: неправильний логін або пароль. Збережіть їх у «Налаштуваннях» ще раз.'
                     else 'Rozetka: не вдалося увійти (' || coalesce(nullif(code, ''), r.error_msg, case when r.timed_out then 'немає відповіді' else 'HTTP ' || coalesce(r.status_code::text, '?') end) || ')' end
        where z.owner = p_owner;
      end if;
    elsif v.sent_at < now() - interval '10 minutes' then
      update public.zv_rozetka z set login_req = null where z.owner = p_owner;
    end if;
    select * into v from public.zv_rozetka z where z.owner = p_owner;
  end if;
  if cardinality(v.req) + cardinality(v.req2) = 0 then return 0; end if;
  allr := v.req || v.req2; nmain := cardinality(v.req);
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-rozetka' and z.key = 'Rozetka/замовлення';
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
    if i > nmain and (j is null or r.status_code is distinct from 200 or (j ->> 'success') is distinct from 'true'
                      or jsonb_typeof(j -> 'content' -> 'orders') is distinct from 'array') then continue; end if;
    code := coalesce(j -> 'errors' ->> 'message', '') || ' ' || coalesce(j -> 'errors' ->> 'code', '');
    if r.status_code = 401 or code ~* 'access_token|1020' then relogin := true; continue; end if;
    if j is null or r.status_code is distinct from 200 or (j ->> 'success') is distinct from 'true'
       or jsonb_typeof(j -> 'content' -> 'orders') is distinct from 'array' then
      errs := case when code ~* 'access_denied|1010' then 'Rozetka: немає доступу до замовлень. Дайте менеджеру право переглядати й обробляти замовлення.'
                   else coalesce('Rozetka: ' || nullif(trim(code), ''), r.error_msg, case when r.timed_out then 'Rozetka не відповіла вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end) end;
      got := true; continue;
    end if;
    got := true;
    if i <= nmain then pc := coalesce((j -> 'content' -> '_meta' ->> 'pageCount')::int, 1); maxpc := greatest(maxpc, pc); end if;
    for o in select * from jsonb_array_elements(j -> 'content' -> 'orders') loop
      if coalesce(o ->> 'id', '') = '' then continue; end if;
      dl := case when jsonb_typeof(o -> 'delivery') = 'object' then o -> 'delivery' else '{}'::jsonb end;
      ct := case when jsonb_typeof(dl -> 'city') = 'object' then dl -> 'city' else '{}'::jsonb end;
      ut := case when jsonb_typeof(o -> 'user_title') = 'object' then o -> 'user_title' else '{}'::jsonb end;
      x := jsonb_strip_nulls(jsonb_build_object(
        'id', o ->> 'id',
        'd', nullif(replace(left(coalesce(o ->> 'created', ''), 16), ' ', 'T'), ''),
        'm', nullif(replace(left(coalesce(o ->> 'changed', ''), 16), ' ', 'T'), ''),
        'u', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'),
        'st', nullif(o ->> 'status', ''), 'sg', nullif(coalesce(o ->> 'status_group', o -> 'status_data' ->> 'status_group'), ''),
        'stn', nullif(coalesce(o -> 'status_data' ->> 'name_uk', o -> 'status_data' ->> 'name'), ''),
        'fn', nullif(coalesce(dl ->> 'recipient_first_name', ut ->> 'first_name'), ''),
        'ln', nullif(coalesce(dl ->> 'recipient_last_name', ut ->> 'last_name'), ''),
        'sn', nullif(coalesce(dl ->> 'recipient_second_name', ut ->> 'second_name'), ''),
        'rn', nullif(coalesce(case when jsonb_typeof(dl -> 'recipient_title') = 'string' then dl ->> 'recipient_title' end, ut ->> 'full_name', o -> 'user' ->> 'contact_fio'), ''),
        'ph', nullif(coalesce(nullif(dl ->> 'recipient_phone', ''), o ->> 'user_phone'), ''),
        'em', nullif(dl ->> 'email', ''),
        'city', nullif(coalesce(ct ->> 'name_ua', ct ->> 'title', ct ->> 'name'), ''), 'reg', nullif(ct ->> 'region_title', ''),
        'dsv', nullif(dl ->> 'delivery_service_name', ''), 'dsi', nullif(dl ->> 'delivery_service_id', ''),
        'br', nullif(dl ->> 'place_number', ''), 'str', nullif(dl ->> 'place_street', ''), 'hs', nullif(dl ->> 'place_house', ''), 'fl', nullif(dl ->> 'place_flat', ''),
        'pkt', nullif(dl ->> 'pickup_type', ''),
        'ttn', coalesce(nullif(o ->> 'ttn', ''), nullif(dl ->> 'ttn', '')),
        'pay', nullif(coalesce(o ->> 'payment_type_name', o ->> 'payment_type_title'), ''), 'pt', nullif(o ->> 'payment_type', ''),
        'paid', case when (o ->> 'is_payed') = 'true' then 1 end,
        'sum', nullif(public.zv_rz_num_(coalesce(o ->> 'cost_with_discount', o ->> 'amount_with_discount', o ->> 'amount')), 0),
        'note', nullif(o ->> 'comment', ''), 'fz', public.zv_mk_fisc_(o),
        'p', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                 's', nullif(trim(coalesce(p -> 'item' ->> 'article', '')), ''), 'e', nullif(trim(coalesce(p -> 'item' ->> 'price_offer_id', '')), ''),
                 'n', nullif(coalesce(p -> 'item' ->> 'name_ua', p ->> 'item_name', p -> 'item' ->> 'name'), ''),
                 'q', public.zv_rz_num_(p ->> 'quantity'), 'pr', public.zv_rz_num_(coalesce(p ->> 'price_with_discount', p ->> 'price')),
                 't', nullif(public.zv_rz_num_(coalesce(p ->> 'cost_with_discount', p ->> 'cost')), 0)))), '[]'::jsonb)
              from jsonb_array_elements(case when jsonb_typeof(o -> 'purchases') = 'array' then o -> 'purchases' else '[]'::jsonb end) p)));
      items := items || jsonb_build_object(o ->> 'id', x);
      n := n + 1;
    end loop;
  end loop;
  if got then
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items
      from jsonb_each(items) e where greatest(coalesce(e.value ->> 'd', '9999'), coalesce(e.value ->> 'u', '')) >= to_char(now() - interval '45 days', 'YYYY-MM-DD');
    h := md5(items::text || coalesce(errs, ''));
    body := jsonb_build_object('type', 'z9119-rozetka', 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'),
                               'start', v.start, 'err', errs, 'items', items)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'z9119-rozetka', 'Rozetka/замовлення', body, h, nowms, 'Rozetka')
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash;
  end if;
  update public.zv_rozetka z set req = keep, req2 = keep2,
    token = case when relogin then null else z.token end,
    pages = case when maxpc > 0 then least(maxpc, 10) else z.pages end,
    ok_at = case when got and errs is null then now() else z.ok_at end,
    ok_n = case when got and errs is null then n else z.ok_n end,
    err = case when got then errs else z.err end
  where z.owner = p_owner;
  -- сторінок стало більше, ніж питали: добрати решту одразу
  if maxpc > v.pages and not relogin then perform public.zv_rz_search_(p_owner, v.pages + 1, maxpc); end if;
  if relogin and coalesce(v.api, '') <> '' then
    update public.zv_rozetka z set bad = true, token = null,
      err = 'Rozetka: API-токен недійсний або не має доступу до замовлень. Створіть новий токен і збережіть його в «Налаштуваннях».' where z.owner = p_owner;
  elsif relogin then perform public.zv_rz_login_(p_owner); end if;
  return n;
end $$;

-- надіслати запити: якщо токена немає або йому понад 20 годин — спочатку вхід (пошук піде одразу після нього)
create or replace function public.zv_rz_send_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_rozetka;
begin
  select * into v from public.zv_rozetka z where z.owner = p_owner for update;
  if not found or v.bad then return 0; end if;
  if coalesce(v.api, '') <> '' then
    if v.token is distinct from v.api then update public.zv_rozetka z set token = z.api, token_at = now() where z.owner = p_owner; end if;
    return public.zv_rz_search_(p_owner, 1, greatest(v.pages, 1));
  end if;
  if coalesce(v.login, '') = '' or coalesce(v.pass, '') = '' then return 0; end if;
  if coalesce(v.token, '') = '' or v.token_at is null or v.token_at < now() - interval '20 hours' then return public.zv_rz_login_(p_owner); end if;
  return public.zv_rz_search_(p_owner, 1, greatest(v.pages, 1));
end $$;

create or replace function public.zv_rz_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_rozetka z where (coalesce(z.api, '') <> '' or coalesce(z.login, '') <> '') and not z.bad loop
    begin perform public.zv_rz_collect_(o); perform public.zv_rz_send_(o);
    exception when others then update public.zv_rozetka z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;
create or replace function public.zv_rz_collect_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_rozetka z where cardinality(z.req) + cardinality(z.req2) > 0 or z.login_req is not null loop
    begin perform public.zv_rz_collect_(o);
    exception when others then update public.zv_rozetka z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;

-- для програми: зберегти API-токен або логін і пароль, і дату, з якої забирати замовлення (лише власник даних).
-- null — не міняти; p_api '' — прибрати токен (далі вхід логіном); p_login '' — видалити все (зупинити забирання).
drop function if exists public.zv_rz_key(text, text, date);
create or replace function public.zv_rz_key(p_login text, p_pass text, p_start date, p_api text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); l text := nullif(trim(coalesce(p_login, '')), ''); pw text; n int := 0; ak text := nullif(trim(coalesce(p_api, '')), '');
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'Логін Rozetka може зберегти лише власник даних'; end if;
  pw := case when coalesce(p_pass, '') = '' then null else replace(encode(convert_to(p_pass, 'UTF8'), 'base64'), E'\n', '') end;
  if p_login is not null and l is null then
    update public.zv_rozetka z set login = null, pass = null, api = null, token = null, token_at = null, login_req = null, bad = false, req = '{}', err = null where z.owner = me;
    return json_build_object('ok', true, 'sent', 0);
  end if;
  insert into public.zv_rozetka(owner, login, pass, api, start, err) values (me, l, pw, ak, coalesce(p_start, current_date), null)
    on conflict (owner) do update set
      login = coalesce(excluded.login, public.zv_rozetka.login),
      pass = coalesce(excluded.pass, public.zv_rozetka.pass),
      api = case when p_api is null then public.zv_rozetka.api else excluded.api end,
      token = case when excluded.pass is not null or p_api is not null or (excluded.login is not null and excluded.login is distinct from public.zv_rozetka.login) then null else public.zv_rozetka.token end,
      bad = case when excluded.pass is not null or p_api is not null then false else public.zv_rozetka.bad end,
      start = coalesce(p_start, public.zv_rozetka.start, current_date), err = null;
  n := public.zv_rz_send_(me);
  return json_build_object('ok', true, 'sent', n);
end $$;

-- для програми: стан (без логіна й пароля)
create or replace function public.zv_rz_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_rozetka;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_rozetka z where z.owner = p_owner;
  return json_build_object('v', 3, 'key', coalesce(v.api, '') <> '' or (coalesce(v.login, '') <> '' and coalesce(v.pass, '') <> ''),
    'api', coalesce(v.api, '') <> '', 'login', coalesce(v.login, '') <> '' and coalesce(v.pass, '') <> '', 'bad', coalesce(v.bad, false),
    'token', coalesce(v.token, '') <> '', 'start', v.start, 'sent_at', v.sent_at, 'ok_at', v.ok_at, 'ok_n', v.ok_n, 'err', v.err,
    'pending', coalesce(cardinality(v.req), 0) + case when v.login_req is null then 0 else 1 end,
    'cron', exists (select 1 from cron.job j where j.jobname = 'zv-rozetka-send'));
end $$;

-- для кнопки «Отримати з Rozetka»: забрати готове і надіслати новий запит (не частіше ніж раз на 20 с)
create or replace function public.zv_rz_refresh(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_rozetka; got int; n int := 0;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_rz_collect_(p_owner);
  select * into v from public.zv_rozetka z where z.owner = p_owner;
  if not found or (coalesce(v.api, '') = '' and (coalesce(v.login, '') = '' or coalesce(v.pass, '') = '')) then return json_build_object('key', false, 'got', got); end if;
  if v.bad then return json_build_object('key', true, 'bad', true, 'got', got, 'err', v.err); end if;
  if v.sent_at is not null and v.sent_at > now() - interval '20 seconds' then
    return json_build_object('key', true, 'got', got, 'wait', true, 'pending', cardinality(v.req) + case when v.login_req is null then 0 else 1 end);
  end if;
  n := public.zv_rz_send_(p_owner);
  return json_build_object('key', true, 'got', got, 'sent', n,
    'pending', (select cardinality(z.req) + case when z.login_req is null then 0 else 1 end from public.zv_rozetka z where z.owner = p_owner));
end $$;

-- для кнопки: забрати відповіді, що вже надійшли (після входу тут же йде пошук, тож pending може зрости)
create or replace function public.zv_rz_pull(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_rz_collect_(p_owner);
  return json_build_object('got', got,
    'pending', (select coalesce(cardinality(z.req), 0) + case when z.login_req is null then 0 else 1 end from public.zv_rozetka z where z.owner = p_owner),
    'err', (select z.err from public.zv_rozetka z where z.owner = p_owner));
end $$;

revoke all on function public.zv_rz_search_(uuid, int, int) from public, anon, authenticated;
revoke all on function public.zv_rz_login_(uuid) from public, anon, authenticated;
revoke all on function public.zv_rz_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_rz_send_(uuid) from public, anon, authenticated;
revoke all on function public.zv_rz_tick() from public, anon, authenticated;
revoke all on function public.zv_rz_collect_all() from public, anon, authenticated;
revoke all on function public.zv_rz_key(text, text, date, text) from public, anon;
revoke all on function public.zv_rz_state(uuid) from public, anon;
revoke all on function public.zv_rz_refresh(uuid) from public, anon;
revoke all on function public.zv_rz_pull(uuid) from public, anon;
grant execute on function public.zv_rz_key(text, text, date, text) to authenticated;
grant execute on function public.zv_rz_state(uuid) to authenticated;
grant execute on function public.zv_rz_refresh(uuid) to authenticated;
grant execute on function public.zv_rz_pull(uuid) to authenticated;

-- розклад: кожні 10 хвилин (зі зсувом на 2 хв від Prom) надіслати запит, через хвилину забрати відповідь
select cron.schedule('zv-rozetka-send', '2,12,22,32,42,52 * * * *', $$select public.zv_rz_tick()$$);
select cron.schedule('zv-rozetka-collect', '3,13,23,33,43,53 * * * *', $$select public.zv_rz_collect_all()$$);
