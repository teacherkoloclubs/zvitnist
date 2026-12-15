-- Checkbox (програмний РРО) для «Постачання та замовлення» (9119): фіскальні чеки продажу й повернення.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: програма ставить чек у чергу (таблиця zv_cb_job) і кілька секунд «підганяє» його функцією zv_cb_step.
-- Кожен крок — один запит до api.checkbox.ua через pg_net: вхід касира → перевірка зміни → відкриття зміни → чек → статус чеку.
-- Якщо програму закрили посеред роботи, чергу доводить до кінця розклад pg_cron (кожні 20 секунд).
-- Увечері (час «Закривати зміну о», за Києвом) розклад сам закриває зміну, якщо цього дня були чеки.
-- Якщо ввімкнено «Автоматичний чек після оплати через Нову пошту», розклад сам створює чек «Післяплата Нова пошта»
-- для замовлень «Онлайн продажі», за якими НП підтвердила отримання грошей і чеку ще немає (лише для оплат після ввімкнення).
-- Ключ ліцензії каси, логін/пароль або PIN касира лежать у таблиці zv_cb без жодних прав для сайту:
-- прочитати їх через сайт не можна, записати може лише власник даних (функція zv_cb_cfg).
-- Повторне надсилання того самого чеку безпечне: id чеку задає програма, Checkbox удруге такий чек не створює.
-- Кожні 10 хвилин сервер також забирає з Checkbox усі чеки каси за останні 3 дні (GET /receipts/search, і ті, що створено
-- не з програми: у кабінеті Checkbox, через Prom, Rozetka чи інший сервіс) і кладе їх у рядок zv_data
-- (app 'z9119-cb', key 'Checkbox/чеки'). Програма сама прив’язує такі чеки до замовлень «Онлайн продажі».
-- Ці самі чеки «Звітність» підсумовує по днях (дата відкриття зміни) у «Журнал продаж» → колонки «Інтернет-магазин 9119»
-- (готівка / б/г / повернення), тож Excel-звіт ПРРО для цієї каси імпортувати не треба. Після першого запуску сервер один раз
-- дозавантажує всі чеки з початку попереднього місяця (по 100 за крок), далі — кожні 10 хвилин за останні 3 дні.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_cb (
  owner uuid primary key references auth.users(id) on delete cascade,
  lic text, login text, pass text, pin text, akey text,
  api text not null default 'https://api.checkbox.ua',
  lab_card text not null default 'Безготівкова оплата',
  lab_cod text not null default 'Післяплата Нова пошта',
  lab_cash text not null default 'Готівка',
  close_at text not null default '22:00',
  auto_close boolean not null default true,
  token text, token_at timestamptz,
  shift_id text, shift_st text, shift_at timestamptz, shift_chk timestamptz,
  req bigint, req_op text, req_job uuid, req_at timestamptz,
  last_sell timestamptz, close_day date,
  err text, err_at timestamptz
);
alter table public.zv_cb enable row level security;
revoke all on public.zv_cb from anon, authenticated;

create table if not exists public.zv_cb_job (
  id uuid primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  kind text not null,              -- sell | return | close
  ref text,                        -- id замовлення / повернення в програмі
  payload jsonb,
  st text not null default 'new',  -- new | sent | done | error
  res jsonb, err text, tries int not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), polled_at timestamptz
);
create index if not exists zv_cb_job_owner on public.zv_cb_job(owner, st, created_at);
alter table public.zv_cb_job add column if not exists auto boolean not null default false;
alter table public.zv_cb add column if not exists auto_np boolean not null default false;
alter table public.zv_cb add column if not exists np_hash text;
alter table public.zv_cb add column if not exists np_scan timestamptz;
alter table public.zv_cb add column if not exists rs_at timestamptz;   -- коли востаннє питали список чеків каси
alter table public.zv_cb add column if not exists rs_ok timestamptz;
alter table public.zv_cb add column if not exists rs_err text;
alter table public.zv_cb add column if not exists rf_off int not null default 0;   -- дозавантаження чеків з початку попереднього місяця
alter table public.zv_cb add column if not exists rf_done timestamptz;

-- автоматичні чеки після оплати через Нову пошту: які ТТН уже оброблено (skip = була оплачена ще до ввімкнення або чек уже є)
create table if not exists public.zv_cb_np (
  owner uuid not null references auth.users(id) on delete cascade,
  ttn text not null, st text not null, job uuid, at timestamptz not null default now(),
  primary key (owner, ttn)
);
alter table public.zv_cb_np enable row level security;
revoke all on public.zv_cb_np from anon, authenticated;
alter table public.zv_cb_job enable row level security;
revoke all on public.zv_cb_job from anon, authenticated;

