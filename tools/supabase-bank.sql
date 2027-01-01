-- Банківські виписки через API для «Звітності»: ПриватБанк «Автоклієнт» (build 244; залишки на рахунках — build 257),
-- NovaPay Бізнес (build 264: SOAP business.novapay.ua, метод UserAuthenticationJWT, розширення http).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: розклад pg_cron кожні 30 хвилин питає ПриватБанк (GET https://acp.privatbank.ua/api/statements/transactions)
-- про операції кожного ФОП, для якого власник вписав токен, через pg_net. Відповіді (по 100 операцій на сторінку,
-- наступні сторінки через followId) складаються в таблицю zv_bank_tx, а стисла добірка за останні 45 днів
-- записується в окремий рядок zv_data (app 'zv-bank', key 'Банк/Приват'). Програма читає цей рядок і сама
-- додає надходження в «Журнал продаж» / Книгу, а списання ФОП на загальній системі — у гр. 8–9 Книги ОДВ.
-- Разом з операціями сервер забирає поточні залишки рахунків (GET /statements/balance/interim): програма сама ставить
-- залишок ПриватБанку в «Плані оплат» → «Залишки на рахунках».
-- NovaPay: розклад pg_cron щохвилини викликає процедуру zv_bank_np_run(): раз на 30 хвилин (або одразу після «Оновити зараз»)
-- вона бере JWT (UserAuthenticationJWT за refresh token, логіном і сертифікатом власника; JWT діє ~2 год і використовується
-- повторно), бере список рахунків, залишок (GetAccountRest) і виписку (GetAccountExtract)
-- і пише рядок zv_data (app 'zv-bank', key 'Банк/НоваПей'). pg_net уміє лише JSON, а NovaPay — SOAP/XML, тому тут розширення http.
-- Дані програми сервер не змінює.
-- Токени лежать у таблиці zv_bank без жодних прав для сайту: прочитати їх через сайт не можна,
-- записати може лише власник даних (функція zv_bank_key). Токен Автоклієнта, обмежений у Приват24
-- («Обмеження по сервісам») лише виписками й балансами, не може створювати платежі; з build 270 кнопка «Приват24»
-- у «Плані оплат» створює непідписаний платіж (zv_bank_pay) — для неї в токені треба увімкнути платежі.

create extension if not exists pg_net;
create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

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
alter table public.zv_bank add column if not exists np jsonb;         -- NovaPay: {accs:[{id,iban,cur,cl}], accs_at, auth_at, exp}
alter table public.zv_bank add column if not exists want boolean not null default false; -- NovaPay: «Оновити зараз»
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

-- записати добірку операцій за останні 45 днів (і нещодавно отримані старіші) у рядки 'Банк/Приват' і 'Банк/НоваПей'
create or replace function public.zv_bank_publish_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ops jsonb; st jsonb; body text; h text; nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint; b record;
begin
  for b in select * from (values ('privat', 'Банк/Приват', 'ПриватБанк'), ('novapay', 'Банк/НоваПей', 'NovaPay')) v(bank, key, dev) loop
    if b.bank = 'novapay' and not exists (select 1 from public.zv_bank z where z.owner = p_owner and z.bank = 'novapay')
       and not exists (select 1 from public.zv_data d where d.owner = p_owner and d.app = 'zv-bank' and d.key = b.key) then continue; end if;
    select coalesce(jsonb_object_agg(x.fop, x.l), '{}'::jsonb) into ops from (
      select t.fop, jsonb_agg(t.j order by t.d, t.id) as l from public.zv_bank_tx t
      where t.owner = p_owner and t.bank = b.bank and (t.d >= current_date - 45 or t.seen > now() - interval '3 days')
      group by t.fop) x;
    select coalesce(jsonb_object_agg(z.fop, jsonb_strip_nulls(jsonb_build_object('err', z.err, 'ok', to_char(z.ok_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'), 'start', z.start, 'bal', z.bal, 'balAt', to_char(z.bal_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS')))), '{}'::jsonb)
      into st from public.zv_bank z where z.owner = p_owner and z.bank = b.bank;
    h := md5(ops::text || st::text);
    body := jsonb_build_object('type', 'zv-bank', 'bank', b.bank, 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'st', st, 'ops', ops)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'zv-bank', b.key, body, h, nowms, b.dev)
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash;
  end loop;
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
  for v in select * from public.zv_bank z where z.owner = p_owner and z.bank = 'privat' and coalesce(z.token, '') <> '' for update loop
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
  for o in select distinct z.owner from public.zv_bank z where z.bank = 'privat' and coalesce(z.token, '') <> '' loop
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
                       'accs', (select json_agg(distinct t.j ->> 'a') from public.zv_bank_tx t where t.owner = z.owner and t.fop = z.fop and t.bank = z.bank and t.j ? 'a'),
                       'want', z.want, 'login', case when z.bank = 'novapay' then left(coalesce(z.token::jsonb ->> 'login', ''), 3) || '…' end,
                       'np_accs', case when z.bank = 'novapay' then (select json_agg(a ->> 'iban') from jsonb_array_elements(coalesce(z.np -> 'accs', '[]'::jsonb)) a) end,
                       'auth_at', z.np ->> 'auth_at'))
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
  update public.zv_bank z set want = true where z.owner = p_owner and z.bank = 'novapay' and coalesce(z.token, '') <> '';
  return json_build_object('got', got, 'sent', n, 'pending', (select count(*) from public.zv_bank_req q where q.owner = p_owner)
    + (select count(*) from public.zv_bank z where z.owner = p_owner and z.want));
end $$;

