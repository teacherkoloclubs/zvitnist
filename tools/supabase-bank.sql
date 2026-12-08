-- Банківські виписки через API для «Звітності»: ПриватБанк «Автоклієнт» (build 244; залишки на рахунках — build 257).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 30 хвилин питає ПриватБанк (GET https://acp.privatbank.ua/api/statements/transactions)
-- про операції кожного ФОП, для якого власник вписав токен, через pg_net. Відповіді (по 100 операцій на сторінку,
-- наступні сторінки через followId) складаються в таблицю zv_bank_tx, а стисла добірка за останні 45 днів
-- записується в окремий рядок zv_data (app 'zv-bank', key 'Банк/Приват'). Програма читає цей рядок і сама
-- додає надходження в «Журнал продаж» / Книгу, а списання ФОП на загальній системі — у гр. 8–9 Книги ОДВ.
-- Разом з операціями сервер забирає поточні залишки рахунків (GET /statements/balance/interim): програма сама ставить
-- залишок ПриватБанку в «Плані оплат» → «Залишки на рахунках».
-- Дані програми сервер не змінює.
-- Токени лежать у таблиці zv_bank без жодних прав для сайту: прочитати їх через сайт не можна,
-- записати може лише власник даних (функція zv_bank_key). Токен Автоклієнта, обмежений у Приват24
-- («Обмеження по сервісам») лише виписками й балансами, не може створювати платежі.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_bank (
  owner uuid not null references auth.users(id) on delete cascade,
  fop text not null,                 -- id ФОП у «Звітності»
  bank text not null default 'privat',
  token text,
  start date,                        -- з якої дати забирати операції
  full_from date,                    -- якщо задано: наступний запит з цієї дати (після зміни дати чи першого запуску)
  sent_at timestamptz,
  ok_at timestamptz,
  ok_n int,
  err text,
  primary key (owner, fop, bank)
);
alter table public.zv_bank add column if not exists bal jsonb;          -- {рахунок: {b: залишок, d: дата банку}}
alter table public.zv_bank add column if not exists bal_at timestamptz; -- коли залишок востаннє змінився
alter table public.zv_bank enable row level security;
revoke all on public.zv_bank from anon, authenticated;

-- запити, на які ще чекаємо відповідь (кожна сторінка — окремий запит)
create table if not exists public.zv_bank_req (
  id bigint primary key,             -- id запиту pg_net
  owner uuid not null references auth.users(id) on delete cascade,
  fop text not null, bank text not null,
  d1 date not null, d2 date not null, page int not null default 1, n int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.zv_bank_req add column if not exists kind text not null default 'tx';  -- tx | bal
alter table public.zv_bank_req enable row level security;
revoke all on public.zv_bank_req from anon, authenticated;

-- операції банку (стисло); id = REF.REFN (унікальний номер платежу в Приваті)
create table if not exists public.zv_bank_tx (
  owner uuid not null references auth.users(id) on delete cascade,
  fop text not null, bank text not null, id text not null,
  d date not null, j jsonb not null,
  seen timestamptz not null default now(),
  primary key (owner, fop, bank, id)
);
create index if not exists zv_bank_tx_d on public.zv_bank_tx(owner, d);
alter table public.zv_bank_tx enable row level security;
revoke all on public.zv_bank_tx from anon, authenticated;

-- дата Привату «23.01.2020» або «2020-01-23» → date
create or replace function public.zv_bank_date_(p text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(p, '') ~ '^\d\d\.\d\d\.\d{4}' then return to_date(left(p, 10), 'DD.MM.YYYY'); end if;
  if coalesce(p, '') ~ '^\d{4}-\d\d-\d\d' then return left(p, 10)::date; end if;
  return null;
exception when others then return null;
end $$;

-- надіслати запит сторінки операцій ФОП
create or replace function public.zv_bank_get_(p_owner uuid, p_fop text, p_bank text, p_d1 date, p_d2 date, p_page int, p_follow text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare tok text; rid bigint;
begin
  select z.token into tok from public.zv_bank z where z.owner = p_owner and z.fop = p_fop and z.bank = p_bank;
  if coalesce(tok, '') = '' then return null; end if;
  rid := net.http_get(
    url => 'https://acp.privatbank.ua/api/statements/transactions?limit=100&startDate=' || to_char(p_d1, 'DD-MM-YYYY')
           || '&endDate=' || to_char(p_d2, 'DD-MM-YYYY') || coalesce('&followId=' || nullif(p_follow, ''), ''),
    headers => jsonb_build_object('token', tok, 'User-Agent', 'Zvitnist', 'Content-Type', 'application/json;charset=utf8', 'Accept', 'application/json'),
    timeout_milliseconds => 30000);
  insert into public.zv_bank_req(id, owner, fop, bank, d1, d2, page) values (rid, p_owner, p_fop, p_bank, p_d1, p_d2, coalesce(p_page, 1));
  return rid;
end $$;

-- надіслати запит поточних залишків рахунків ФОП
create or replace function public.zv_bank_bal_get_(p_owner uuid, p_fop text, p_bank text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare tok text; rid bigint; today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  select z.token into tok from public.zv_bank z where z.owner = p_owner and z.fop = p_fop and z.bank = p_bank;
  if coalesce(tok, '') = '' then return null; end if;
  rid := net.http_get(
    url => 'https://acp.privatbank.ua/api/statements/balance/interim?limit=100',
    headers => jsonb_build_object('token', tok, 'User-Agent', 'Zvitnist', 'Content-Type', 'application/json;charset=utf8', 'Accept', 'application/json'),
    timeout_milliseconds => 30000);
  insert into public.zv_bank_req(id, owner, fop, bank, d1, d2, page, kind) values (rid, p_owner, p_fop, p_bank, today, today, 1, 'bal');
  return rid;
end $$;

-- записати добірку операцій за останні 45 днів (і нещодавно отримані старіші) у рядок 'Банк/Приват'
create or replace function public.zv_bank_publish_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ops jsonb; errs jsonb; st jsonb; body text; h text; nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select coalesce(jsonb_object_agg(x.fop, x.l), '{}'::jsonb) into ops from (
    select t.fop, jsonb_agg(t.j order by t.d, t.id) as l from public.zv_bank_tx t
    where t.owner = p_owner and t.bank = 'privat' and (t.d >= current_date - 45 or t.seen > now() - interval '3 days')
    group by t.fop) x;
  select coalesce(jsonb_object_agg(z.fop, jsonb_strip_nulls(jsonb_build_object('err', z.err, 'ok', to_char(z.ok_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'), 'start', z.start, 'bal', z.bal, 'balAt', to_char(z.bal_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS')))), '{}'::jsonb)
    into st from public.zv_bank z where z.owner = p_owner and z.bank = 'privat';
  h := md5(ops::text || st::text);
  body := jsonb_build_object('type', 'zv-bank', 'bank', 'privat', 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'st', st, 'ops', ops)::text;
  insert into public.zv_data(owner, app, key, body, hash, ts, dev)
    values (p_owner, 'zv-bank', 'Банк/Приват', body, h, nowms, 'ПриватБанк')
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
    where public.zv_data.hash is distinct from excluded.hash;
end $$;

-- забрати відповіді банку
create or replace function public.zv_bank_collect_(p_owner uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare q record; r record; j jsonb; t jsonb; x jsonb; bl jsonb; n int := 0; m int; errs text; got boolean := false; d date; tid text;
begin
  for q in select * from public.zv_bank_req z where z.owner = p_owner order by z.id for update skip locked loop
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = q.id;
    if not found then
      if q.created_at < now() - interval '10 minutes' then
        delete from public.zv_bank_req z where z.id = q.id;
        update public.zv_bank z set err = 'ПриватБанк не відповів вчасно' where z.owner = q.owner and z.fop = q.fop and z.bank = q.bank;
        got := true;
      end if;
      continue;
    end if;
    got := true;
    delete from public.zv_bank_req z where z.id = q.id;
    begin j := r.content::jsonb; exception when others then j := null; end;
    if q.kind = 'bal' then
      -- залишки: для кожного гривневого рахунку — запис з найпізнішою датою (balanceOut)
      if r.status_code = 200 and j is not null and jsonb_typeof(j -> 'balances') = 'array' then
        select coalesce(jsonb_object_agg(x.acc, jsonb_build_object('b', x.b, 'd', x.d)), '{}'::jsonb) into bl from (
          select distinct on (e ->> 'acc') e ->> 'acc' as acc,
                 coalesce(nullif(regexp_replace(replace(coalesce(e ->> 'balanceOut', ''), ',', '.'), '[^0-9.-]', '', 'g'), '')::numeric, 0) as b,
                 to_char(public.zv_bank_date_(e ->> 'dpd'), 'YYYY-MM-DD') as d
          from jsonb_array_elements(j -> 'balances') e
          where coalesce(e ->> 'acc', '') <> '' and coalesce(nullif(e ->> 'currency', ''), 'UAH') = 'UAH'
          order by e ->> 'acc', public.zv_bank_date_(e ->> 'dpd') desc nulls last) x;
        update public.zv_bank z set bal = bl, bal_at = case when z.bal is distinct from bl then now() else z.bal_at end
          where z.owner = q.owner and z.fop = q.fop and z.bank = q.bank;
      end if;
      continue;
    end if;
    if r.status_code is distinct from 200 or j is null or coalesce(j ->> 'status', '') <> 'SUCCESS' then
      errs := case when r.status_code = 401 then 'ПриватБанк: токен недійсний (створіть новий у Приват24 → Інтеграція (Автоклієнт))'
                   when r.status_code = 403 then 'ПриватБанк: рахунок вимкнено в налаштуваннях додатку Автоклієнта'
                   else left(coalesce(j ->> 'message', j ->> 'error', r.error_msg,
                        case when r.timed_out then 'ПриватБанк не відповів вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end), 300) end;
      update public.zv_bank z set err = errs, full_from = coalesce(z.full_from, q.d1) where z.owner = q.owner and z.fop = q.fop and z.bank = q.bank;
      continue;
    end if;
    m := 0;
    for t in select * from jsonb_array_elements(case when jsonb_typeof(j -> 'transactions') = 'array' then j -> 'transactions' else '[]'::jsonb end) loop
      -- лише проведені гривневі операції
      if coalesce(t ->> 'PR_PR', 'r') <> 'r' or coalesce(nullif(t ->> 'CCY', ''), 'UAH') <> 'UAH' then continue; end if;
      d := public.zv_bank_date_(coalesce(nullif(t ->> 'DAT_OD', ''), t ->> 'DATE_TIME_DAT_OD_TIM_P', t ->> 'DAT_KL'));
      tid := coalesce(nullif(concat_ws('.', nullif(t ->> 'REF', ''), nullif(t ->> 'REFN', '')), ''), t ->> 'ID');
      if d is null or coalesce(tid, '') = '' then continue; end if;
      x := jsonb_strip_nulls(jsonb_build_object(
        'id', tid, 'a', nullif(t ->> 'AUT_MY_ACC', ''), 'd', to_char(d, 'YYYY-MM-DD'),
        'tm', nullif(left(coalesce(t ->> 'TIM_P', ''), 5), ''),
        's', abs(coalesce(nullif(regexp_replace(replace(coalesce(t ->> 'SUM', ''), ',', '.'), '[^0-9.]', '', 'g'), '')::numeric, 0)),
        'k', case when upper(coalesce(t ->> 'TRANTYPE', '')) = 'D' then 'D' else 'C' end,
        't', nullif(t ->> 'OSND', ''), 'no', nullif(t ->> 'NUM_DOC', ''),
        'cn', nullif(t ->> 'AUT_CNTR_NAM', ''), 'ce', nullif(t ->> 'AUT_CNTR_CRF', ''), 'ca', nullif(t ->> 'AUT_CNTR_ACC', '')));
      insert into public.zv_bank_tx(owner, fop, bank, id, d, j, seen) values (q.owner, q.fop, q.bank, tid, d, x, now())
        on conflict (owner, fop, bank, id) do update set d = excluded.d, j = excluded.j,
          seen = case when public.zv_bank_tx.j is distinct from excluded.j then now() else public.zv_bank_tx.seen end;
      m := m + 1;
    end loop;
    n := n + m;
    if coalesce(j ->> 'exist_next_page', 'false') = 'true' and coalesce(j ->> 'next_page_id', '') <> '' and q.page < 60 then
      perform public.zv_bank_get_(q.owner, q.fop, q.bank, q.d1, q.d2, q.page + 1, j ->> 'next_page_id');
    else
      update public.zv_bank z set ok_at = now(), err = null, full_from = null where z.owner = q.owner and z.fop = q.fop and z.bank = q.bank;
    end if;
  end loop;
  if got then
    update public.zv_bank z set ok_n = (select count(*) from public.zv_bank_tx t where t.owner = z.owner and t.fop = z.fop and t.bank = z.bank and t.d >= current_date - 45)
      where z.owner = p_owner;
    perform public.zv_bank_publish_(p_owner);
  end if;
  delete from public.zv_bank_tx t where t.owner = p_owner and t.d < current_date - 400;
  return n;
end $$;

-- надіслати запити (по одному ланцюжку на ФОП, якщо попередній уже завершився)
create or replace function public.zv_bank_send_(p_owner uuid, p_force boolean default false) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_bank; n int := 0; d1 date; today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  for v in select * from public.zv_bank z where z.owner = p_owner and coalesce(z.token, '') <> '' for update loop
    if exists (select 1 from public.zv_bank_req q where q.owner = v.owner and q.fop = v.fop and q.bank = v.bank and q.kind = 'tx') then continue; end if;
    if not p_force and v.sent_at is not null and v.sent_at > now() - interval '25 minutes' then continue; end if;
    d1 := coalesce(v.full_from, greatest(coalesce(v.start, today - 5), today - 5));
    if v.start is not null and d1 < v.start then d1 := v.start; end if;
    perform public.zv_bank_get_(v.owner, v.fop, v.bank, d1, today, 1, null);
    if not exists (select 1 from public.zv_bank_req q where q.owner = v.owner and q.fop = v.fop and q.bank = v.bank and q.kind = 'bal') then
      perform public.zv_bank_bal_get_(v.owner, v.fop, v.bank);
    end if;
    update public.zv_bank z set sent_at = now() where z.owner = v.owner and z.fop = v.fop and z.bank = v.bank;
    n := n + 1;
  end loop;
  return n;
end $$;

-- для розкладу
create or replace function public.zv_bank_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select distinct z.owner from public.zv_bank z where coalesce(z.token, '') <> '' loop
    begin perform public.zv_bank_collect_(o); perform public.zv_bank_send_(o, false);
    exception when others then update public.zv_bank z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;
create or replace function public.zv_bank_collect_all() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select distinct q.owner from public.zv_bank_req q loop
    begin perform public.zv_bank_collect_(o);
    exception when others then update public.zv_bank z set err = sqlerrm where z.owner = o; end;
  end loop;
end $$;

-- для програми: зберегти токен і дату початку для ФОП (лише власник даних).
-- p_token null — токен не змінюється; '' — підключення ФОП видаляється.
create or replace function public.zv_bank_key(p_fop text, p_token text, p_start date) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); k text := nullif(trim(coalesce(p_token, '')), ''); f text := nullif(trim(coalesce(p_fop, '')), ''); old public.zv_bank; n int := 0;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if f is null or length(f) > 40 then raise exception 'bad fop'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'Токен може зберегти лише власник даних'; end if;
  if p_token is not null and k is null then
    delete from public.zv_bank z where z.owner = me and z.fop = f and z.bank = 'privat';
    delete from public.zv_bank_req z where z.owner = me and z.fop = f and z.bank = 'privat';
    delete from public.zv_bank_tx z where z.owner = me and z.fop = f and z.bank = 'privat';
    perform public.zv_bank_publish_(me);
    return json_build_object('ok', true, 'deleted', true);
  end if;
  select * into old from public.zv_bank z where z.owner = me and z.fop = f and z.bank = 'privat';
  insert into public.zv_bank(owner, fop, bank, token, start, full_from, err)
    values (me, f, 'privat', k, coalesce(p_start, date_trunc('month', current_date - interval '1 month')::date), coalesce(p_start, date_trunc('month', current_date - interval '1 month')::date), null)
    on conflict (owner, fop, bank) do update set
      token = coalesce(k, public.zv_bank.token),
      start = coalesce(p_start, public.zv_bank.start),
      full_from = case when (p_start is not null and p_start is distinct from public.zv_bank.start) or (k is not null and k is distinct from public.zv_bank.token)
                       then coalesce(p_start, public.zv_bank.start) else public.zv_bank.full_from end,
      err = null;
  delete from public.zv_bank_req z where z.owner = me and z.fop = f and z.bank = 'privat';
  n := public.zv_bank_send_(me, true);
  return json_build_object('ok', true, 'sent', n);
end $$;

-- для програми: стан (без токенів)
create or replace function public.zv_bank_state(p_owner uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  return json_build_object('v', 1,
    'rows', coalesce((select json_agg(json_build_object('fop', z.fop, 'bank', z.bank, 'key', coalesce(z.token, '') <> '', 'start', z.start,
                       'sent_at', z.sent_at, 'ok_at', z.ok_at, 'ok_n', z.ok_n, 'err', z.err,
                       'pending', (select count(*) from public.zv_bank_req q where q.owner = z.owner and q.fop = z.fop and q.bank = z.bank), 'bal', z.bal, 'bal_at', z.bal_at,
                       'accs', (select json_agg(distinct t.j ->> 'a') from public.zv_bank_tx t where t.owner = z.owner and t.fop = z.fop and t.bank = z.bank and t.j ? 'a')))
                     from public.zv_bank z where z.owner = p_owner), '[]'::json),
    'cron', exists (select 1 from cron.job j where j.jobname = 'zv-bank-send'));
end $$;

-- для кнопки «Оновити зараз»: забрати готове і надіслати нові запити (не частіше ніж раз на 20 с)
create or replace function public.zv_bank_refresh(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int; n int := 0;
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  got := public.zv_bank_collect_(p_owner);
  if exists (select 1 from public.zv_bank z where z.owner = p_owner and z.sent_at > now() - interval '20 seconds') then
    return json_build_object('got', got, 'wait', true, 'pending', (select count(*) from public.zv_bank_req q where q.owner = p_owner));
  end if;
  n := public.zv_bank_send_(p_owner, true);
  return json_build_object('got', got, 'sent', n, 'pending', (select count(*) from public.zv_bank_req q where q.owner = p_owner));
end $$;

-- для кнопки: забрати відповіді, що вже надійшли
create or replace function public.zv_bank_pull(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  got := public.zv_bank_collect_(p_owner);
  return json_build_object('got', got, 'pending', (select count(*) from public.zv_bank_req q where q.owner = p_owner),
                           'err', (select string_agg(z.err, '; ') from public.zv_bank z where z.owner = p_owner and z.err is not null));
end $$;

revoke all on function public.zv_bank_date_(text) from public, anon, authenticated;
revoke all on function public.zv_bank_get_(uuid, text, text, date, date, int, text) from public, anon, authenticated;
revoke all on function public.zv_bank_publish_(uuid) from public, anon, authenticated;
revoke all on function public.zv_bank_bal_get_(uuid, text, text) from public, anon, authenticated;
revoke all on function public.zv_bank_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_bank_send_(uuid, boolean) from public, anon, authenticated;
revoke all on function public.zv_bank_tick() from public, anon, authenticated;
revoke all on function public.zv_bank_collect_all() from public, anon, authenticated;
revoke all on function public.zv_bank_key(text, text, date) from public, anon;
revoke all on function public.zv_bank_state(uuid) from public, anon;
revoke all on function public.zv_bank_refresh(uuid) from public, anon;
revoke all on function public.zv_bank_pull(uuid) from public, anon;
grant execute on function public.zv_bank_key(text, text, date) to authenticated;
grant execute on function public.zv_bank_state(uuid) to authenticated;
grant execute on function public.zv_bank_refresh(uuid) to authenticated;
grant execute on function public.zv_bank_pull(uuid) to authenticated;

-- розклад: кожні 30 хвилин надіслати запити, щохвилини забирати відповіді й наступні сторінки
select cron.schedule('zv-bank-send', '*/30 * * * *', $$select public.zv_bank_tick()$$);
select cron.schedule('zv-bank-collect', '* * * * *', $$select public.zv_bank_collect_all()$$);