-- рядки чеку з товарів замовлення (як у програмі: ціна в копійках, кількість у тисячних;
-- рядок з цілою кількістю, сума якого не ділиться націло, розбивається на два, щоб сума чеку точно збіглася)
create or replace function public.zv_cb_goods_(p_items jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare i jsonb; q bigint; sm bigint; n bigint; b bigint; rm bigint; code text; nm text; out jsonb := '[]'::jsonb; qn numeric; pr numeric;
begin
  for i in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    begin qn := nullif(regexp_replace(replace(coalesce(i ->> 'qty', ''), ',', '.'), '[^0-9.\-]', '', 'g'), '')::numeric; exception when others then qn := null; end;
    begin pr := nullif(regexp_replace(replace(coalesce(i ->> 'price', ''), ',', '.'), '[^0-9.\-]', '', 'g'), '')::numeric; exception when others then pr := null; end;
    nm := coalesce(nullif(i ->> 'name', ''), i ->> 'art'); code := coalesce(nullif(i ->> 'art', ''), nm);
    if nm is null or coalesce(qn, 0) <= 0 then continue; end if;
    q := round(qn * 1000); sm := round(round(qn * coalesce(pr, 0), 2) * 100);
    if q % 1000 = 0 then
      n := q / 1000; b := floor(sm::numeric / n); rm := sm - b * n;
      if n - rm > 0 then out := out || jsonb_build_object('good', jsonb_build_object('code', left(code, 64), 'name', left(nm, 250), 'price', b), 'quantity', (n - rm) * 1000); end if;
      if rm > 0 then out := out || jsonb_build_object('good', jsonb_build_object('code', left(code, 64), 'name', left(nm, 250), 'price', b + 1), 'quantity', rm * 1000); end if;
    else
      out := out || jsonb_build_object('good', jsonb_build_object('code', left(code, 64), 'name', left(nm, 250), 'price', round(sm * 1000.0 / q)), 'quantity', q);
    end if;
  end loop;
  return out;
end $$;

-- чи підтвердила Нова пошта отримання грошей (як npPaid у програмі)
create or replace function public.zv_cb_np_paid_(it jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select it is not null and (coalesce((it ->> 'cod')::numeric, 0) > 0 or coalesce((it ->> 'ap')::numeric, 0) > 0) and (
    coalesce((it ->> 'c')::int, 0) = 11
    or (coalesce((it ->> 'ap')::numeric, 0) > 0 and coalesce((it ->> 'c')::int, 0) = 10)
    or (coalesce((it ->> 'ap')::numeric, 0) > 0 and coalesce(it ->> 'gm', '') ~* '(видан|виплач|зарахов|перерах|успіш|сплач)' and coalesce(it ->> 'gm', '') !~* '(не |відмов|скасов)'))
$$;

-- знайти оплачені через НП замовлення «Онлайн продажі» без чеку і поставити чеки в чергу.
-- p_base = true: лише позначити вже оплачені (під час увімкнення), чеків не створювати
create or replace function public.zv_cb_auto_(p_owner uuid, p_base boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_cb; nh text; nb jsonb; o jsonb; t text; it jsonb; g jsonb; tot bigint; jid uuid; h text; n int := 0;
begin
  select * into v from public.zv_cb z where z.owner = p_owner;
  if not found or (not p_base and (not v.auto_np or coalesce(v.lic, '') = '')) then return 0; end if;
  select d.hash, d.body::jsonb -> 'items' into nh, nb from public.zv_data d where d.owner = p_owner and d.app = 'z9119-np' and d.key = 'НП/статуси';
  if nb is null then return 0; end if;
  if not p_base and v.np_hash is not distinct from nh and v.np_scan > now() - interval '15 minutes' then return 0; end if;
  for o in select x from public.zv_data d, lateral jsonb_array_elements(coalesce(d.body::jsonb -> 'n9orders', '[]'::jsonb)) x
           where d.owner = p_owner and d.app = 'z9119' and d.key = 'Замовлення 9119/замовлення-9119.json' loop
    t := regexp_replace(coalesce(o ->> 'ttn', ''), '\D', '', 'g');
    if length(t) < 11 or coalesce(o ->> 'cancel', 'false') = 'true' then continue; end if;
    it := nb -> t;
    if not public.zv_cb_np_paid_(it) then continue; end if;
    if exists (select 1 from public.zv_cb_np c where c.owner = p_owner and c.ttn = t) then continue; end if;
    -- build 68: чек уже фіскалізовано на самій платформі (Prom / Rozetka / Епіцентр) — другий чек не робимо
    -- 9119 build 108: б/г (безготівка за рахунком) не фіскалізується
    if p_base or coalesce(o -> 'cb' ->> 'st', '') in ('done', 'send') or jsonb_typeof(o -> 'mkFc') = 'object' or coalesce(o ->> 'payT', '') = 'bg'
       or exists (select 1 from public.zv_cb_job j where j.owner = p_owner and j.kind = 'sell' and j.ref = o ->> 'id' and j.st <> 'error') then
      insert into public.zv_cb_np(owner, ttn, st) values (p_owner, t, 'skip') on conflict do nothing; continue;
    end if;
    g := public.zv_cb_goods_(o -> 'items');
    if jsonb_array_length(g) = 0 then continue; end if;
    select sum(round((e -> 'good' ->> 'price')::numeric * (e ->> 'quantity')::numeric / 1000)) into tot from jsonb_array_elements(g) e;
    h := md5('np:' || p_owner::text || ':' || (o ->> 'id'));  -- постійний id (формат UUID v4): удруге той самий чек не створиться
    jid := (substr(h, 1, 12) || '4' || substr(h, 14, 3) || substr('89ab', (('x' || substr(h, 17, 1))::bit(4)::int % 4) + 1, 1) || substr(h, 18, 15))::uuid;
    insert into public.zv_cb_job(id, owner, kind, ref, payload, auto)
      values (jid, p_owner, 'sell', o ->> 'id', jsonb_build_object('goods', g, 'payments', jsonb_build_array(jsonb_build_object('type', 'CASHLESS', 'value', tot, 'label', v.lab_cod))), true)
      on conflict (id) do nothing;
    insert into public.zv_cb_np(owner, ttn, st, job) values (p_owner, t, 'queued', jid) on conflict do nothing;
    n := n + 1;
  end loop;
  update public.zv_cb z set np_hash = nh, np_scan = now() where z.owner = p_owner;
  return n;
end $$;

-- текст помилки з відповіді Checkbox
create or replace function public.zv_cb_err_(j jsonb, code int, emsg text) returns text
language sql immutable set search_path = '' as $$
  select left(coalesce(
    nullif(j ->> 'message', ''),
    case when jsonb_typeof(j -> 'detail') = 'array' then (select string_agg(coalesce(e ->> 'msg', e::text), '; ') from jsonb_array_elements(j -> 'detail') e) end,
    nullif(j ->> 'detail', ''), nullif(emsg, ''),
    'HTTP ' || coalesce(code::text, '?')), 500)
$$;

-- чеки каси з Checkbox (усі, і створені не з програми) → рядок 'Checkbox/чеки' {items:{id:{t,s,fc,sr,fd,cr,sum,url,pay,g,h,f,ca}}}
create or replace function public.zv_cb_rs_save_(p_owner uuid, p_list jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare items jsonb; x jsonb; n int := 0; h text; nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint; kyiv text; so text;
begin
  begin
    select (z.body::jsonb) -> 'items' into items from public.zv_data z where z.owner = p_owner and z.app = 'z9119-cb' and z.key = 'Checkbox/чеки' for update;
  exception when others then items := null; end;
  items := coalesce(items, '{}'::jsonb);
  for x in select * from jsonb_array_elements(case when jsonb_typeof(p_list) = 'array' then p_list else '[]'::jsonb end) loop
    if coalesce(x ->> 'id', '') = '' then continue; end if;
    begin kyiv := to_char((x ->> 'created_at')::timestamptz at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'); exception when others then kyiv := left(x ->> 'created_at', 16); end;
    begin so := to_char(nullif(x -> 'shift' ->> 'opened_at', '')::timestamptz at time zone 'Europe/Kyiv', 'YYYY-MM-DD'); exception when others then so := null; end;
    items := items || jsonb_build_object(x ->> 'id', jsonb_strip_nulls(jsonb_build_object(
      't', x ->> 'type', 's', x ->> 'status', 'fc', x ->> 'fiscal_code', 'sr', x -> 'serial', 'fd', x ->> 'fiscal_date', 'cr', kyiv,
      'sum', x -> 'total_sum', 'url', x ->> 'tax_url', 'rel', x ->> 'related_receipt_id', 'h', nullif(x ->> 'header', ''), 'f', nullif(x ->> 'footer', ''),
      'ca', x -> 'shift' -> 'cashier' ->> 'full_name', 'rs', nullif(x -> 'rest', '0'::jsonb),
      'so', so,
      'fn', coalesce(x -> 'shift' -> 'cash_register' ->> 'fiscal_number', x -> 'cash_register' ->> 'fiscal_number'),
      'pay', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('t', p ->> 'type', 'l', p ->> 'label', 'v', p -> 'value')))
              from jsonb_array_elements(case when jsonb_typeof(x -> 'payments') = 'array' then x -> 'payments' else '[]'::jsonb end) p),
      'g', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('n', g -> 'good' ->> 'name', 'c', g -> 'good' ->> 'code', 'q', g -> 'quantity', 's', g -> 'sum')))
            from jsonb_array_elements(case when jsonb_typeof(x -> 'goods') = 'array' then x -> 'goods' else '[]'::jsonb end) g))));
    n := n + 1;
  end loop;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into items from jsonb_each(items) e
    where coalesce(e.value ->> 'cr', '9999') >= to_char(least(now() - interval '45 days', date_trunc('month', now() at time zone 'Europe/Kyiv') - interval '1 month'), 'YYYY-MM-DD');
  h := md5(items::text);
  insert into public.zv_data(owner, app, key, body, hash, ts, dev)
    values (p_owner, 'z9119-cb', 'Checkbox/чеки', jsonb_build_object('type', 'z9119-cb', 'ts', nowms,
      'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'items', items)::text, h, nowms, 'Checkbox')
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
    where public.zv_data.hash is distinct from excluded.hash;
  return n;
end $$;

-- заголовки запиту до Checkbox
create or replace function public.zv_cb_hdr_(v public.zv_cb, auth boolean) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'Content-Type', 'application/json', 'Accept', 'application/json',
    'X-Client-Name', 'Zvitnist-9119', 'X-Client-Version', '1',
    'X-License-Key', nullif(v.lic, ''), 'X-Access-Key', nullif(v.akey, ''),
    'Authorization', case when auth and v.token is not null then 'Bearer ' || v.token end))