-- для кнопки: забрати відповіді, що вже надійшли
create or replace function public.zv_bank_pull(p_owner uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  got := public.zv_bank_collect_(p_owner);
  return json_build_object('got', got, 'pending', (select count(*) from public.zv_bank_req q where q.owner = p_owner)
                             + (select count(*) from public.zv_bank z where z.owner = p_owner and z.want),
                           'err', (select string_agg(z.err, '; ') from public.zv_bank z where z.owner = p_owner and z.err is not null));
end $$;

-- ===================== NovaPay Бізнес (build 264) =====================
-- XML-екранування значення для SOAP-запиту
create or replace function public.zv_np_e_(p text) returns text
language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&apos;'), chr(13), '&#13;')  -- CR як &#13;, інакше XML-парсер банку зробить з CRLF просто LF
$$;
-- текст першого елемента з такою назвою (без огляду на простір імен), вже розекранований
create or replace function public.zv_np_x_(p_doc xml, p_name text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text;
begin
  v := ((xpath('//*[local-name()="' || p_name || '"]/text()', p_doc))[1])::text;
  if v is null then return null; end if;
  -- build 274: PostgreSQL віддає CR/LF/TAB у тексті як &#x0d; / &#x0a; / &#x09; — розкодувати, інакше сертифікат з відповіді банку псується
  v := regexp_replace(regexp_replace(regexp_replace(v, '&#(x0*d|0*13);', chr(13), 'gi'), '&#(x0*a|0*10);', chr(10), 'gi'), '&#(x0*9|0*9);', chr(9), 'gi');
  return replace(replace(replace(replace(replace(v, '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&apos;', ''''), '&amp;', '&');
end $$;
-- один SOAP-виклик ClientAPIService; повертає тіло відповіді як xml, помилку банку — винятком
create or replace function public.zv_np_call_(p_action text, p_inner text) returns xml
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response; d xml; res text; e text;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '40');
  r := extensions.http(row('POST', 'https://business.novapay.ua/Services/ClientAPIService.svc',
         array[row('SOAPAction', '"http://tempuri.org/IClientAPIService/' || p_action || '"')::extensions.http_header],
         'text/xml; charset=utf-8',
         '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><' || p_action || ' xmlns="http://tempuri.org/"><request><request_ref>'
           || md5(random()::text || clock_timestamp()::text) || '</request_ref>' || p_inner || '</request></' || p_action || '></s:Body></s:Envelope>')::extensions.http_request);
  begin d := xmlparse(document r.content); exception when others then d := null; end;
  if d is null then raise exception 'NovaPay: HTTP % (%)', r.status, left(coalesce(r.content, ''), 200); end if;
  e := coalesce(public.zv_np_x_(d, 'faultstring'), public.zv_np_x_(d, 'title'));
  res := public.zv_np_x_(d, 'result');
  if r.status <> 200 or (res is not null and lower(res) <> 'ok') or (res is null and e is not null) then
    raise exception 'NovaPay %: %', p_action, left(coalesce(e, res, 'HTTP ' || r.status), 300);
  end if;
  return d;
end $$;

-- крок 1: отримати JWT. Сертифікат завжди той, що вставив власник (банк у відповіді повертає свій — його не підставляємо).
-- Refresh token: спершу останній, виданий банком (rt), а якщо банк каже «Access Denied» — первинний, вставлений власником (rt0).
-- JWT діє ~2 години: поки він чинний, повторно не входимо (zv_bank_np_run бере його з np.jwt). Повертає JWT або null (помилка — у err).
create or replace function public.zv_bank_np_auth_(p_owner uuid, p_fop text) returns text
language plpgsql security definer set search_path = '' as $$
declare z public.zv_bank; k jsonb; d xml; jwt text; nrt text; ncert text; used text; e text; exp text; expt timestamptz;
begin
  select * into z from public.zv_bank b where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay' for update;
  if not found or coalesce(z.token, '') = '' then return null; end if;
  update public.zv_bank b set sent_at = now(), want = false where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
  k := z.token::jsonb;
  -- build 274 (відповідь підтримки NovaPay 10.12): refresh token одноразовий; наступний вхід — лише НОВИЙ refresh_token разом із НОВИМ
  -- сертифікатом з тієї самої відповіді. Старі токени не пробуємо: повторне використання вже використаного токена банк може вважати
  -- крадіжкою і відкликати весь ланцюжок (так, імовірно, і сталося 08.12 через спробу rt0).
  used := k ->> 'rt';
  begin
    d := public.zv_np_call_('UserAuthenticationJWT', '<refresh_token>' || public.zv_np_e_(used) || '</refresh_token><login>' || public.zv_np_e_(k ->> 'login')
           || '</login><public_certificate>' || public.zv_np_e_(coalesce(k ->> 'cert_cur', k ->> 'cert')) || '</public_certificate>');
  exception when others then
    e := case when sqlerrm ilike '%timed out%' or sqlerrm ilike '%timeout%' then 'NovaPay не відповів вчасно'
              when sqlerrm ilike '%denied%' then sqlerrm || ' — ключ більше не діє: у кабінеті NovaPay «Перегенерувати», вставте новий refresh token і сертифікат'
              else sqlerrm end;
    d := null;
  end;
  if d is null then
    update public.zv_bank b set err = left(coalesce(e, 'NovaPay: немає токена'), 300) where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
    return null;
  end if;
  jwt := public.zv_np_x_(d, 'jwt'); nrt := public.zv_np_x_(d, 'refresh_token'); ncert := public.zv_np_x_(d, 'public_certificate'); exp := public.zv_np_x_(d, 'expiration');
  begin
    expt := case when exp ~ '^\d\d\.\d\d\.\d{4} \d\d:\d\d' then (to_timestamp(left(exp, 16), 'DD.MM.YYYY HH24:MI')::timestamp at time zone 'Europe/Kyiv')
                 when exp ~ '^\d{4}-\d\d-\d\d' then exp::timestamptz end;
  exception when others then expt := null; end;
  -- новий токен і новий сертифікат — парою, як повернув банк (без змін); без нового токена старий уже не діє, але інакше нічого
  k := (k - 'rt0' - 'cert_srv' - 'used0') || jsonb_strip_nulls(jsonb_build_object('rt', coalesce(nullif(nrt, ''), used),
         'cert_cur', case when coalesce(nrt, '') <> '' and coalesce(ncert, '') <> '' then ncert else k ->> 'cert_cur' end));
  update public.zv_bank b set token = k::text,
      np = coalesce(b.np, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('auth_at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'exp', exp,
             'jwt', nullif(jwt, ''), 'jwt_exp', coalesce(expt, now() + interval '50 minutes'),
             'dbg', jsonb_build_object('rt_len', length(nrt), 'cert_len', length(ncert), 'cert_pem', coalesce(ncert, '') like '-----BEGIN%', 'n', coalesce((b.np -> 'dbg' ->> 'n')::int, 0) + 1))),
      err = case when coalesce(jwt, '') = '' then 'NovaPay: банк не повернув JWT' else null end
    where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
  return nullif(jwt, '');
end $$;

-- крок 2: рахунки, залишки й виписка з JWT. Помилки не кидає, а пише в err.
create or replace function public.zv_bank_np_data_(p_owner uuid, p_fop text, p_jwt text) returns int
language plpgsql security definer set search_path = '' as $$
declare z public.zv_bank; base text; d xml; ex xml; c xml; a xml; acc jsonb; accs jsonb := '[]'::jsonb; bl jsonb := '{}'::jsonb; doc xml;
  today date := (now() at time zone 'Europe/Kyiv')::date; d1 date; n int := 0; iban text; amt numeric; dt date; code text; k text; x jsonb; ci text; di text; s text;
begin
  select * into z from public.zv_bank b where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
  base := '<jwt>' || public.zv_np_e_(p_jwt) || '</jwt>';
  begin
    -- рахунки: раз на добу або якщо ще немає
    accs := z.np -> 'accs';
    if accs is null or jsonb_array_length(accs) = 0 or coalesce((z.np ->> 'accs_at')::timestamptz, 'epoch') < now() - interval '1 day' then
      accs := '[]'::jsonb;
      d := public.zv_np_call_('GetClientsList', base);
      for c in select unnest(xpath('//*[local-name()="Clients"]', d)) loop
        ci := public.zv_np_x_(c, 'id'); if coalesce(ci, '') = '' then continue; end if;
        ex := public.zv_np_call_('GetAccountsList', base || '<client_id>' || public.zv_np_e_(ci) || '</client_id>');
        for a in select unnest(xpath('//*[local-name()="Accounts"]', ex)) loop
          if coalesce(public.zv_np_x_(a, 'id'), '') = '' then continue; end if;
          accs := accs || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', public.zv_np_x_(a, 'id'), 'iban', public.zv_np_x_(a, 'IBAN'),
                    'cur', public.zv_np_x_(a, 'currency'), 'st', public.zv_np_x_(a, 'statuscode'), 'cl', ci)));
        end loop;
      end loop;
      update public.zv_bank b set np = coalesce(b.np, '{}'::jsonb) || jsonb_build_object('accs', accs, 'accs_at', now()) where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
    end if;
    d1 := coalesce(z.full_from, greatest(coalesce(z.start, today - 5), today - 5));
    if z.start is not null and d1 < z.start then d1 := z.start; end if;
    for acc in select * from jsonb_array_elements(accs) loop
      if coalesce(nullif(upper(acc ->> 'cur'), ''), 'UAH') not in ('UAH', '980') then continue; end if;
      iban := coalesce(acc ->> 'iban', acc ->> 'id');
      -- залишок
      d := public.zv_np_call_('GetAccountRest', base || '<account_id>' || public.zv_np_e_(acc ->> 'id') || '</account_id>');
      bl := bl || jsonb_build_object(iban, jsonb_build_object('b', coalesce(nullif(public.zv_np_x_(d, 'available_balance'), '')::numeric, 0),
                 'c', nullif(public.zv_np_x_(d, 'confirmed_balance'), '')::numeric, 'd', to_char(today, 'YYYY-MM-DD')));
      -- виписка (рядок XML усередині відповіді)
      d := public.zv_np_call_('GetAccountExtract', base || '<account_id>' || public.zv_np_e_(acc ->> 'id') || '</account_id><date_from>' || to_char(d1, 'DD.MM.YYYY')
             || '</date_from><date_to>' || to_char(today, 'DD.MM.YYYY') || '</date_to>');
      s := public.zv_np_x_(d, 'extract');
      if coalesce(s, '') = '' then continue; end if;
      ex := xmlparse(document s);
      for doc in select unnest(xpath('//*[local-name()="Docs"]', ex)) loop
        code := trim(coalesce(public.zv_np_x_(doc, 'Code'), ''));
        amt := nullif(regexp_replace(replace(coalesce(((xpath('/*/@Amount', doc))[1])::text, public.zv_np_x_(doc, 'Amount'), ''), ',', '.'), '[^0-9.-]', '', 'g'), '')::numeric;
        dt := public.zv_bank_date_(coalesce(nullif(public.zv_np_x_(doc, 'PayDate'), ''), public.zv_np_x_(doc, 'OrgDate'), public.zv_np_x_(doc, 'Changed')));
        if code = '' or amt is null or amt = 0 or dt is null then continue; end if;
        if coalesce(nullif(upper(coalesce(((xpath('/*/@CurrencyTag', doc))[1])::text, '')), ''), 'UAH') not in ('UAH', '980') then continue; end if;
        ci := replace(coalesce(public.zv_np_x_(doc, 'CreditCodeIBAN'), ''), ' ', ''); di := replace(coalesce(public.zv_np_x_(doc, 'DebitCodeIBAN'), ''), ' ', '');
        k := case when ci <> '' and ci = iban then 'C' when di <> '' and di = iban then 'D'
                  when lower(coalesce(public.zv_np_x_(doc, 'PaymentType'), '')) like 'credit%' then 'C' when amt < 0 then 'D' else 'D' end;
        x := jsonb_strip_nulls(jsonb_build_object('id', 'np' || (acc ->> 'id') || '.' || code, 'a', iban, 'd', to_char(dt, 'YYYY-MM-DD'), 's', abs(amt), 'k', k,
               't', nullif(public.zv_np_x_(doc, 'Purpose'), ''), 'no', nullif(public.zv_np_x_(doc, 'DocNumber'), ''),
               'cn', nullif(public.zv_np_x_(doc, case when k = 'C' then 'DebitName' else 'CreditName' end), ''),
               'ce', nullif(public.zv_np_x_(doc, case when k = 'C' then 'DebitStateCode' else 'CreditStateCode' end), ''),
               'ca', nullif(case when k = 'C' then di else ci end, '')));
        insert into public.zv_bank_tx(owner, fop, bank, id, d, j, seen) values (p_owner, p_fop, 'novapay', x ->> 'id', dt, x, now())
          on conflict (owner, fop, bank, id) do update set d = excluded.d, j = excluded.j,
            seen = case when public.zv_bank_tx.j is distinct from excluded.j then now() else public.zv_bank_tx.seen end;
        n := n + 1;
      end loop;
    end loop;
    update public.zv_bank b set ok_at = now(), err = null, full_from = null,
        bal = case when bl = '{}'::jsonb then b.bal else bl end, bal_at = case when bl <> '{}'::jsonb and b.bal is distinct from bl then now() else b.bal_at end,
        ok_n = (select count(*) from public.zv_bank_tx t where t.owner = b.owner and t.fop = b.fop and t.bank = b.bank and t.d >= current_date - 45)
      where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
  exception when others then
    update public.zv_bank b set err = left(sqlerrm, 300), np = case when sqlerrm ilike '%denied%' or sqlerrm ilike '%jwt%' or sqlerrm ilike '%token%' then b.np - 'jwt' - 'jwt_exp' else b.np end
      where b.owner = p_owner and b.fop = p_fop and b.bank = 'novapay';
  end;
  perform public.zv_bank_publish_(p_owner);
  return n;
end $$;

-- ---------- Склад реєстрів NovaPay за ТТН (build 515) ----------
-- GetRegister замовляє файл «Реєстр переказів» за місяць, DownloadRegister повертає посилання на готовий файл (готується не одразу).
-- Файл зберігаємо як є (base64) і віддаємо в рядок zv_data (app 'zv-bank', key 'Банк/Реєстри НП'); розбирає його програма (js/28a-np-regs.js).
-- Помилка реєстрів пишеться лише сюди: виписка й залишок працюють незалежно від неї.
create table if not exists public.zv_np_reg (
  owner uuid not null references auth.users(id) on delete cascade,
  fop text not null, cl text not null, f date not null,   -- клієнт NovaPay і перше число місяця
  t date, ext text not null default 'CSV', sid text,      -- sid: № замовленого файлу
  st text not null default 'new',                         -- new | wait | ok | err
  n int not null default 0, name text, body text,
  at timestamptz, ok_at timestamptz, err text,
  primary key (owner, fop, cl, f)
);
alter table public.zv_np_reg enable row level security;
revoke all on public.zv_np_reg from anon, authenticated;

create or replace function public.zv_np_reg_publish_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare fl jsonb; st jsonb; h text; nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select coalesce(jsonb_agg(jsonb_build_object('fop', r.fop, 'f', r.f, 'x', r.ext, 'n', r.name, 'b', r.body) order by r.fop, r.cl, r.f), '[]'::jsonb) into fl
    from public.zv_np_reg r where r.owner = p_owner and r.body is not null and r.f >= current_date - 100;
  select coalesce(jsonb_object_agg(x.fop, jsonb_strip_nulls(jsonb_build_object('ok', x.ok, 'err', x.err))), '{}'::jsonb) into st from (
    select r.fop, to_char(max(r.ok_at) at time zone 'Europe/Kyiv', 'YYYY-MM-DD') as ok, (array_agg(r.err order by r.f desc) filter (where r.err is not null))[1] as err
    from public.zv_np_reg r where r.owner = p_owner group by r.fop) x;
  h := md5(fl::text || st::text);
  insert into public.zv_data(owner, app, key, body, hash, ts, dev)
    values (p_owner, 'zv-bank', 'Банк/Реєстри НП', jsonb_build_object('type', 'zv-np-reg', 'files', fl, 'st', st)::text, h, nowms, 'NovaPay')
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
    where public.zv_data.hash is distinct from excluded.hash;
end $$;

-- один прохід: замовити файли, яким пора (поточний місяць і, до 7 числа, попередній; раз на 3 години), і забрати готові. Помилок не кидає.
create or replace function public.zv_bank_np_reg_(p_owner uuid, p_fop text, p_jwt text) returns void
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Kyiv')::date; m0 date := date_trunc('month', today)::date; q public.zv_np_reg; d xml; u text; b bytea; r extensions.http_response; e text;
begin
  insert into public.zv_np_reg(owner, fop, cl, f)
    select distinct p_owner, p_fop, a ->> 'cl', m::date from public.zv_bank z, jsonb_array_elements(coalesce(z.np -> 'accs', '[]'::jsonb)) a, unnest(array[m0, (m0 - interval '1 month')::date]) m
    where z.owner = p_owner and z.fop = p_fop and z.bank = 'novapay' and coalesce(a ->> 'cl', '') <> '' and m >= date '2026-12-01'
    on conflict do nothing;
  for q in select * from public.zv_np_reg x where x.owner = p_owner and x.fop = p_fop
      and (x.st in ('new', 'wait') or x.at < now() - interval '3 hours' and (x.f = m0 or x.f = (m0 - interval '1 month')::date and (today - m0 < 7 or x.ok_at is null))) loop
    begin
      if q.st <> 'wait' then
        q.t := least((q.f + interval '1 month')::date - 1, today);
        d := public.zv_np_call_('GetRegister', '<Type>1</Type><ClientId>' || public.zv_np_e_(q.cl) || '</ClientId><From>' || to_char(q.f, 'DD.MM.YYYY') || '</From><Into>' || to_char(q.t, 'DD.MM.YYYY')
               || '</Into><FileExtension>' || q.ext || '</FileExtension><jwt>' || public.zv_np_e_(p_jwt) || '</jwt>');
        q.sid := public.zv_np_x_(d, 'statement_id');
        if coalesce(q.sid, '') = '' then raise exception 'NovaPay не повернув номер файлу реєстру'; end if;
        update public.zv_np_reg x set sid = q.sid, t = q.t, st = 'wait', n = 0, at = now() where x.owner = q.owner and x.fop = q.fop and x.cl = q.cl and x.f = q.f;
        continue;  -- файл готується; заберемо наступної хвилини
      end if;
      d := public.zv_np_call_('DownloadRegister', '<Type>1</Type><Id>' || public.zv_np_e_(q.sid) || '</Id><jwt>' || public.zv_np_e_(p_jwt) || '</jwt>');
      u := public.zv_np_x_(d, 'url');
      if coalesce(u, '') = '' then
        if q.n >= 15 then raise exception 'NovaPay не підготував файл реєстру (стан: %)', coalesce(public.zv_np_x_(d, 'status'), '?'); end if;
        update public.zv_np_reg x set n = x.n + 1 where x.owner = q.owner and x.fop = q.fop and x.cl = q.cl and x.f = q.f;
        continue;
      end if;
      if u !~* '^https://' then raise exception 'NovaPay повернув посилання не https'; end if;
      perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '40');
      r := extensions.http(row('GET', u, array[]::extensions.http_header[], null, null)::extensions.http_request);
      if r.status <> 200 then raise exception 'NovaPay: файл реєстру, HTTP %', r.status; end if;
      b := extensions.text_to_bytea(r.content);
      if coalesce(length(b), 0) = 0 then raise exception 'NovaPay: файл реєстру порожній'; end if;
      if length(b) > 3000000 then raise exception 'NovaPay: файл реєстру завеликий'; end if;
      if coalesce(r.content_type, '') ilike '%text/html%' then raise exception 'NovaPay: замість файлу реєстру прийшла веб-сторінка'; end if;
      update public.zv_np_reg x set st = 'ok', ok_at = now(), at = now(), err = null, name = public.zv_np_x_(d, 'file_name'), body = encode(b, 'base64')
        where x.owner = q.owner and x.fop = q.fop and x.cl = q.cl and x.f = q.f;
    exception when others then
      e := left(sqlerrm, 300);  -- наступного разу попросимо інший формат: CSV або XLS
      update public.zv_np_reg x set st = 'err', at = now(), err = e, ext = case when x.ext = 'CSV' then 'XLS' else 'CSV' end
        where x.owner = q.owner and x.fop = q.fop and x.cl = q.cl and x.f = q.f;
    end;
  end loop;
  perform public.zv_np_reg_publish_(p_owner);
exception when others then
  raise warning 'zv_np_reg: %', sqlerrm;
end $$;

-- щохвилини з розкладу: ФОП, яким пора (раз на 30 хв або «Оновити зараз»). Процедура (не функція), щоб зберегти новий
-- refresh token окремою транзакцією ще до запитів виписки: навіть якщо далі щось зламається, ключ не загубиться.
create or replace procedure public.zv_bank_np_run()
language plpgsql as $$
declare v record; jwt text;
begin
  if not pg_try_advisory_lock(hashtext('zv-bank-np')) then return; end if;
  for v in select z.owner, z.fop from public.zv_bank z where z.bank = 'novapay' and coalesce(z.token, '') <> ''
             and (z.want or z.sent_at is null or z.sent_at < now() - interval '29 minutes') order by z.sent_at nulls first loop
    select z.np ->> 'jwt' into jwt from public.zv_bank z where z.owner = v.owner and z.fop = v.fop and z.bank = 'novapay'
      and (z.np ->> 'jwt_exp')::timestamptz > now() + interval '10 minutes';
    if jwt is null then
      jwt := public.zv_bank_np_auth_(v.owner, v.fop);
    else
      update public.zv_bank z set sent_at = now(), want = false where z.owner = v.owner and z.fop = v.fop and z.bank = 'novapay';
    end if;
    commit;
    if jwt is not null then perform public.zv_bank_np_data_(v.owner, v.fop, jwt); else perform public.zv_bank_publish_(v.owner); end if;
    commit;
  end loop;
  -- build 515: склад реєстрів — окремо від виписки, з уже чинним JWT (сам по собі вхід не робить)
  for v in select z.owner, z.fop, z.np ->> 'jwt' as jwt from public.zv_bank z where z.bank = 'novapay' and coalesce(z.token, '') <> '' and coalesce(z.np ->> 'jwt', '') <> ''
             and (z.np ->> 'jwt_exp')::timestamptz > now() + interval '2 minutes'
             and (z.sent_at > now() - interval '3 minutes' or exists (select 1 from public.zv_np_reg r where r.owner = z.owner and r.fop = z.fop and r.st = 'wait')) loop
    perform public.zv_bank_np_reg_(v.owner, v.fop, v.jwt);
    commit;
  end loop;
  perform pg_advisory_unlock(hashtext('zv-bank-np'));
end $$;

-- для програми: зберегти доступ NovaPay для ФОП (лише власник). p_token '' — відключити; null — не змінювати ключ (лише дату).
create or replace function public.zv_bank_np_key(p_fop text, p_login text, p_token text, p_cert text, p_start date) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); f text := nullif(trim(coalesce(p_fop, '')), ''); old public.zv_bank; k jsonb;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if f is null or length(f) > 40 then raise exception 'bad fop'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'Ключ може зберегти лише власник даних'; end if;
  if p_token is not null and trim(p_token) = '' then
    delete from public.zv_bank z where z.owner = me and z.fop = f and z.bank = 'novapay';
    delete from public.zv_bank_tx z where z.owner = me and z.fop = f and z.bank = 'novapay';
    delete from public.zv_np_reg z where z.owner = me and z.fop = trim(p_fop);
    if exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv-bank' and d.key = 'Банк/Реєстри НП') then perform public.zv_np_reg_publish_(me); end if;
    perform public.zv_bank_publish_(me);
    return json_build_object('ok', true, 'deleted', true);
  end if;
  select * into old from public.zv_bank z where z.owner = me and z.fop = f and z.bank = 'novapay';
  if p_token is not null and coalesce(trim(p_login), '') = '' and found then p_login := old.token::jsonb ->> 'login'; end if;  -- новий токен без логіна: логін лишається збережений
  if p_token is not null then
    if coalesce(trim(p_login), '') = '' or coalesce(trim(p_cert), '') = '' then raise exception 'Потрібні логін, refresh token і сертифікат'; end if;
    if length(p_token) > 4000 or length(p_cert) > 8000 or length(p_login) > 200 then raise exception 'Задовгі дані'; end if;
    k := jsonb_build_object('login', trim(p_login), 'rt', trim(p_token), 'rt0', trim(p_token), 'cert', trim(replace(p_cert, chr(13), '')));
  elsif not found then raise exception 'Спершу вставте refresh token';
  elsif coalesce(trim(p_login), '') <> '' or coalesce(trim(p_cert), '') <> '' then
    -- лише виправити логін (або сертифікат), не вводячи токен заново
    k := old.token::jsonb || jsonb_strip_nulls(jsonb_build_object('login', nullif(trim(coalesce(p_login, '')), ''), 'cert', nullif(trim(replace(coalesce(p_cert, ''), chr(13), '')), '')));
  end if;
  insert into public.zv_bank(owner, fop, bank, token, start, full_from, err, want, np)
    values (me, f, 'novapay', k::text, coalesce(p_start, date_trunc('month', current_date - interval '1 month')::date), coalesce(p_start, date_trunc('month', current_date - interval '1 month')::date), null, true, null)
    on conflict (owner, fop, bank) do update set
      token = coalesce(excluded.token, public.zv_bank.token),
      start = coalesce(p_start, public.zv_bank.start),
      full_from = case when (p_start is not null and p_start is distinct from public.zv_bank.start) or k is not null then coalesce(p_start, public.zv_bank.start) else public.zv_bank.full_from end,
      np = case when k is not null then null else public.zv_bank.np end,
      err = null, want = true;
  return json_build_object('ok', true);
end $$;

revoke all on function public.zv_np_e_(text) from public, anon, authenticated;
revoke all on function public.zv_np_x_(xml, text) from public, anon, authenticated;
revoke all on function public.zv_np_call_(text, text) from public, anon, authenticated;
revoke all on function public.zv_bank_np_auth_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_bank_np_data_(uuid, text, text) from public, anon, authenticated;
revoke all on function public.zv_np_reg_publish_(uuid) from public, anon, authenticated;
revoke all on function public.zv_bank_np_reg_(uuid, text, text) from public, anon, authenticated;
revoke all on procedure public.zv_bank_np_run() from public, anon, authenticated;
revoke all on function public.zv_bank_np_key(text, text, text, text, date) from public, anon;
grant execute on function public.zv_bank_np_key(text, text, text, text, date) to authenticated;
select cron.schedule('zv-bank-np', '* * * * *', $$call public.zv_bank_np_run()$$);
-- ===================== /NovaPay =====================

-- ===================== Платежі в ПриватБанк (build 270) =====================
-- Кнопка «Приват24» у «Плані оплат»: програма передає реквізити (рахунок платника, IBAN і код отримувача, суму, призначення),
-- сервер з токеном Автоклієнта одразу створює платіж (POST https://acp.privatbank.ua/api/proxy/payment/create через розширення http;
-- тіло — JSON лише з ASCII (\\uXXXX), бо банк читає тіло як Windows-1251 і не приймає charset у Content-Type).
-- Платіж з'являється в Приват24 для бізнесу непідписаним — підписує його власник своїм КЕП у банку.
-- Токен має дозволяти сервіс платежів (Приват24 → Автоклієнт → «Обмеження по сервісам»: увімкнути створення платежів).
create table if not exists public.zv_bank_pay (
  owner uuid not null references auth.users(id) on delete cascade,
  id text not null,                  -- id з програми (один і той самий рядок плану не створюється двічі)
  fop text not null,
  req bigint,                        -- id запиту pg_net
  no text,                           -- номер документа
  body jsonb,
  st text not null default 'sent',   -- sent | ok | err
  ref text, err text,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  primary key (owner, id)
);
alter table public.zv_bank_pay enable row level security;
revoke all on public.zv_bank_pay from anon, authenticated;

-- забрати відповіді банку на створені платежі
create or replace function public.zv_bank_pay_collect_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare q record; r record; j jsonb; rf text;
begin
  for q in select * from public.zv_bank_pay z where z.owner = p_owner and z.st = 'sent' for update skip locked loop
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = q.req;
    if not found then
      if q.created_at < now() - interval '3 minutes' then
        update public.zv_bank_pay z set st = 'err', done_at = now(), err = 'ПриватБанк не відповів. Перевірте в Приват24, чи платіж створено, перш ніж створювати ще раз'
          where z.owner = q.owner and z.id = q.id;
      end if;
      continue;
    end if;
    begin j := r.content::jsonb; exception when others then j := null; end;
    rf := coalesce(j ->> 'payment_ref', jsonb_path_query_first(coalesce(j, '{}'::jsonb), 'lax $.**.payment_ref') #>> '{}');
    if r.status_code in (200, 201) and coalesce(rf, '') <> '' then
      update public.zv_bank_pay z set st = 'ok', ref = rf, err = null, done_at = now() where z.owner = q.owner and z.id = q.id;
    else
      update public.zv_bank_pay z set st = 'err', done_at = now(), err = left(case
          when r.status_code = 401 then 'ПриватБанк: токен недійсний'
          when r.status_code = 403 then 'ПриватБанк: токену заборонено створювати платежі (Приват24 → Автоклієнт → «Обмеження по сервісам»: увімкніть платежі)'
          else coalesce(nullif(concat_ws(' · ', j ->> 'message', nullif(j ->> 'serviceCode', '')), ''), r.error_msg,
                        case when r.timed_out then 'ПриватБанк не відповів вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end) end, 400)
        where z.owner = q.owner and z.id = q.id;
    end if;
  end loop;
end $$;

-- JSON лише з ASCII: кожна не-ASCII літера як \uXXXX. ПриватБанк читає тіло як Windows-1251 і не приймає charset у Content-Type,
-- тож UTF-8 літери він бачить «кривими» («Incorrect symbols»); \u-escape однаково розуміє будь-яке кодування.
create or replace function public.zv_json_ascii_(p text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(case when ascii(c) < 128 then c when ascii(c) <= 65535 then '\u' || lpad(to_hex(ascii(c)), 4, '0') else '' end, '' order by n), '')
  from regexp_split_to_table(coalesce(p, ''), '') with ordinality as t(c, n)
$$;

-- для програми: створити платіж (лише власник даних). p_pay: {payer, iban, code, name, sum, purpose}
create or replace function public.zv_bank_pay(p_fop text, p_id text, p_pay json) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); z public.zv_bank; old public.zv_bank_pay; pj jsonb := coalesce(p_pay::jsonb, '{}'::jsonb);
  payer text; iban text; code text; nm text; pur text; amt numeric; dno text; b jsonb; accs text[]; lim int; r extensions.http_response; rf text; j jsonb; att int;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if coalesce(p_id, '') = '' or length(p_id) > 200 then raise exception 'bad id'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'Платіж може створити лише власник даних'; end if;
  select * into z from public.zv_bank x where x.owner = me and x.fop = p_fop and x.bank = 'privat';
  if not found or coalesce(z.token, '') = '' then raise exception 'Для цього ФОП не підключено ПриватБанк («Банки (API)»)'; end if;
  select * into old from public.zv_bank_pay x where x.owner = me and x.id = p_id;
  if found and old.st in ('sent', 'ok') and not coalesce((pj ->> 'again')::boolean, false) then
    return json_build_object('id', old.id, 'st', old.st, 'ref', old.ref, 'no', old.no, 'err', old.err, 'dup', true);
  end if;
  payer := upper(regexp_replace(coalesce(pj ->> 'payer', ''), '\s', '', 'g'));
  iban := upper(regexp_replace(coalesce(pj ->> 'iban', ''), '\s', '', 'g'));
  code := regexp_replace(coalesce(pj ->> 'code', ''), '\D', '', 'g');
  nm := left(btrim(coalesce(pj ->> 'name', '')), 140);
  pur := btrim(regexp_replace(coalesce(pj ->> 'purpose', ''), '\s+', ' ', 'g'));
  begin amt := round((pj ->> 'sum')::numeric, 2); exception when others then amt := null; end;
  select array_agg(distinct a) into accs from (
    select jsonb_object_keys(coalesce(z.bal, '{}'::jsonb)) a
    union select t.j ->> 'a' from public.zv_bank_tx t where t.owner = me and t.fop = p_fop and t.bank = 'privat' and t.j ? 'a') s;
  if payer = '' or not (payer = any(coalesce(accs, '{}'))) then raise exception 'Рахунок платника не з цього підключення ПриватБанку'; end if;
  if iban !~ '^UA\d{27}$' then raise exception 'IBAN отримувача має бути UA і 27 цифр'; end if;
  if code !~ '^(\d{8}|\d{10})$' then raise exception 'Код отримувача: 8 цифр (ЄДРПОУ) або 10 (РНОКПП)'; end if;
  if nm = '' then raise exception 'Не вказано назву отримувача'; end if;
  if amt is null or amt <= 0 or amt > 10000000 then raise exception 'Неправильна сума'; end if;
  lim := case when substr(iban, 5, 6) = '899998' then 140 else 420 end;  -- до бюджету (МФО 899998) — 140 символів
  if length(pur) < 5 or length(pur) > lim then raise exception 'Призначення: від 5 до % символів (зараз %)', lim, length(pur); end if;
  dno := to_char(now() at time zone 'Europe/Kyiv', 'DDHH24MISS');  -- номер документа: день+час, без повторів
  while exists (select 1 from public.zv_bank_pay x where x.owner = me and x.no = dno and x.created_at > now() - interval '40 days') loop
    dno := lpad(((dno::bigint + 1) % 100000000)::text, 8, '0');
  end loop;
  b := jsonb_build_object('document_number', dno, 'payer_account', payer, 'recipient_account', iban, 'recipient_nceo', code,
         'payment_naming', nm, 'payment_amount', to_char(amt, 'FM9999999990.00'), 'payment_destination', pur,
         'payment_ccy', 'UAH', 'document_type', 'cr');
  insert into public.zv_bank_pay(owner, id, fop, req, no, body, st, ref, err, created_at, done_at)
    values (me, p_id, p_fop, null, dno, b, 'sent', null, null, now(), null)
    on conflict (owner, id) do update set fop = excluded.fop, req = null, no = excluded.no, body = excluded.body,
      st = 'sent', ref = null, err = null, created_at = now(), done_at = null;
  -- одразу (синхронно, розширення http): тіло — ASCII-JSON, Content-Type рівно application/json.
  -- Якщо банк відповів «Uncaught error / ACM…» на рахунок платника в IBAN — ще одна спроба з номером рахунку без IBAN (14 цифр).
  for att in 1..2 loop
    begin
      perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '7');
      r := extensions.http(row('POST', 'https://acp.privatbank.ua/api/proxy/payment/create',
             array[row('token', z.token)::extensions.http_header, row('User-Agent', 'Zvitnist')::extensions.http_header, row('Accept', 'application/json')::extensions.http_header,
                   row('Expect', '')::extensions.http_header],  -- без «Expect: 100-continue» (curl додає його для тіла понад 1 КБ)
             'application/json', public.zv_json_ascii_(b::text))::extensions.http_request);
    exception when others then
      update public.zv_bank_pay x set st = 'err', done_at = now(), err = left('ПриватБанк не відповів (' || sqlerrm || '). Перевірте в Приват24, чи платіж створено, перш ніж створювати ще раз', 400)
        where x.owner = me and x.id = p_id;
      return json_build_object('id', p_id, 'st', 'err', 'no', dno, 'err', (select x.err from public.zv_bank_pay x where x.owner = me and x.id = p_id));
    end;
    begin j := r.content::jsonb; exception when others then j := null; end;
    exit when att = 2 or r.status in (200, 201) or coalesce(r.content, '') !~* '(ACM\d|uncaught)' or substr(payer, 5, 6) <> '305299';
    dno := lpad(((dno::bigint + 1) % 100000000)::text, 8, '0');
    b := b || jsonb_build_object('payer_account', ltrim(substr(payer, 11), '0'), 'document_number', dno);
    update public.zv_bank_pay x set no = dno, body = b where x.owner = me and x.id = p_id;
  end loop;
  rf := coalesce(j ->> 'payment_ref', jsonb_path_query_first(coalesce(j, '{}'::jsonb), 'lax $.**.payment_ref') #>> '{}');
  if r.status in (200, 201) and coalesce(rf, '') <> '' then
    update public.zv_bank_pay x set st = 'ok', ref = rf, err = null, done_at = now() where x.owner = me and x.id = p_id;
  else
    update public.zv_bank_pay x set st = 'err', done_at = now(), err = left(case
        when r.status = 401 then 'ПриватБанк: токен недійсний'
        when r.status = 403 then 'ПриватБанк: токену заборонено створювати платежі (Приват24 → Автоклієнт → «Обмеження по сервісам»: увімкніть платежі)'
        else coalesce(nullif(concat_ws(' · ', j ->> 'message', nullif(j ->> 'serviceCode', ''), 'HTTP ' || r.status, nullif(j ->> 'requestId', '')), ''), 'HTTP ' || coalesce(r.status::text, '?') || ' ' || left(coalesce(r.content, ''), 200)) end, 400)
      where x.owner = me and x.id = p_id;
  end if;
  return (select json_build_object('id', x.id, 'st', x.st, 'ref', x.ref, 'no', x.no, 'err', x.err,
            'at', to_char(coalesce(x.done_at, x.created_at) at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'))
          from public.zv_bank_pay x where x.owner = me and x.id = p_id);
end $$;

-- для програми: стан створених платежів
create or replace function public.zv_bank_pay_st(p_ids text[]) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not authenticated'; end if;
  perform public.zv_bank_pay_collect_(me);
  return json_build_object('rows', coalesce((select json_agg(json_build_object('id', z.id, 'st', z.st, 'ref', z.ref, 'no', z.no, 'err', z.err,
      'at', to_char(coalesce(z.done_at, z.created_at) at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI')))
    from public.zv_bank_pay z where z.owner = me and z.id = any(coalesce(p_ids, '{}'))), '[]'::json));
end $$;
revoke all on function public.zv_bank_pay_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_bank_pay(text, text, json) from public, anon;
revoke all on function public.zv_bank_pay_st(text[]) from public, anon;
grant execute on function public.zv_bank_pay(text, text, json) to authenticated;
grant execute on function public.zv_bank_pay_st(text[]) to authenticated;
-- ===================== /Платежі =====================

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
