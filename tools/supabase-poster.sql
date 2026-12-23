-- Poster для «Звітності»: запити до API Poster через сервер (build 297; build 299 — кілька акаунтів Poster, у кожного свій токен).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Навіщо: браузер не пускає сторінку напряму до joinposter.com (обмеження безпеки браузера, CORS),
-- тому «Чеки Poster» в «Аналітиці продажів», «Продажі Poster», «Чеки з Poster» КВВ і «Списання з Poster»
-- просять сервер виконати запит (функція zv_po_ask): сервер додає токен і надсилає запит через pg_net,
-- програма за секунду-дві забирає відповідь (zv_po_res).
-- Токен Poster лежить у таблиці zv_po без жодних прав для сайту; записати його може лише власник даних
-- (програма передає токен, який власник вставив у вікні Poster). Функція zv_po_ask дозволяє лише читання: точки, працівники,
-- товари й категорії меню, чеки, зміни каси, склади, списання, постачання й залишки (build 442, «Термін КЕГ»),
-- фінансові транзакції та їх категорії.
--
-- build 447: окрема функція zv_po_price змінює ціни модифікаторів техкарт (menu.updateProductPrice). Викликати її може
-- лише власник даних; програма робить це тільки після підтвердження у вікні «Термін КЕГ». Розклад цін не змінює.
--
-- build 304: розклад (pg_cron). Кожні 3 години сервер сам питає Poster для кожного збереженого токена:
-- чеки поточного місяця (у перші 3 дні — і минулого), списання та фінансові транзакції за минулий і поточний місяць,
-- точки, працівників, товари, склади й категорії. Відповіді лежать у zv_po_cache; програма при відкритті (на будь-якій
-- сторінці, у будь-кого з доступом) бере їх звідти одразу, без очікування Poster.

create extension if not exists pg_net;

create table if not exists public.zv_po (
  owner uuid primary key references auth.users(id) on delete cascade,
  token text,
  updated_at timestamptz not null default now()
);
alter table public.zv_po enable row level security;
revoke all on public.zv_po from anon, authenticated;

