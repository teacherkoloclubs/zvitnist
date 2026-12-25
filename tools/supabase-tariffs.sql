-- Комісії Prom і Rozetka для «Постачання та замовлення» (9119): розділ «Прайси» рахує заробіток за чинною ставкою категорії.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: раз на тиждень (або за кнопкою в програмі) pg_cron бере відкриту таблицю комісій Prom (Google-таблиця з довідки support.prom.ua)
-- і, якщо підключено Rozetka (supabase-rozetka.sql), відсоток комісії ваших товарів з API продавця (GET /goods/all).
-- Результат лежить у zv_data (app 'z9119-tariff', ключі 'Комісії/prom' і 'Комісії/rozetka'). На платформах сервер нічого не змінює.
-- Якщо таблиця недоступна або змінила вигляд, лишаються попередні ставки, а помилку видно в «Категоріях».

create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

create table if not exists public.zv_tariff (
  owner uuid primary key references auth.users(id) on delete cascade,
  want boolean not null default true,
  try_at timestamptz,
  ok_at timestamptz, ok_n int, err text,     -- Prom
  rz_at timestamptz, rz_n int, rz_err text   -- Rozetka
);
alter table public.zv_tariff enable row level security;
revoke all on public.zv_tariff from anon, authenticated;

create or replace function public.zv_tr_get_(p_url text, p_token text, p_sec int) returns text
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', p_sec::text);
  r := extensions.http(row('GET', p_url, case when p_token is null then null else array[row('Authorization', 'Bearer ' || p_token)::extensions.http_header, row('Content-Language', 'uk')::extensions.http_header] end, null, null)::extensions.http_request);
  if r.status <> 200 then raise exception 'відповідь HTTP %', r.status; end if;
  return r.content;
end $$;

