-- Brain для «Постачання та замовлення» (9119): щоденний прайс, фото, описи й характеристики постачальника у розділ «Прайси».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: щохвилини pg_cron дивиться, чи є робота (раз на добу після 7:00 — прайс; за кнопкою в програмі — прайс або вміст карток),
-- входить в API Brain (api.brain.com.ua, POST /auth), бере прайс локального складу вибраного пункту (pricelists) і вміст карток (products/content)
-- та пише стислу відповідь у zv_data (app 'z9119-brain', ключі 'Brain/прайс' і 'Brain/картки'). Замовлень у Brain сервер не створює і не змінює.
-- Логін і пароль (MD5, як їх чекає Brain) лежать у таблиці zv_brain без прав для сайту: прочитати їх через сайт не можна, записати може лише власник даних.
-- Після відмови у вході сервер більше не пробує, доки власник не збереже логін і пароль знову.

create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

create table if not exists public.zv_brain (
  owner uuid primary key references auth.users(id) on delete cascade,
  login text,
  pass text,                       -- MD5 пароля
  target int,                      -- пункт самовивозу, за складом якого береться прайс
  targets jsonb,                   -- перелік пунктів [{id, name}]
  bad boolean not null default false,
  want boolean not null default false,
  ids int[] not null default '{}', -- ProductID товарів, для яких треба фото й опис
  try_at timestamptz,
  ok_at timestamptz,
  ok_n int,
  err text
);
alter table public.zv_brain enable row level security;
revoke all on public.zv_brain from anon, authenticated;

create or replace function public.zv_br_http_(p_method text, p_url text, p_form text, p_sec int) returns text
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response;
begin
  if p_url !~ '^https?://' then raise exception 'неправильна адреса у відповіді Brain'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', p_sec::text);
  r := extensions.http(row(p_method, p_url, null, case when p_form is null then null else 'application/x-www-form-urlencoded' end, p_form)::extensions.http_request);
  if r.status = 429 then raise exception 'Brain: забагато запитів, спробую пізніше'; end if;
  if r.status <> 200 then raise exception 'Brain відповів HTTP %', r.status; end if;
  return r.content;
end $$;