create table if not exists public.zv_po_call (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  method text not null,
  req bigint,
  st text not null default 'sent',    -- sent | done | error
  res text, err text,
  by_user uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists zv_po_call_owner on public.zv_po_call(owner, created_at);
alter table public.zv_po_call enable row level security;
revoke all on public.zv_po_call from anon, authenticated;
revoke all on sequence public.zv_po_call_id_seq from anon, authenticated;

-- для програми: чи є токен (сам токен не віддається)
create or replace function public.zv_po_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  return json_build_object('key', exists (select 1 from public.zv_po z where z.owner = p_owner and coalesce(z.token, '') <> '')
                                  or exists (select 1 from public.zv_po_tok t where t.owner = p_owner and coalesce(t.token, '') <> ''),
                           'accs', (select coalesce(json_agg(t.acc order by t.acc), '[]'::json) from public.zv_po_tok t where t.owner = p_owner and coalesce(t.token, '') <> ''));
end $$;

-- для програми: зберегти токен (лише власник даних; порожній — видалити)
create or replace function public.zv_po_key(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text := nullif(trim(coalesce(p_token, '')), '');
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'Токен може зберегти лише власник даних'; end if;
  if k is not null and k !~ '^[0-9]+:[0-9A-Za-z]+$' then raise exception 'Токен Poster має вигляд 123456:abcdef…'; end if;
  insert into public.zv_po(owner, token, updated_at) values (me, k, now())
    on conflict (owner) do update set token = excluded.token, updated_at = now();
  return json_build_object('ok', true);
end $$;

-- кілька акаунтів Poster (build 299): токен на кожен акаунт програми (acc: '' — основний, 'p2', 'p3' …)
create table if not exists public.zv_po_tok (
  owner uuid not null references auth.users(id) on delete cascade,
  acc text not null default '',
  token text,
  updated_at timestamptz not null default now(),
  primary key (owner, acc)
);
alter table public.zv_po_tok enable row level security;
revoke all on public.zv_po_tok from anon, authenticated;

-- для програми: попросити сервер виконати один запит до Poster. Повертає {id} (відповідь забирати zv_po_res), {nokey} або {err}.
-- p_token (необов’язково): токен з вікна програми — тоді запит іде з ним, а якщо запит робить власник, сервер запам’ятовує його для акаунта p_acc.
drop function if exists public.zv_po_ask(uuid, text, jsonb, text);
create or replace function public.zv_po_ask(p_owner uuid, p_method text, p_params jsonb default '{}'::jsonb, p_token text default null, p_acc text default '') returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); tok text; n int; i bigint; rid bigint; prm jsonb; k text := nullif(trim(coalesce(p_token, '')), ''); a text := coalesce(p_acc, '');
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  if p_method not in ('access.getSpots', 'access.getEmployees', 'menu.getProducts', 'dash.getTransactions',
                      'finance.getCashShifts', 'storage.getStorages', 'storage.getWastes',
                      'finance.getTransactions', 'finance.getCategories',
                      'menu.getCategories', 'storage.getSupplies', 'storage.getSupply', 'storage.getStorageLeftovers') then
    raise exception 'method not allowed';
  end if;
  if a !~ '^[a-z0-9]{0,12}$' then raise exception 'bad account'; end if;
  if k is not null and k !~ '^[0-9]+:[0-9A-Za-z]+$' then return json_build_object('err', 'Токен Poster має вигляд 123456:abcdef…'); end if;
  if k is not null and me = p_owner then
    insert into public.zv_po_tok(owner, acc, token, updated_at) values (me, a, k, now())
      on conflict (owner, acc) do update set token = excluded.token, updated_at = now()
      where public.zv_po_tok.token is distinct from excluded.token;
  end if;
  tok := coalesce(k, (select t.token from public.zv_po_tok t where t.owner = p_owner and t.acc = a),
                  case when a = '' then (select z.token from public.zv_po z where z.owner = p_owner) end);
  if coalesce(tok, '') = '' then return json_build_object('nokey', true); end if;
  select count(*) into n from public.zv_po_call c where c.owner = p_owner and c.created_at > now() - interval '1 minute';
  if n >= 60 then return json_build_object('err', 'Забагато запитів до Poster. Спробуйте за хвилину.'); end if;
  -- параметри — лише прості значення, як текст; токен додає сервер
  select coalesce(jsonb_object_agg(e.key, e.value #>> '{}'), '{}'::jsonb) into prm
    from jsonb_each(case when jsonb_typeof(p_params) = 'object' then p_params else '{}'::jsonb end) e
    where e.key ~ '^[a-z_A-Z]{1,40}$' and e.key <> 'token' and jsonb_typeof(e.value) in ('string', 'number', 'boolean');
  rid := net.http_get(url => 'https://joinposter.com/api/' || p_method, params => prm || jsonb_build_object('token', tok), timeout_milliseconds => 60000);
  insert into public.zv_po_call(owner, method, req, by_user) values (p_owner, p_method, rid, me) returning id into i;
  delete from public.zv_po_call c where c.owner = p_owner and c.created_at < now() - interval '1 day';
  return json_build_object('id', i);
end $$;

-- build 447: змінити ціни модифікаторів техкарт. p_items — [{"id": "123", "price": 40}], до 40 рядків, ціна 1–5000 грн.
-- build 448: у рядку може бути spot_id; p_products — [{"id", "spot_id", "price": 0}]: товар, якому належать модифікатори,
-- лише з основною ціною 0 (іншу основну ціну функція не приймає); p_token — той самий токен, яким програма прочитала ціну.
-- Лише власник. Відповідь забирати zv_po_res.
drop function if exists public.zv_po_price(text, jsonb);
create or replace function public.zv_po_price(p_acc text, p_items jsonb, p_products jsonb default '[]'::jsonb, p_token text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); a text := coalesce(p_acc, ''); tok text; n int; i bigint; rid bigint; e jsonb; mods jsonb := '[]'::jsonb; prods jsonb := '[]'::jsonb; k text := nullif(trim(coalesce(p_token, '')), ''); bd jsonb;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'no access'; end if;
  if a !~ '^[a-z0-9]{0,12}$' then raise exception 'bad account'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'bad items'; end if;
  if jsonb_array_length(p_items) not between 1 and 40 then raise exception 'bad items'; end if;
  for e in select x from jsonb_array_elements(p_items) x loop
    if coalesce(e ->> 'id', '') !~ '^[0-9]{1,12}$' or coalesce(e ->> 'price', '') !~ '^[0-9]{1,4}([.][0-9]{1,2})?$' or coalesce(e ->> 'spot_id', '1') !~ '^[0-9]{1,9}$' then raise exception 'bad items'; end if;
    if (e ->> 'price')::numeric not between 1 and 5000 then raise exception 'bad price'; end if;
    mods := mods || jsonb_build_array(jsonb_build_object('id', (e ->> 'id')::bigint, 'price', (e ->> 'price')::numeric)
      || case when e ->> 'spot_id' is null then '{}'::jsonb else jsonb_build_object('spot_id', (e ->> 'spot_id')::bigint) end);
  end loop;
  if jsonb_typeof(coalesce(p_products, '[]'::jsonb)) <> 'array' then raise exception 'bad products'; end if;
  if jsonb_array_length(coalesce(p_products, '[]'::jsonb)) > 10 then raise exception 'bad products'; end if;
  for e in select x from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) x loop
    if coalesce(e ->> 'id', '') !~ '^[0-9]{1,12}$' or coalesce(e ->> 'spot_id', '') !~ '^[0-9]{1,9}$' or coalesce(e ->> 'price', '') <> '0' then raise exception 'bad products'; end if;
    prods := prods || jsonb_build_object('id', (e ->> 'id')::bigint, 'spot_id', (e ->> 'spot_id')::bigint, 'price', 0);
  end loop;
  bd := jsonb_build_object('modifications', mods) || case when jsonb_array_length(prods) = 0 then '{}'::jsonb else jsonb_build_object('products', prods) end;
  if k is not null and k !~ '^[0-9]+:[0-9A-Za-z]+$' then return json_build_object('err', 'Токен Poster має вигляд 123456:abcdef…'); end if;
  tok := coalesce(k, (select t.token from public.zv_po_tok t where t.owner = me and t.acc = a),
                  case when a = '' then (select z.token from public.zv_po z where z.owner = me) end);
  if coalesce(tok, '') = '' then return json_build_object('nokey', true); end if;
  select count(*) into n from public.zv_po_call c where c.owner = me and c.created_at > now() - interval '1 minute';
  if n >= 60 then return json_build_object('err', 'Забагато запитів до Poster. Спробуйте за хвилину.'); end if;
  rid := net.http_post(url => 'https://joinposter.com/api/menu.updateProductPrice', body => bd,
                       params => jsonb_build_object('token', tok), headers => '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds => 60000);
  insert into public.zv_po_call(owner, method, req, by_user) values (me, 'menu.updateProductPrice', rid, me) returning id into i;
  return json_build_object('id', i);
end $$;
revoke all on function public.zv_po_price(text, jsonb, jsonb, text) from public, anon;
grant execute on function public.zv_po_price(text, jsonb, jsonb, text) to authenticated;

create or replace function public.zv_po_collect_(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.zv_po_call; r record; tok text; body text;
begin
  select * into c from public.zv_po_call x where x.id = p_id for update skip locked;
  if not found or c.st <> 'sent' or c.req is null then return; end if;
  select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = c.req;
  if not found then
    if c.created_at < now() - interval '2 minutes' then
      update public.zv_po_call x set st = 'error', err = 'Poster не відповів вчасно', updated_at = now() where x.id = p_id;
    end if;
    return;
  end if;
  if r.status_code between 200 and 299 and r.content is not null then
    body := r.content;
    for tok in select t.token from public.zv_po_tok t where t.owner = c.owner and coalesce(t.token, '') <> ''
               union select z.token from public.zv_po z where z.owner = c.owner and coalesce(z.token, '') <> '' loop
      body := replace(body, tok, '');
    end loop;
    update public.zv_po_call x set st = 'done', res = body, err = null, updated_at = now() where x.id = p_id;
  else
    update public.zv_po_call x set st = 'error', err = coalesce(nullif(r.error_msg, ''), case when r.timed_out then 'Poster не відповів вчасно' end, 'HTTP ' || coalesce(r.status_code::text, '?')), updated_at = now() where x.id = p_id;
  end if;
end $$;

-- для програми: забрати відповіді, що вже прийшли (res — текст JSON від Poster)
create or replace function public.zv_po_res(p_owner uuid, p_ids bigint[]) returns json
language plpgsql security definer set search_path = '' as $$
declare i bigint;
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  foreach i in array coalesce(p_ids, array[]::bigint[]) loop
    perform public.zv_po_collect_(c.id) from public.zv_po_call c where c.id = i and c.owner = p_owner;
  end loop;
  return coalesce((select json_agg(json_build_object('id', c.id, 'st', c.st, 'res', c.res, 'err', c.err) order by c.id)
                   from public.zv_po_call c where c.owner = p_owner and c.id = any(p_ids)), '[]'::json);
end $$;

revoke all on function public.zv_po_state(uuid) from public, anon;
revoke all on function public.zv_po_key(text) from public, anon;
revoke all on function public.zv_po_ask(uuid, text, jsonb, text, text) from public, anon;
revoke all on function public.zv_po_collect_(bigint) from public, anon, authenticated;
revoke all on function public.zv_po_res(uuid, bigint[]) from public, anon;
grant execute on function public.zv_po_state(uuid) to authenticated;
grant execute on function public.zv_po_key(text) to authenticated;
grant execute on function public.zv_po_ask(uuid, text, jsonb, text, text) to authenticated;
grant execute on function public.zv_po_res(uuid, bigint[]) to authenticated;


-- ============ build 304: розклад — дані Poster без відкритої програми ============
create extension if not exists pg_cron;

create table if not exists public.zv_po_cache (
  owner uuid not null references auth.users(id) on delete cascade,
  acc text not null default '',
  method text not null,
  prm jsonb not null default '{}'::jsonb,
  req bigint, res text, err text,
  at timestamptz, asked_at timestamptz,
  primary key (owner, acc, method, prm)
);
alter table public.zv_po_cache enable row level security;
revoke all on public.zv_po_cache from anon, authenticated;

-- поставити один запит розкладу в чергу pg_net
create or replace function public.zv_po_q_(p_owner uuid, p_acc text, p_tok text, p_method text, p_prm jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare rid bigint;
begin
  rid := net.http_get(url => 'https://joinposter.com/api/' || p_method, params => p_prm || jsonb_build_object('token', p_tok), timeout_milliseconds => 60000);
  insert into public.zv_po_cache(owner, acc, method, prm, req, asked_at) values (p_owner, p_acc, p_method, p_prm, rid, now())
    on conflict (owner, acc, method, prm) do update set req = excluded.req, asked_at = now();
end $$;

-- кожні 3 години: усі токени, усі потрібні запити (параметри такі самі, як у програми, — тоді програма знаходить відповідь у кеші)
create or replace function public.zv_po_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare t record; d date := (now() at time zone 'Europe/Kyiv')::date; m0 date; mk date; f text; td text; n int; pg int; cnt numeric; base jsonb;
begin
  m0 := date_trunc('month', d)::date; f := to_char((m0 - interval '1 month')::date, 'YYYYMMDD'); td := to_char(d, 'YYYYMMDD');
  for t in select x.owner, x.acc, x.token from public.zv_po_tok x where coalesce(x.token, '') <> ''
           union select z.owner, '', z.token from public.zv_po z where coalesce(z.token, '') <> ''
             and not exists (select 1 from public.zv_po_tok y where y.owner = z.owner and y.acc = '' and coalesce(y.token, '') <> '') loop
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'access.getSpots', '{}'::jsonb);
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'access.getEmployees', '{}'::jsonb);
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'menu.getProducts', '{}'::jsonb);
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'storage.getStorages', '{}'::jsonb);
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'finance.getCategories', '{}'::jsonb);
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'storage.getWastes', jsonb_build_object('dateFrom', f, 'dateTo', td));
    perform public.zv_po_q_(t.owner, t.acc, t.token, 'finance.getTransactions', jsonb_build_object('dateFrom', f, 'dateTo', td));
    foreach mk in array case when extract(day from d) <= 3 then array[m0, (m0 - interval '1 month')::date] else array[m0] end loop
      base := jsonb_build_object('dateFrom', to_char(mk, 'YYYYMMDD'), 'dateTo', to_char((mk + interval '1 month' - interval '1 day')::date, 'YYYYMMDD'),
                                 'include_products', 'true', 'status', '2', 'per_page', '1000');
      -- скільки сторінок по 1000 чеків: за кількістю з минулої відповіді (+1 про запас, якщо майже повна)
      select (c.res::jsonb -> 'response' ->> 'count')::numeric into cnt from public.zv_po_cache c
        where c.owner = t.owner and c.acc = t.acc and c.method = 'dash.getTransactions' and c.prm = base || jsonb_build_object('page', '1') and c.res is not null and c.res like '{%';
      n := least(20, greatest(1, ceil(coalesce(cnt, 0) / 1000.0)::int + case when coalesce(cnt, 0) % 1000 > 800 then 1 else 0 end));
      for pg in 1..n loop perform public.zv_po_q_(t.owner, t.acc, t.token, 'dash.getTransactions', base || jsonb_build_object('page', pg::text)); end loop;
    end loop;
  end loop;