-- рядок змінюється лише тоді, коли змінились самі ставки
create or replace function public.zv_tr_put_(p_owner uuid, p_key text, p_rows text) returns void
language sql security definer set search_path = '' as $$
  insert into public.zv_data(owner, app, key, body, hash, ts, dev)
    values (p_owner, 'z9119-tariff', p_key, jsonb_build_object('at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), 'rows', p_rows)::text, md5(p_rows), (extract(epoch from clock_timestamp()) * 1000)::bigint, 'Комісії')
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash
$$;

-- Prom: «ID, категорія, Економ, Єдина комісія, Більше продажів, Турбо»
create or replace function public.zv_tr_prom_() returns text
language plpgsql security definer set search_path = '' as $$
declare t text; n int; b text;
begin
  t := public.zv_tr_get_('https://docs.google.com/spreadsheets/d/1mQ86nxmPTsEj23MAAu4bGn4iKtaX-yEIiKefu4SqvkA/gviz/tq?tqx=out:csv&gid=688167001&tq=select%20G,H,I,J,K,L', null, 60);
  select count(*), string_agg(concat_ws(E'\t', m[1], replace(regexp_replace(m[2], '\s+', ' ', 'g'), '""', '"'), m[3], m[4], m[5], m[6]), E'\n' order by m[1]) into n, b
    from regexp_split_to_table(t, '\r?\n') l, regexp_match(l, '^"?(\d+)"?,"?(.*?)"?,"?([\d.,]+%?)"?,"?([\d.,]+%?)"?,"?([\d.,]+%?)"?,"?([\d.,]+%?)"?$') m where m is not null;
  if n < 1000 then raise exception 'таблиця комісій має інший вигляд (прочитано рядків: %). Початок: %', n, left(t, 120); end if;
  return b;
end $$;

-- Rozetka: «артикул, код товару продавця, id категорії, категорія, комісія %»
create or replace function public.zv_tr_rz_(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare j jsonb; b text := ''; x text; pages int := 1;
begin
  for p in 1 .. 100 loop
    exit when p > pages;
    if p > 1 then perform pg_sleep(0.3); end if;
    j := public.zv_tr_get_('https://api-seller.rozetka.com.ua/goods/all?pageSize=100&page=' || p, p_token, 30)::jsonb;
    if coalesce(j ->> 'success', '') <> 'true' then raise exception '%', left(coalesce(j -> 'errors' ->> 'message', j::text), 200); end if;
    if p = 1 then pages := least(100, coalesce((j -> 'content' -> '_meta' ->> 'pageCount')::int, 1)); end if;
    select string_agg(concat_ws(E'\t', regexp_replace(coalesce(i ->> 'article', ''), '\s+', ' ', 'g'), regexp_replace(coalesce(i ->> 'price_offer_id', ''), '\s+', ' ', 'g'),
        coalesce(i -> 'rz_category' ->> 'id', ''), regexp_replace(coalesce(i -> 'rz_category' ->> 'title_ua', i -> 'rz_category' ->> 'title', ''), '\s+', ' ', 'g'), i ->> 'commission_percent'), E'\n') into x
      from jsonb_array_elements(case when jsonb_typeof(j -> 'content' -> 'items') = 'array' then j -> 'content' -> 'items' else '[]'::jsonb end) i where i ->> 'commission_percent' is not null;
    b := concat_ws(E'\n', nullif(b, ''), x);
  end loop;
  return b;
end $$;

create or replace function public.zv_tr_run_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare b text; tk text;
begin
  perform 1 from public.zv_tariff z where z.owner = p_owner for update skip locked;
  if not found then return; end if;
  update public.zv_tariff z set try_at = now(), want = false where z.owner = p_owner;
  begin
    b := public.zv_tr_prom_(); perform public.zv_tr_put_(p_owner, 'Комісії/prom', b);
    update public.zv_tariff z set ok_at = now(), ok_n = array_length(string_to_array(b, E'\n'), 1), err = null where z.owner = p_owner;
  exception when others then update public.zv_tariff z set err = left(sqlerrm, 300) where z.owner = p_owner; end;
  if to_regclass('public.zv_rozetka') is null then return; end if;
  begin
    execute 'select coalesce(nullif(z.token, ''''), z.api) from public.zv_rozetka z where z.owner = $1 and not z.bad' into tk using p_owner;
    if coalesce(tk, '') = '' then return; end if;
    b := public.zv_tr_rz_(tk); if b = '' then raise exception 'Rozetka не повернула жодної комісії'; end if;
    perform public.zv_tr_put_(p_owner, 'Комісії/rozetka', b);
    update public.zv_tariff z set rz_at = now(), rz_n = array_length(string_to_array(b, E'\n'), 1), rz_err = null where z.owner = p_owner;
  exception when others then update public.zv_tariff z set rz_err = left(sqlerrm, 300) where z.owner = p_owner; end;
end $$;

-- раз на тиждень; після помилки Prom — ще раз за 6 годин
create or replace function public.zv_tr_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_tariff z where z.want or z.try_at is null or z.try_at < now() - case when z.err is null then interval '7 days' else interval '6 hours' end loop
    perform public.zv_tr_run_(o);
  end loop;
end $$;

create or replace function public.zv_tr_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_tariff;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_tariff z where z.owner = p_owner;
  return json_build_object('v', 1, 'want', coalesce(v.want, false), 'ok_at', v.ok_at, 'ok_n', v.ok_n, 'err', v.err, 'rz_at', v.rz_at, 'rz_n', v.rz_n, 'rz_err', v.rz_err);
end $$;

create or replace function public.zv_tr_ask(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if exists (select 1 from public.zv_tariff z where z.owner = p_owner and z.err is null and z.ok_at > now() - interval '10 minutes') then return json_build_object('ok', true, 'fresh', true); end if;
  insert into public.zv_tariff(owner) values (p_owner) on conflict (owner) do update set want = true;
  return json_build_object('ok', true);
end $$;

revoke all on function public.zv_tr_get_(text, text, int) from public, anon, authenticated;
revoke all on function public.zv_tr_put_(uuid, text, text) from public, anon, authenticated;
revoke all on function public.zv_tr_prom_() from public, anon, authenticated;
revoke all on function public.zv_tr_rz_(text) from public, anon, authenticated;
revoke all on function public.zv_tr_run_(uuid) from public, anon, authenticated;
revoke all on function public.zv_tr_tick() from public, anon, authenticated;
revoke all on function public.zv_tr_state(uuid) from public, anon;
revoke all on function public.zv_tr_ask(uuid) from public, anon;
grant execute on function public.zv_tr_state(uuid) to authenticated;
grant execute on function public.zv_tr_ask(uuid) to authenticated;

-- перші ставки з’являться протягом хвилини
insert into public.zv_tariff(owner) select distinct d.owner from public.zv_data d where d.app = 'z9119' on conflict (owner) do update set want = true;
select cron.schedule('zv-tariff', '* * * * *', $$select public.zv_tr_tick()$$);