-- відповідь API {status:1, result:…}; за status 0 — помилка з текстом Brain
create or replace function public.zv_br_api_(p_method text, p_path text, p_form text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t text; j jsonb;
begin
  t := public.zv_br_http_(p_method, 'https://api.brain.com.ua/' || p_path, p_form, 30);
  begin j := t::jsonb; exception when others then raise exception 'Brain: незрозуміла відповідь: %', left(t, 150); end;
  if coalesce(j ->> 'status', '') <> '1' then
    raise exception 'Brain: %', left(coalesce(j ->> 'error_message', j ->> 'message', j ->> 'error', j ->> 'result', j::text), 200);
  end if;
  return j;
end $$;

create or replace function public.zv_br_put_(p_owner uuid, p_key text, p_body jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.zv_data(owner, app, key, body, hash, ts, dev)
    values (p_owner, 'z9119-brain', p_key, p_body::text, md5(p_body::text), (extract(epoch from clock_timestamp()) * 1000)::bigint, 'Brain')
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
$$;

create or replace function public.zv_br_txt_(p text) returns text
language sql immutable set search_path = '' as $$ select trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')) $$;

create or replace function public.zv_br_price_(p_owner uuid, p_sid text, p_target int) returns int
language plpgsql security definer set search_path = '' as $$
declare j jsonb; t text; n int; b text; x text; s jsonb; q jsonb; r record; ra numeric[] := '{}'; rate numeric; cats jsonb := '{}'::jsonb;
begin
  j := public.zv_br_api_('GET', 'pricelists/' || p_target || '/json/' || p_sid || '?lang=ua&full=0');
  t := public.zv_br_http_('GET', coalesce(j ->> 'url', j -> 'result' ->> 'url', ''), null, 80);
  begin j := t::jsonb; exception when others then raise exception 'Brain: прайс прийшов не у форматі JSON: %', left(t, 150); end;
  -- товари лежать або масивом, або об’єктом {ProductID: {…}}, інколи всередині result / products
  for i in 1 .. 2 loop
    if jsonb_typeof(j) = 'object' then
      x := case when jsonb_typeof(j -> 'result') in ('object', 'array') then 'result' when jsonb_typeof(j -> 'products') in ('object', 'array') then 'products'
                when jsonb_typeof(j -> 'list') in ('object', 'array') then 'list' end;
      exit when x is null; j := j -> x;
    end if;
  end loop;
  -- до масиву; перший товар показує, які поля є у файлі (у JSON їх менше, ніж у xlsx: гривневої ціни й назв груп може не бути)
  if jsonb_typeof(j) = 'object' then select jsonb_agg(value) into j from jsonb_each(j) where jsonb_typeof(value) = 'object'; end if;
  if jsonb_typeof(j) is distinct from 'array' or jsonb_array_length(j) = 0 then raise exception 'Brain: у прайсі не знайдено товарів. Початок відповіді: %', left(t, 150); end if;
  select jsonb_object_agg(lower(k.key), k.value) into s from jsonb_each(j -> 0) k;
  if not (s ?| array['priceuah', 'price_uah']) then
    -- курс Brain: гривнева ціна трьох найдорожчих товарів, поділена на їхню ціну в прайсі (середнє з трьох значень)
    for r in select v ->> 'ProductID' pid, (v ->> 'PriceUSD')::numeric usd from jsonb_array_elements(j) v
        where v ->> 'ProductID' ~ '^\d+$' and v ->> 'PriceUSD' ~ '^\d+(\.\d+)?$' order by 2 desc limit 3 loop
      begin
        perform pg_sleep(0.5);
        q := public.zv_br_api_('GET', 'product/' || r.pid || '/' || p_sid) -> 'result';
        if (q ->> 'price_uah')::numeric > 0 and r.usd > 0 then ra := ra || (q ->> 'price_uah')::numeric / r.usd; end if;
      exception when others then x := sqlerrm; end;
    end loop;
    select percentile_disc(0.5) within group (order by u) into rate from unnest(ra) u;
    if rate is null then raise exception 'Brain: у прайсі немає гривневої ціни, і курс дізнатися не вдалося. % Поля прайсу: %', coalesce(x, ''), (select string_agg(k, ', ') from jsonb_object_keys(s) k); end if;
  end if;
  if not s ? 'categoryname' and s ? 'categoryid' then
    begin
      perform pg_sleep(0.5);
      select coalesce(jsonb_object_agg(c ->> 'categoryID', c ->> 'name'), '{}'::jsonb) into cats from jsonb_array_elements(public.zv_br_api_('GET', 'categories/' || p_sid || '?lang=ua') -> 'result') c where c ->> 'categoryID' is not null;
    exception when others then cats := '{}'::jsonb; end;
  end if;
  with l as (
    select (select jsonb_object_agg(lower(k.key), k.value) from jsonb_each(e.v) k) o from jsonb_array_elements(j) e(v) where jsonb_typeof(e.v) = 'object'
  ), f as (
    select public.zv_br_txt_(coalesce(o ->> 'code', o ->> 'product_code')) code,
      coalesce(nullif(public.zv_br_txt_(o ->> 'name'), ''), public.zv_br_txt_(concat_ws(' ', o ->> 'classname', o ->> 'vendor', o ->> 'model', o ->> 'article'))) nm,
      public.zv_br_txt_(coalesce(o ->> 'priceuah', o ->> 'price_uah', case when rate is not null and o ->> 'priceusd' ~ '^\d+(\.\d+)?$' then round((o ->> 'priceusd')::numeric * rate, 2)::text end)) buy,
      public.zv_br_txt_(coalesce(o ->> 'retailprice', o ->> 'retail_price_uah', nullif(regexp_replace(coalesce(o ->> 'recommendedprice', ''), '^0+(\.0+)?$', ''), ''))) rrp,
      public.zv_br_txt_(coalesce(o ->> 'available', o ->> 'stock')) st,
      public.zv_br_txt_(coalesce(o ->> 'categoryname', cats ->> (o ->> 'categoryid'), o ->> 'classname')) g, public.zv_br_txt_(o ->> 'vendor') br,
      public.zv_br_txt_(o ->> 'productid') pid from l
  )
  select count(*), string_agg(concat_ws(E'\t', code, nm, buy, rrp, st, g, br, pid), E'\n' order by code) into n, b from f where code <> '' and nm <> '' and buy <> '' and st !~ '^0+(\.0+)?$';
  if n = 0 then raise exception 'Brain: у прайсі немає товарів у наявності або бракує потрібних полів. Поля прайсу: %', (select string_agg(k, ', ') from jsonb_object_keys(s) k); end if;
  perform public.zv_br_put_(p_owner, 'Brain/прайс', jsonb_build_object('at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'n', n, 'rows', b));
  return n;
end $$;

create or replace function public.zv_br_cards_(p_owner uuid, p_sid text, p_ids int[]) returns void
language plpgsql security definer set search_path = '' as $$
declare j jsonb; it jsonb; nw jsonb;
begin
  j := public.zv_br_api_('POST', 'products/content/' || p_sid, 'lang=ua&productIDs=' || array_to_string(p_ids, ','));
  select jsonb_object_agg(v ->> 'product_code', jsonb_build_object(
      't', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'),
      'd', left(coalesce(nullif(trim(v ->> 'description'), ''), v ->> 'brief_description', ''), 12000), 'c', coalesce(v ->> 'country', ''),
      'p', (select coalesce(jsonb_agg(u order by pr), '[]'::jsonb) from (select coalesce(nullif(i ->> 'full_image', ''), nullif(i ->> 'large_image', ''), i ->> 'medium_image') u,
              coalesce(nullif(regexp_replace(i ->> 'priority', '\D', '', 'g'), '')::numeric, 0) pr
              from jsonb_array_elements(case when jsonb_typeof(v -> 'images') = 'array' then v -> 'images' else '[]'::jsonb end) i order by 2 limit 10) q where u is not null),
      'a', (select coalesce(jsonb_agg(jsonb_build_array(coalesce(nullif(o ->> 'OptionName', ''), o ->> 'FilterName'), '', o ->> 'ValueName')), '[]'::jsonb)
              from jsonb_array_elements(case when jsonb_typeof(v -> 'options') = 'array' then v -> 'options' else '[]'::jsonb end) o where coalesce(o ->> 'ValueName', '') <> '')))
    into nw from jsonb_array_elements(case when jsonb_typeof(j -> 'result' -> 'list') = 'array' then j -> 'result' -> 'list' else '[]'::jsonb end) v where coalesce(v ->> 'product_code', '') <> '';
  begin select (z.body::jsonb) -> 'items' into it from public.zv_data z where z.owner = p_owner and z.app = 'z9119-brain' and z.key = 'Brain/картки';
  exception when others then it := null; end;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into it from jsonb_each(coalesce(it, '{}'::jsonb)) e
    where e.value ->> 't' >= to_char(now() - interval '14 days', 'YYYY-MM-DD');
  perform public.zv_br_put_(p_owner, 'Brain/картки', jsonb_build_object('items', it || coalesce(nw, '{}'::jsonb)));
end $$;

create or replace function public.zv_br_run_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_brain; sid text; part int[]; n int; tg jsonb;
begin
  select * into v from public.zv_brain z where z.owner = p_owner for update skip locked;
  if not found or v.bad or coalesce(v.login, '') = '' then return; end if;
  update public.zv_brain z set try_at = now() where z.owner = p_owner;
  begin
    sid := public.zv_br_api_('POST', 'auth', 'login=' || extensions.urlencode(v.login) || '&password=' || v.pass) ->> 'result';
  exception when others then
    -- відмова API у вході: чекаємо нового логіна; збій зв’язку: спробуємо пізніше
    update public.zv_brain z set bad = (sqlerrm like 'Brain: %' and sqlerrm not like '%запит%' and sqlerrm !~* 'too many' and sqlerrm not like '%незрозуміла%'), err = 'Вхід не вдався. ' || sqlerrm where z.owner = p_owner;
    return;
  end;
  begin
    if v.targets is null then
      tg := public.zv_br_api_('GET', 'targets/' || sid) -> 'result';
      select coalesce(jsonb_agg(jsonb_build_object('id', x ->> 'targetID', 'name', x ->> 'name', 'region', x ->> 'region')), '[]'::jsonb) into v.targets
        from jsonb_array_elements(case when jsonb_typeof(tg) = 'array' then tg else '[]'::jsonb end) x;
      update public.zv_brain z set targets = v.targets where z.owner = p_owner;
      perform pg_sleep(1);
    end if;
    if cardinality(v.ids) > 0 then
      part := v.ids[1:40];
      perform public.zv_br_cards_(p_owner, sid, part);
      update public.zv_brain z set ids = z.ids[41:], err = null where z.owner = p_owner;
    end if;
    if v.want and v.target is not null then
      n := public.zv_br_price_(p_owner, sid, v.target);
      update public.zv_brain z set want = false, ok_at = now(), ok_n = n, err = null where z.owner = p_owner;
    end if;
  exception when others then
    -- не вдалося: прайс спробуємо за годину, вміст карток — за 10 хвилин
    update public.zv_brain z set err = sqlerrm where z.owner = p_owner;
  end;
end $$;

create or replace function public.zv_br_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid; k timestamp := now() at time zone 'Europe/Kyiv';
begin
  update public.zv_brain z set want = true where not z.bad and not z.want and z.target is not null and extract(hour from k) >= 7
    and (z.ok_at is null or (z.ok_at at time zone 'Europe/Kyiv')::date < k::date);
  for o in select z.owner from public.zv_brain z where not z.bad and coalesce(z.login, '') <> ''
      and (z.targets is null or cardinality(z.ids) > 0 or (z.want and z.target is not null))
      and (z.err is null or z.try_at is null or z.try_at < now() - case when cardinality(z.ids) > 0 then interval '10 minutes' else interval '1 hour' end) loop
    perform public.zv_br_run_(o);
  end loop;
end $$;

-- для програми: зберегти логін, пароль і пункт (лише власник даних). null — не міняти; p_login '' — видалити доступ.
create or replace function public.zv_br_key(p_login text, p_pass text, p_target int) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); l text := nullif(trim(coalesce(p_login, '')), '');
begin
  if me is null or not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'z9119') then raise exception 'Доступ Brain може зберегти лише власник даних'; end if;
  if p_login is not null and l is null then delete from public.zv_brain z where z.owner = me; return json_build_object('ok', true); end if;
  if l is not null and coalesce(p_pass, '') = '' then raise exception 'Впишіть пароль'; end if;
  if l is not null then
    insert into public.zv_brain(owner, login, pass) values (me, l, md5(p_pass))
      on conflict (owner) do update set login = excluded.login, pass = excluded.pass, bad = false, err = null, targets = null;
  end if;
  if p_target is not null then update public.zv_brain z set target = p_target, want = true, err = null where z.owner = me; end if;
  return json_build_object('ok', true);
end $$;

create or replace function public.zv_br_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_brain;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_brain z where z.owner = p_owner;
  return json_build_object('v', 2, 'key', coalesce(v.login, '') <> '', 'bad', coalesce(v.bad, false), 'target', v.target, 'targets', v.targets, 'want', coalesce(v.want, false),
    'ids', coalesce(cardinality(v.ids), 0), 'ok_at', v.ok_at, 'ok_n', v.ok_n, 'err', v.err);
end $$;

-- попросити свіжий прайс (p_ids null) або фото й описи для товарів; роботу виконає розклад протягом хвилини
create or replace function public.zv_br_ask(p_owner uuid, p_ids int[] default null) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_brain;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_brain z where z.owner = p_owner for update;
  if not found or v.bad then return json_build_object('key', found, 'bad', coalesce(v.bad, false)); end if;
  if p_ids is null then
    if v.ok_at > now() - interval '10 minutes' then return json_build_object('key', true, 'fresh', true); end if;
    update public.zv_brain z set want = true, err = null where z.owner = p_owner;
  else
    update public.zv_brain z set err = null, ids = (select coalesce(array_agg(x), '{}') from (select distinct x from unnest(z.ids || p_ids) x where x > 0 limit 1000) q) where z.owner = p_owner;
  end if;
  return json_build_object('key', true);
end $$;

revoke all on function public.zv_br_http_(text, text, text, int) from public, anon, authenticated;
revoke all on function public.zv_br_api_(text, text, text) from public, anon, authenticated;
revoke all on function public.zv_br_put_(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_br_txt_(text) from public, anon, authenticated;
revoke all on function public.zv_br_price_(uuid, text, int) from public, anon, authenticated;
revoke all on function public.zv_br_cards_(uuid, text, int[]) from public, anon, authenticated;
revoke all on function public.zv_br_run_(uuid) from public, anon, authenticated;
revoke all on function public.zv_br_tick() from public, anon, authenticated;
revoke all on function public.zv_br_key(text, text, int) from public, anon;
revoke all on function public.zv_br_state(uuid) from public, anon;
revoke all on function public.zv_br_ask(uuid, int[]) from public, anon;
grant execute on function public.zv_br_key(text, text, int) to authenticated;
grant execute on function public.zv_br_state(uuid) to authenticated;
grant execute on function public.zv_br_ask(uuid, int[]) to authenticated;

select cron.schedule('zv-brain', '* * * * *', $$select public.zv_br_tick()$$);
-- якщо попередня версія не змогла прочитати прайс, одразу пробуємо знову
update public.zv_brain set want = true, err = null where target is not null and err like '%прайс%';