exception when others then raise warning 'zv_po_tick: %', sqlerrm;
end $$;

-- забрати відповіді, що прийшли (токен із тексту прибирається; стара відповідь лишається, доки не прийде нова)
create or replace function public.zv_po_cache_collect() returns void
language plpgsql security definer set search_path = '' as $$
declare c record; r record; tok text; body text;
begin
  for c in select * from public.zv_po_cache x where x.req is not null loop
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = c.req;
    if not found then
      if c.asked_at < now() - interval '10 minutes' then update public.zv_po_cache x set req = null, err = 'Poster не відповів вчасно' where x.owner = c.owner and x.acc = c.acc and x.method = c.method and x.prm = c.prm; end if;
      continue;
    end if;
    if r.status_code between 200 and 299 and r.content is not null and r.content not like '%"error"%' then
      body := r.content;
      for tok in select t.token from public.zv_po_tok t where t.owner = c.owner and coalesce(t.token, '') <> ''
                 union select z.token from public.zv_po z where z.owner = c.owner and coalesce(z.token, '') <> '' loop
        body := replace(body, tok, '');
      end loop;
      update public.zv_po_cache x set req = null, res = body, err = null, at = now() where x.owner = c.owner and x.acc = c.acc and x.method = c.method and x.prm = c.prm;
    else
      update public.zv_po_cache x set req = null, err = coalesce(nullif(r.error_msg, ''), left(r.content, 300), 'HTTP ' || coalesce(r.status_code::text, '?'))
        where x.owner = c.owner and x.acc = c.acc and x.method = c.method and x.prm = c.prm;
    end if;
  end loop;
  delete from public.zv_po_cache x where x.at < now() - interval '40 days' and x.req is null;