$$;

create or replace function public.zv_cb_fail_(p_owner uuid, msg text) returns void
language sql security definer set search_path = '' as $$
  update public.zv_cb_job j set st = 'error', err = msg, updated_at = now() where j.owner = p_owner and j.st = 'new';
$$;

-- один крок: забрати відповідь на попередній запит і, якщо є робота, надіслати наступний
create or replace function public.zv_cb_step_(p_owner uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_cb; r record; j jsonb; code int; jb public.zv_cb_job; op text; rid bigint; msg text; base text;
begin
  select * into v from public.zv_cb z where z.owner = p_owner for update skip locked;
  if not found then return 'busy'; end if;
  base := rtrim(coalesce(nullif(v.api, ''), 'https://api.checkbox.ua'), '/') || '/api/v1/';

  -- 1. відповідь на попередній запит
  if v.req is not null then
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = v.req;
    if not found then
      if v.req_at > now() - interval '90 seconds' then return 'wait'; end if;
      update public.zv_cb z set req = null, req_op = null, req_job = null, err = 'Checkbox не відповів', err_at = now() where z.owner = p_owner;
      return 'timeout';
    end if;
    code := r.status_code;
    begin j := r.content::jsonb; exception when others then j := null; end;
    op := v.req_op;
    update public.zv_cb z set req = null, req_op = null, req_job = null where z.owner = p_owner;
    if v.req_job is not null then select * into jb from public.zv_cb_job x where x.id = v.req_job; end if;

    if code = 401 and op <> 'signin' then
      update public.zv_cb z set token = null, token_at = null where z.owner = p_owner;
    elsif op = 'signin' then
      if code between 200 and 299 and coalesce(j ->> 'access_token', '') <> '' then
        update public.zv_cb z set token = j ->> 'access_token', token_at = now(), err = null where z.owner = p_owner;
      else
        msg := 'Вхід касира: ' || public.zv_cb_err_(j, code, r.error_msg);
        update public.zv_cb z set err = msg, err_at = now() where z.owner = p_owner;
        perform public.zv_cb_fail_(p_owner, msg);
        update public.zv_cb_job x set st = 'error', err = msg, updated_at = now() where x.owner = p_owner and x.kind = 'close' and x.st = 'sent';
        return 'signin-error';
      end if;
    elsif op = 'shift' then
      if code between 200 and 299 then
        if j is null or jsonb_typeof(j) <> 'object' or coalesce(j ->> 'status', 'CLOSED') = 'CLOSED' then
          update public.zv_cb z set shift_id = null, shift_st = 'CLOSED', shift_chk = now() where z.owner = p_owner;
          update public.zv_cb_job x set st = 'done', res = jsonb_build_object('closed', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS')), updated_at = now()
            where x.owner = p_owner and x.kind = 'close' and x.st = 'sent';
        else
          update public.zv_cb z set shift_id = j ->> 'id', shift_st = j ->> 'status', shift_chk = now(),
            shift_at = coalesce(nullif(j ->> 'opened_at', '')::timestamptz, z.shift_at) where z.owner = p_owner;
        end if;
      else
        msg := 'Зміна: ' || public.zv_cb_err_(j, code, r.error_msg);
        update public.zv_cb z set err = msg, err_at = now() where z.owner = p_owner;
        perform public.zv_cb_fail_(p_owner, msg);
        return 'shift-error';
      end if;
    elsif op = 'open' then
      if code between 200 and 299 then
        update public.zv_cb z set shift_id = j ->> 'id', shift_st = coalesce(j ->> 'status', 'CREATED'), shift_at = now(), shift_chk = now(), err = null where z.owner = p_owner;
      elsif code = 400 then  -- найчастіше: зміну вже відкрито; перевіримо ще раз
        update public.zv_cb z set shift_st = null, shift_chk = null, err = 'Відкриття зміни: ' || public.zv_cb_err_(j, code, r.error_msg), err_at = now() where z.owner = p_owner;
        update public.zv_cb_job x set tries = x.tries + 1 where x.owner = p_owner and x.st = 'new' and x.kind in ('sell', 'return');
        update public.zv_cb_job x set st = 'error', err = 'Не вдалося відкрити зміну: ' || public.zv_cb_err_(j, code, r.error_msg), updated_at = now()
          where x.owner = p_owner and x.st = 'new' and x.kind in ('sell', 'return') and x.tries > 3;
      else
        msg := 'Відкриття зміни: ' || public.zv_cb_err_(j, code, r.error_msg);
        update public.zv_cb z set err = msg, err_at = now() where z.owner = p_owner;
        perform public.zv_cb_fail_(p_owner, msg);
        return 'open-error';
      end if;
    elsif op = 'sell' and jb.id is not null then
      if code between 200 and 299 or (code = 400 and coalesce(j ->> 'code', '') ilike '%already_exists%') then
        update public.zv_cb_job x set st = 'sent', polled_at = now(), updated_at = now() where x.id = jb.id;
        update public.zv_cb z set last_sell = now(), err = null where z.owner = p_owner;
      elsif code in (400, 422) and public.zv_cb_err_(j, code, null) ~* '(змін|shift)' and jb.tries < 3 then
        update public.zv_cb z set shift_st = null, shift_chk = null where z.owner = p_owner;
        update public.zv_cb_job x set tries = x.tries + 1 where x.id = jb.id;
      elsif code is null or code >= 500 or r.timed_out then  -- невідомо, чи створено чек: спитаємо статус за тим самим id
        update public.zv_cb_job x set st = 'sent', polled_at = now(), tries = x.tries + 1, updated_at = now() where x.id = jb.id;
      else
        update public.zv_cb_job x set st = 'error', err = public.zv_cb_err_(j, code, r.error_msg), updated_at = now() where x.id = jb.id;
      end if;
    elsif op = 'poll' and jb.id is not null then
      if code between 200 and 299 and j ->> 'status' = 'DONE' then
        update public.zv_cb_job x set st = 'done', updated_at = now(), res = jsonb_strip_nulls(jsonb_build_object(
          'fc', j ->> 'fiscal_code', 'serial', j -> 'serial', 'fd', j ->> 'fiscal_date', 'url', j ->> 'tax_url',
          'sum', j -> 'total_sum', 'test', case when coalesce(j ->> 'fiscal_code', '') ilike 'TEST%' then true end,
          'shift', j -> 'shift' -> 'serial'))
        where x.id = jb.id;
      elsif code between 200 and 299 and j ->> 'status' = 'ERROR' then
        update public.zv_cb_job x set st = 'error', updated_at = now(),
          err = left(coalesce(nullif(j -> 'transaction' ->> 'response_error_message', ''), 'Податкова не прийняла чек (статус ERROR)'), 500) where x.id = jb.id;
      elsif code = 404 and jb.created_at < now() - interval '3 minutes' and jb.tries > 0 then
        -- після збою мережі чек так і не створився: можна надіслати ще раз з тим самим id
        update public.zv_cb_job x set st = 'new', updated_at = now() where x.id = jb.id;
      else
        update public.zv_cb_job x set polled_at = now() where x.id = jb.id;
      end if;
    elsif op in ('rsearch', 'rsfull') then
      if code between 200 and 299 and jsonb_typeof(j -> 'results') = 'array' then
        perform public.zv_cb_rs_save_(p_owner, j -> 'results');
        update public.zv_cb z set rs_ok = now(), rs_err = null where z.owner = p_owner;
        if op = 'rsfull' then
          if jsonb_array_length(j -> 'results') < 100 or v.rf_off >= 5000 then
            update public.zv_cb z set rf_done = now() where z.owner = p_owner;
          else
            update public.zv_cb z set rf_off = z.rf_off + 100 where z.owner = p_owner;
          end if;
        end if;
      else
        update public.zv_cb z set rs_err = 'Список чеків: ' || public.zv_cb_err_(j, code, r.error_msg) where z.owner = p_owner;
        if op = 'rsfull' and coalesce(code, 0) <> 401 then update public.zv_cb z set rf_done = now() where z.owner = p_owner; end if;
      end if;
    elsif op = 'close' and jb.id is not null then
      if code between 200 and 299 then
        update public.zv_cb z set shift_st = 'CLOSING', shift_chk = now() where z.owner = p_owner;
        update public.zv_cb_job x set st = 'sent', polled_at = now(), updated_at = now() where x.id = jb.id;
      elsif code = 400 then  -- немає відкритої зміни
        update public.zv_cb z set shift_st = null, shift_chk = null where z.owner = p_owner;
        update public.zv_cb_job x set st = 'sent', polled_at = now(), updated_at = now() where x.id = jb.id;
      else
        update public.zv_cb_job x set st = 'error', err = 'Закриття зміни: ' || public.zv_cb_err_(j, code, r.error_msg), updated_at = now() where x.id = jb.id;
      end if;
    end if;
    select * into v from public.zv_cb z where z.owner = p_owner;
  end if;

  -- 2. наступний запит
  select * into jb from public.zv_cb_job x where x.owner = p_owner and x.st in ('new', 'sent') order by (x.kind = 'close'), x.created_at limit 1;
  if not found then
    -- черга порожня: раз на 10 хвилин забрати список чеків каси за 3 дні (і створених не з програми)
    if coalesce(v.lic, '') = '' or (coalesce(v.pin, '') = '' and (coalesce(v.login, '') = '' or coalesce(v.pass, '') = '')) then return 'idle'; end if;
    if v.rs_at is not null and v.rs_at > now() - interval '10 minutes' and (v.rf_done is not null or v.token is null) then return 'idle'; end if;
    if v.token is null then
      if v.err_at > now() - interval '10 minutes' then return 'idle'; end if;
      if coalesce(v.pin, '') <> '' then
        rid := net.http_post(url => base || 'cashier/signinPinCode', body => jsonb_build_object('pin_code', v.pin), headers => public.zv_cb_hdr_(v, false), timeout_milliseconds => 20000);
      else
        rid := net.http_post(url => base || 'cashier/signin', body => jsonb_build_object('login', v.login, 'password', v.pass), headers => public.zv_cb_hdr_(v, false), timeout_milliseconds => 20000);
      end if;
      op := 'signin';
    elsif v.rf_done is null then
      -- одноразово: усі чеки з початку попереднього місяця, по 100 за крок (для «Журналу продаж» у «Звітності»)
      rid := net.http_get(url => base || 'receipts/search?self_receipts=false&desc=false&limit=100&offset=' || v.rf_off || '&from_date='
                                 || to_char((date_trunc('month', now() at time zone 'Europe/Kyiv') - interval '1 month') at time zone 'Europe/Kyiv' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') || 'Z',
                          headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 30000);
      op := 'rsfull';
    else
      rid := net.http_get(url => base || 'receipts/search?self_receipts=false&desc=true&limit=100&from_date='
                                 || to_char((now() - interval '3 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') || 'Z',
                          headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 20000);
      op := 'rsearch';
      update public.zv_cb z set rs_at = now() where z.owner = p_owner;
    end if;
    update public.zv_cb z set req = rid, req_op = op, req_job = null, req_at = now() where z.owner = p_owner;
    return op;
  end if;
  if jb.created_at < now() - interval '2 days' then
    update public.zv_cb_job x set st = 'error', err = 'Чек не вдалося завершити за 2 дні', updated_at = now() where x.id = jb.id; return 'stale';
  end if;
  if coalesce(v.lic, '') = '' or (coalesce(v.pin, '') = '' and (coalesce(v.login, '') = '' or coalesce(v.pass, '') = '')) then
    perform public.zv_cb_fail_(p_owner, 'Checkbox не налаштовано: немає ключа каси або даних касира');
    update public.zv_cb_job x set st = 'error', err = 'Checkbox не налаштовано', updated_at = now() where x.owner = p_owner and x.st = 'sent';
    return 'nocfg';
  end if;

  if v.token is null then
    if coalesce(v.pin, '') <> '' then
      rid := net.http_post(url => base || 'cashier/signinPinCode', body => jsonb_build_object('pin_code', v.pin), headers => public.zv_cb_hdr_(v, false), timeout_milliseconds => 20000);
    else
      rid := net.http_post(url => base || 'cashier/signin', body => jsonb_build_object('login', v.login, 'password', v.pass), headers => public.zv_cb_hdr_(v, false), timeout_milliseconds => 20000);
    end if;
    op := 'signin';
  elsif jb.st = 'sent' and jb.kind in ('sell', 'return') then
    if jb.polled_at > now() - interval '1500 milliseconds' then return 'wait'; end if;
    rid := net.http_get(url => base || 'receipts/' || jb.id::text, headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 20000);
    op := 'poll';
  elsif jb.kind = 'close' then
    if jb.st = 'sent' then
      if jb.polled_at > now() - interval '2 seconds' then return 'wait'; end if;
      update public.zv_cb_job x set polled_at = now() where x.id = jb.id;
      rid := net.http_get(url => base || 'cashier/shift', headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 20000);
      op := 'shift';
    elsif v.shift_chk is null or v.shift_chk < now() - interval '20 seconds' or v.shift_st is null then
      rid := net.http_get(url => base || 'cashier/shift', headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 20000);
      op := 'shift';
    elsif v.shift_st in ('OPENED', 'CREATED', 'OPENING') then
      rid := net.http_post(url => base || 'shifts/close', body => '{}'::jsonb, headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 30000);
      op := 'close';
    else
      update public.zv_cb_job x set st = 'done', res = jsonb_build_object('none', true), updated_at = now() where x.id = jb.id;
      return 'no-shift';
    end if;
  else  -- новий чек продажу / повернення
    if v.shift_st is null or v.shift_chk is null or (v.shift_st = 'OPENED' and v.shift_chk < now() - interval '30 minutes')
       or (v.shift_st in ('CREATED', 'OPENING', 'CLOSING') and v.shift_chk < now() - interval '1500 milliseconds') then
      rid := net.http_get(url => base || 'cashier/shift', headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 20000);
      op := 'shift';
    elsif v.shift_st in ('CREATED', 'OPENING', 'CLOSING') then
      return 'wait';
    elsif v.shift_st <> 'OPENED' then
      rid := net.http_post(url => base || 'shifts', body => '{}'::jsonb, headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 30000);
      op := 'open';
    else
      rid := net.http_post(url => base || 'receipts/sell', body => coalesce(jb.payload, '{}'::jsonb) || jsonb_build_object('id', jb.id),
                           headers => public.zv_cb_hdr_(v, true), timeout_milliseconds => 30000);
      op := 'sell';
    end if;
  end if;
  update public.zv_cb z set req = rid, req_op = op, req_job = case when op in ('sell', 'poll', 'close') then jb.id end, req_at = now() where z.owner = p_owner;
  return op;
end $$;

-- стан для програми (без ключів і паролів)
create or replace function public.zv_cb_state_(p_owner uuid, p_ids uuid[]) returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'cfg', (select json_build_object('lic', coalesce(z.lic, '') <> '', 'login', coalesce(z.login, ''), 'pass', coalesce(z.pass, '') <> '', 'pin', coalesce(z.pin, '') <> '',
              'akey', coalesce(z.akey, '') <> '', 'api', z.api, 'lab_card', z.lab_card, 'lab_cod', z.lab_cod, 'lab_cash', z.lab_cash,
              'close_at', z.close_at, 'auto_close', z.auto_close, 'auto_np', z.auto_np) from public.zv_cb z where z.owner = p_owner),
    'shift', (select json_build_object('st', z.shift_st, 'at', z.shift_at, 'chk', z.shift_chk) from public.zv_cb z where z.owner = p_owner),
    'err', (select z.err from public.zv_cb z where z.owner = p_owner),
    'err_at', (select z.err_at from public.zv_cb z where z.owner = p_owner),
    'cron', exists (select 1 from cron.job c where c.jobname = 'zv-cb-tick'),
    'v', 3,
    'rs', (select json_build_object('at', z.rs_at, 'ok', z.rs_ok, 'err', z.rs_err) from public.zv_cb z where z.owner = p_owner),
    'jobs', coalesce((select json_agg(json_build_object('id', x.id, 'kind', x.kind, 'ref', x.ref, 'st', x.st, 'res', x.res, 'err', x.err, 'at', x.updated_at, 'auto', x.auto) order by x.created_at)
              from public.zv_cb_job x where x.owner = p_owner and (case when p_ids is null then x.updated_at > now() - interval '45 days' else x.id = any(p_ids) end)), '[]'::json))
$$;

-- для програми: налаштування (лише власник). Порожнє значення секрету = залишити як є, '-' = стерти.
create or replace function public.zv_cb_cfg(p_cfg jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c jsonb := coalesce(p_cfg, '{}'::jsonb);
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'Налаштування Checkbox змінює лише власник даних'; end if;
  insert into public.zv_cb(owner) values (me) on conflict (owner) do nothing;
  if coalesce((c ->> 'clear')::boolean, false) then
    update public.zv_cb z set lic = null, login = null, pass = null, pin = null, akey = null, token = null, shift_st = null, err = null where z.owner = me;
    update public.zv_cb_job x set st = 'error', err = 'Налаштування Checkbox видалено', updated_at = now() where x.owner = me and x.st in ('new', 'sent');
    return public.zv_cb_state_(me, array[]::uuid[]);
  end if;
  -- автоматичні чеки вмикаються лише для оплат, що надійдуть після ввімкнення
  if coalesce((c ->> 'auto_np')::boolean, false) and not (select z.auto_np from public.zv_cb z where z.owner = me) then
    perform public.zv_cb_auto_(me, true);
  end if;
  update public.zv_cb z set
    lic   = case when c ->> 'lic' = '-' then null when nullif(trim(coalesce(c ->> 'lic', '')), '') is not null then trim(c ->> 'lic') else z.lic end,
    login = case when c ->> 'login' = '-' then null when c ? 'login' then nullif(trim(c ->> 'login'), '') else z.login end,
    pass  = case when c ->> 'pass' = '-' then null when nullif(c ->> 'pass', '') is not null then c ->> 'pass' else z.pass end,
    pin   = case when c ->> 'pin' = '-' then null when nullif(trim(coalesce(c ->> 'pin', '')), '') is not null then trim(c ->> 'pin') else z.pin end,
    akey  = case when c ->> 'akey' = '-' then null when nullif(trim(coalesce(c ->> 'akey', '')), '') is not null then trim(c ->> 'akey') else z.akey end,
    api   = case when c ->> 'api' ~ '^https://[a-z0-9.-]+\.checkbox\.(ua|in\.ua)/?$' then rtrim(c ->> 'api', '/') else z.api end,
    lab_card = coalesce(nullif(trim(c ->> 'lab_card'), ''), z.lab_card),
    lab_cod  = coalesce(nullif(trim(c ->> 'lab_cod'), ''), z.lab_cod),
    lab_cash = coalesce(nullif(trim(c ->> 'lab_cash'), ''), z.lab_cash),
    close_at = case when c ->> 'close_at' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then c ->> 'close_at' else z.close_at end,
    auto_close = coalesce((c ->> 'auto_close')::boolean, z.auto_close),
    auto_np = coalesce((c ->> 'auto_np')::boolean, z.auto_np),
    token = case when c ?| array['lic', 'login', 'pass', 'pin', 'akey', 'api'] then null else z.token end,
    shift_st = case when c ?| array['lic', 'login', 'pass', 'pin', 'api'] then null else z.shift_st end,
    err = null
  where z.owner = me;
  return public.zv_cb_state_(me, array[]::uuid[]);
end $$;

-- для програми: стан і чеки за 45 днів
create or replace function public.zv_cb_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  return public.zv_cb_state_(p_owner, null);
end $$;

-- для програми: поставити чек у чергу (повторний виклик з тим самим id нічого не дублює)
create or replace function public.zv_cb_queue(p_owner uuid, p_id uuid, p_kind text, p_ref text, p_payload jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare dup uuid;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if p_kind not in ('sell', 'return') then raise exception 'bad kind'; end if;
  if jsonb_typeof(p_payload -> 'goods') <> 'array' or jsonb_typeof(p_payload -> 'payments') <> 'array' then raise exception 'bad receipt'; end if;
  if not exists (select 1 from public.zv_cb z where z.owner = p_owner and coalesce(z.lic, '') <> '') then
    return json_build_object('nocfg', true);
  end if;
  if p_kind = 'sell' and p_ref is not null then
    select j.id into dup from public.zv_cb_job j where j.owner = p_owner and j.kind = 'sell' and j.ref = p_ref and j.id <> p_id and j.st <> 'error' limit 1;
    if found then return json_build_object('dup', dup); end if;
  end if;
  insert into public.zv_cb_job(id, owner, kind, ref, payload) values (p_id, p_owner, p_kind, p_ref, p_payload) on conflict (id) do nothing;
  perform public.zv_cb_step_(p_owner);
  return public.zv_cb_state_(p_owner, array[p_id]);
end $$;

-- для програми: закрити зміну зараз
create or replace function public.zv_cb_close(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare i uuid := gen_random_uuid();
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select x.id into i from public.zv_cb_job x where x.owner = p_owner and x.kind = 'close' and x.st in ('new', 'sent') limit 1;
  if not found then i := gen_random_uuid(); insert into public.zv_cb_job(id, owner, kind) values (i, p_owner, 'close'); end if;
  perform public.zv_cb_step_(p_owner);
  return public.zv_cb_state_(p_owner, array[i]);
end $$;

-- для програми: один крок і стан вказаних чеків
create or replace function public.zv_cb_step(p_owner uuid, p_ids uuid[]) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  perform public.zv_cb_step_(p_owner);
  return public.zv_cb_state_(p_owner, coalesce(p_ids, array[]::uuid[]));
end $$;

-- розклад: довести чергу до кінця і ввечері закрити зміну
create or replace function public.zv_cb_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare z record; k timestamp := now() at time zone 'Europe/Kyiv';
begin
  for z in select * from public.zv_cb c where coalesce(c.lic, '') <> '' loop
    begin
      if z.auto_close and to_char(k, 'HH24:MI') >= z.close_at and z.close_day is distinct from k::date
         and (z.shift_st in ('OPENED', 'CREATED', 'OPENING') or (z.last_sell at time zone 'Europe/Kyiv')::date = k::date) then
        update public.zv_cb c set close_day = k::date where c.owner = z.owner;
        if not exists (select 1 from public.zv_cb_job x where x.owner = z.owner and x.kind = 'close' and x.st in ('new', 'sent')) then
          insert into public.zv_cb_job(id, owner, kind, ref) values (gen_random_uuid(), z.owner, 'close', 'auto');
        end if;
      end if;
      if z.auto_np then perform public.zv_cb_auto_(z.owner, false); end if;
      if z.req is not null or z.rs_at is null or z.rs_at < now() - interval '10 minutes' or z.rf_done is null
         or exists (select 1 from public.zv_cb_job x where x.owner = z.owner and x.st in ('new', 'sent')) then
        perform public.zv_cb_step_(z.owner);
      end if;
    exception when others then update public.zv_cb c set err = sqlerrm, err_at = now() where c.owner = z.owner;
    end;
  end loop;
end $$;

revoke all on function public.zv_cb_err_(jsonb, int, text) from public, anon, authenticated;
revoke all on function public.zv_cb_rs_save_(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.zv_cb_goods_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_cb_np_paid_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_cb_auto_(uuid, boolean) from public, anon, authenticated;
revoke all on function public.zv_cb_hdr_(public.zv_cb, boolean) from public, anon, authenticated;
revoke all on function public.zv_cb_fail_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_cb_step_(uuid) from public, anon, authenticated;
revoke all on function public.zv_cb_state_(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.zv_cb_tick() from public, anon, authenticated;
revoke all on function public.zv_cb_cfg(jsonb) from public, anon;
revoke all on function public.zv_cb_state(uuid) from public, anon;
revoke all on function public.zv_cb_queue(uuid, uuid, text, text, jsonb) from public, anon;
revoke all on function public.zv_cb_close(uuid) from public, anon;
revoke all on function public.zv_cb_step(uuid, uuid[]) from public, anon;
grant execute on function public.zv_cb_cfg(jsonb) to authenticated;
grant execute on function public.zv_cb_state(uuid) to authenticated;
grant execute on function public.zv_cb_queue(uuid, uuid, text, text, jsonb) to authenticated;
grant execute on function public.zv_cb_close(uuid) to authenticated;
grant execute on function public.zv_cb_step(uuid, uuid[]) to authenticated;

-- розклад кожні 20 секунд (якщо версія pg_cron не вміє секунди — щохвилини)
do $$ begin
  perform cron.schedule('zv-cb-tick', '20 seconds', 'select public.zv_cb_tick()');
exception when others then
  perform cron.schedule('zv-cb-tick', '* * * * *', 'select public.zv_cb_tick()');
end $$;