end $$;

-- для програми: готова відповідь розкладу для такого самого запиту ({} — немає)
create or replace function public.zv_po_cached(p_owner uuid, p_acc text, p_method text, p_params jsonb default '{}'::jsonb) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v_prm jsonb; c record;
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  select coalesce(jsonb_object_agg(e.key, e.value #>> '{}'), '{}'::jsonb) into v_prm
    from jsonb_each(case when jsonb_typeof(p_params) = 'object' then p_params else '{}'::jsonb end) e
    where e.key ~ '^[a-z_A-Z]{1,40}$' and e.key <> 'token' and jsonb_typeof(e.value) in ('string', 'number', 'boolean');
  select x.res, x.at into c from public.zv_po_cache x where x.owner = p_owner and x.acc = coalesce(p_acc, '') and x.method = p_method and x.prm = v_prm and x.res is not null;
  if not found then return '{}'::json; end if;
  return json_build_object('res', c.res, 'at', c.at);
end $$;

revoke all on function public.zv_po_q_(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_po_tick() from public, anon, authenticated;
revoke all on function public.zv_po_cache_collect() from public, anon, authenticated;
revoke all on function public.zv_po_cached(uuid, text, text, jsonb) from public, anon;
grant execute on function public.zv_po_cached(uuid, text, text, jsonb) to authenticated;

-- розклад: о 15-й хвилині кожної 3-ї години запити, забирати відповіді — кожні 5 хвилин
select cron.schedule('zv-po-tick', '15 */3 * * *', $$select public.zv_po_tick()$$);
select cron.schedule('zv-po-collect', '*/5 * * * *', $$select public.zv_po_cache_collect()$$);
select public.zv_po_tick();
