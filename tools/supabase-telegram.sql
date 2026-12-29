-- Ранковий підсумок помічника «Звітності» у Telegram.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: «Звітність» (лише у власника) передає серверу короткий список справ на найближчі 7 днів: назва і дата, без
-- постачальників і покупців, і готовий текст «Гроші» на кожен ранок: доступно на рахунках, до оплати, нестача за ФОП
-- (функція zv_tg_put). Розклад pg_cron щохвилини перевіряє, чи настав вибраний час за Києвом,
-- складає повідомлення (гроші, прострочене, сьогодні, завтра + кількості термінових справ 9119) і надсилає його в Telegram через pg_net.
-- Програма при цьому може бути закрита.
--
-- Версія 3: 1) залишки ПриватБанку й НоваПей для ранкового звіту сервер бере зі своїх свіжих даних (supabase-bank.sql, раз на 30 хвилин), а не з моменту
-- останнього відкриття «Звітності»; 2) якщо грошей бракує, називає платежі, які можна перенести; 3) вечірній звіт: виручка точок за день з Poster
-- (supabase-poster.sql) і 9119 порівняно з планом; 4) кнопки під списком на сьогодні: банк, з якого оплачено, «Зроблено», «Завтра», «Скасувати».
-- Натискання сервер складає в zv_tg_act, у дані програми їх записує сама «Звітність», коли її відкрито у власника. Платежів у банку бот не створює.
-- Токен бота лежить у таблиці zv_tg без жодних прав для сайту: прочитати його через сайт не можна, записати може лише власник даних.
-- Бот пише лише в той чат, з якого прийшла команда /start з одноразовим кодом із програми.

create extension if not exists pg_net;
create extension if not exists pg_cron;
create extension if not exists http with schema extensions;

create table if not exists public.zv_tg (
  owner uuid primary key references auth.users(id) on delete cascade,
  token text, bot text,
  code text,                          -- одноразовий код підключення (/start <код>)
  chat bigint, who text,
  send_at time not null default '08:30',
  wd boolean not null default false,  -- лише пн–пт
  active boolean not null default true,
  items jsonb, items_at timestamptz,
  sent_on date, tries int not null default 0,
  req bigint, kind text, req_at timestamptz,  -- поточний запит: me | upd | day | test
  ok_at timestamptz, err text
);
alter table public.zv_tg enable row level security;
revoke all on public.zv_tg from public, anon, authenticated;
alter table public.zv_tg add column if not exists eve_on boolean not null default true;   -- вечірній звіт
alter table public.zv_tg add column if not exists eve_at time not null default '21:30';
alter table public.zv_tg add column if not exists eve_sent date;
alter table public.zv_tg add column if not exists eve jsonb;                              -- запити до Poster, на які чекаємо: {d, r: {акаунт: id}}
alter table public.zv_tg add column if not exists eve_asked timestamptz;
alter table public.zv_tg add column if not exists upd_off bigint;                         -- останнє прочитане натискання

-- рядки повідомлення з кнопками й натиснуте
create table if not exists public.zv_tg_act (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  batch bigint not null, n int not null,
  key text not null,                  -- JSON від програми: {r, s, f, ev} — платіж, {e} — подія
  kind text not null, t text not null, banks text not null default '',
  st text, bank text, at timestamptz, -- paid | done | snz; коли натиснуто
  taken timestamptz, ok boolean not null default false,
  created timestamptz not null default now()
);
create index if not exists zv_tg_act_o on public.zv_tg_act(owner, batch);
create sequence if not exists public.zv_tg_batch;
alter table public.zv_tg_act enable row level security;
revoke all on public.zv_tg_act from public, anon, authenticated;
revoke all on sequence public.zv_tg_act_id_seq, public.zv_tg_batch from public, anon, authenticated;

-- власник даних «Звітності», який зараз увійшов
create or replace function public.zv_tg_me_() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'Підсумок у Telegram налаштовує лише власник даних'; end if;
  return me;
end $$;

-- запит до Telegram; відповідь забирає zv_tg_collect_
create or replace function public.zv_tg_call_(p_owner uuid, p_kind text, p_method text, p_body jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare tok text; id bigint;
begin
  select z.token into tok from public.zv_tg z where z.owner = p_owner;
  if coalesce(tok, '') = '' then return; end if;
  id := net.http_post(url => 'https://api.telegram.org/bot' || tok || '/' || p_method, body => p_body,
                      headers => '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds => 15000);
  update public.zv_tg z set req = id, kind = p_kind, req_at = now() where z.owner = p_owner;
end $$;

-- 1234.5 → «1 234,50»; текст → число
create or replace function public.zv_tg_m_(p numeric) returns text language sql immutable set search_path = '' as $$
  select translate(to_char(round(coalesce(p, 0), 2), 'FM999,999,999,990.00'), ',.', chr(160) || ',') $$;
create or replace function public.zv_tg_n_(p text) returns numeric language sql immutable set search_path = '' as $$
  select case when replace(trim(p), ',', '.') ~ '^-?[0-9]+([.][0-9]*)?$' then replace(trim(p), ',', '.')::numeric else 0 end $$;
create or replace function public.zv_tg_arr_(p jsonb) returns setof jsonb language sql immutable set search_path = '' as $$
  select e from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e $$;

-- «Гроші» на ранок: дані програми (j) + свіжі залишки з банку. Залишок сервера береться, якщо він новіший за той, що вже бачила програма.
-- Оплачене кнопками, але ще не записане в програму, віднімається від «до оплати» (і від залишку, якщо банк ще не показав нового)
create or replace function public.zv_tg_money_(p_owner uuid, j jsonb, p_items_at timestamptz) returns text
language plpgsql stable security definer set search_path = '' as $$
declare f jsonb; b jsonb; m jsonb; tot numeric; sm numeric; paid numeric; ds numeric; ws numeric; av numeric; sh numeric; acc numeric; bs timestamptz; z record; found_ boolean; out text := ''; ln text;
  okat timestamptz; bn text[] := '{}'; mv text; mn int; one jsonb;
begin
  for f in select * from public.zv_tg_arr_(j -> 'f') loop
    tot := 0;
    select coalesce(sum(public.zv_tg_n_(a.key::jsonb ->> 's')), 0) into paid from public.zv_tg_act a
      where a.owner = p_owner and a.st = 'paid' and a.at > p_items_at and coalesce(a.key::jsonb ->> 'f', '') = coalesce(f ->> 'id', '');
    for b in select * from public.zv_tg_arr_(f -> 'b') loop
      sm := public.zv_tg_n_(b ->> 1); bs := p_items_at;
      if b ->> 0 in ('П', 'Н') then
        begin
          select x.bal, x.bal_at, x.ok_at into z from public.zv_bank x where x.owner = p_owner and x.fop = f ->> 'id' and x.bank = case b ->> 0 when 'П' then 'privat' else 'novapay' end and coalesce(x.token, '') <> '' and x.bal is not null and x.bal_at is not null;
          found_ := found;
        exception when undefined_table or undefined_column then found_ := false; end;
        if found_ then
          if b ->> 2 is null and z.bal_at > to_timestamp(public.zv_tg_n_(b ->> 3) / 1000) or to_char(z.bal_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS') > b ->> 2 then
            select sum(public.zv_tg_n_(e.value ->> 'b')) into acc from jsonb_each(z.bal) e where not coalesce(j -> 'off', '[]'::jsonb) ? e.key;
            if acc is not null then sm := acc; bs := z.bal_at; end if;
          end if;
          okat := least(okat, z.ok_at); bn := bn || case b ->> 0 when 'П' then 'ПриватБанк' else 'НоваПей' end;
        end if;
      end if;
      tot := tot + sm - (select coalesce(sum(public.zv_tg_n_(a.key::jsonb ->> 's')), 0) from public.zv_tg_act a
        where a.owner = p_owner and a.st = 'paid' and a.bank = b ->> 0 and a.at > greatest(bs, p_items_at) and coalesce(a.key::jsonb ->> 'f', '') = f ->> 'id');
    end loop;
    found_ := jsonb_array_length(coalesce(f -> 'b', '[]'::jsonb)) > 0;
    av := tot + public.zv_tg_n_(f ->> 'lim') - public.zv_tg_n_(f ->> 'res');
    ds := greatest(0, public.zv_tg_n_(f ->> 'ds') - paid); ws := greatest(0, public.zv_tg_n_(f ->> 'ws') - paid);
    ln := (f ->> 'n') || case when coalesce(f ->> 'id', '') = '' then '' when not found_ then ': залишок не внесено' else ': доступно ' || public.zv_tg_m_(av) || ' грн' end;
    if found_ and public.zv_tg_n_(f ->> 'lim') > 0 then
      ln := ln || ' (залишок ' || public.zv_tg_m_(tot) || ', ліміт ' || public.zv_tg_m_(public.zv_tg_n_(f ->> 'lim')) || case when public.zv_tg_n_(f ->> 'res') > 0 then ', резерв ' || public.zv_tg_m_(public.zv_tg_n_(f ->> 'res')) else '' end || ')';
    end if;
    if ws = 0 then ln := ln || E'\n– на 7 днів оплат немає';
    else
      if ds = 0 then ln := ln || E'\n– сьогодні оплат немає';
      else
        ln := ln || E'\n– до оплати сьогодні ' || public.zv_tg_m_(ds) || ' грн' || case when public.zv_tg_n_(f ->> 'late') > 0 and paid = 0 then ' (прострочено ' || public.zv_tg_m_(public.zv_tg_n_(f ->> 'late')) || ' грн)' else '' end;
        if found_ then ln := ln || case when av < ds then ', не вистачає ' || public.zv_tg_m_(ds - av) else ', залишиться ' || public.zv_tg_m_(av - ds) end || ' грн'; end if;
      end if;
      if ws <> ds then
        ln := ln || E'\n– до ' || to_char((f ->> 'wd')::date, 'DD.MM') || ' разом ' || public.zv_tg_m_(ws) || ' грн' || case when not found_ then '' when av < ws then ', не вистачає ' || public.zv_tg_m_(ws - av) || ' грн' else ', залишиться ' || public.zv_tg_m_(av - ws) || ' грн' end;
      end if;
      -- що перенести: найменший платіж, якого досить; якщо одного мало — від найбільших
      sh := ds - av;
      if found_ and sh > 0 and paid = 0 then
        select e into one from public.zv_tg_arr_(f -> 'mv') e where public.zv_tg_n_(e ->> 1) >= sh order by public.zv_tg_n_(e ->> 1) limit 1;
        mv := ''; acc := 0; mn := 0;
        if one is not null then mv := (one ->> 0) || ' ' || public.zv_tg_m_(public.zv_tg_n_(one ->> 1)); acc := public.zv_tg_n_(one ->> 1);
        else
          for m in select e from public.zv_tg_arr_(f -> 'mv') e order by public.zv_tg_n_(e ->> 1) desc loop
            exit when acc >= sh; acc := acc + public.zv_tg_n_(m ->> 1); mn := mn + 1;
            if mn <= 6 then mv := mv || case when mv = '' then '' else '; ' end || (m ->> 0) || ' ' || public.zv_tg_m_(public.zv_tg_n_(m ->> 1)); end if;
          end loop;
          if mn > 6 then mv := mv || ' і ще ' || (mn - 6); end if;
        end if;
        one := null;
        if mv <> '' then ln := ln || E'\n– можна перенести: ' || mv || case when acc < sh then '; після цього бракуватиме ще ' || public.zv_tg_m_(sh - acc) || ' грн' else '' end; end if;
      end if;
    end if;
    if coalesce(f ->> 'o', '') <> '' then ln := ln || E'\n– внесено вручну: ' || (f ->> 'o'); end if;
    out := out || case when out = '' then '' else E'\n' end || ln;
  end loop;
  if okat is not null then out := out || E'\nЗалишки (' || (select string_agg(distinct x, ', ') from unnest(bn) x) || ') — з банку ' || to_char(okat at time zone 'Europe/Kyiv', 'DD.MM о HH24:MI') || '.'; end if;
  return nullif(out, '');
end $$;

-- текст підсумку на день p_day
create or replace function public.zv_tg_text_(p_owner uuid, p_day date) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_tg; z9 jsonb; mj jsonb; s text; hdr text; out text := ''; n int := 0; at timestamp;
  dn text[] := array['понеділок','вівторок','середу','четвер','п’ятницю','суботу','неділю'];
begin
  select * into v from public.zv_tg z where z.owner = p_owner;
  hdr := 'Доброго ранку! Справи на ' || dn[extract(isodow from p_day)::int] || ', ' || to_char(p_day, 'DD.MM.YYYY');
  select e into mj from public.zv_tg_arr_(v.items) e where e ->> 'k' = 'm' and (e ->> 'd')::date = p_day limit 1;
  s := mj ->> 't';
  if mj ? 'j' then
    begin s := coalesce(public.zv_tg_money_(p_owner, mj -> 'j', v.items_at), s); exception when others then raise warning 'zv_tg_money_: %', sqlerrm; end;
  end if;
  if s is not null then hdr := hdr || E'\n\nГроші:\n' || s; end if;
  select string_agg('• ' || (e ->> 't') || ' (до ' || to_char((e ->> 'd')::date, 'DD.MM') || ')', E'\n' order by e ->> 'd'), count(*) into s, n
    from jsonb_array_elements(coalesce(v.items, '[]'::jsonb)) e where e ->> 'k' is null and (e ->> 'd')::date < p_day and (e ->> 'd')::date >= p_day - 14 and coalesce((e ->> 'f')::date, p_day) <= p_day;
  if n > 0 then out := out || E'\n\nПрострочено:\n' || s; end if;
  for i in 0 .. 1 loop
    select string_agg('• ' || (e ->> 't'), E'\n'), count(*) into s, n
      from jsonb_array_elements(coalesce(v.items, '[]'::jsonb)) e where e ->> 'k' is null and (e ->> 'd')::date = p_day + i and coalesce((e ->> 'f')::date, p_day) <= p_day;
    if n > 0 then out := out || E'\n\n' || (array['Сьогодні:','Завтра:'])[i + 1] || E'\n' || s; end if;
  end loop;
  begin
    select d.body::jsonb into z9 from public.zv_data d where d.owner = p_owner and d.app = 'z9119-out' and d.key = 'Справи/9119';
    select string_agg('• ' || (e ->> 't'), E'\n'), count(*) into s, n
      from jsonb_array_elements(case when jsonb_typeof(z9 -> 'items') = 'array' then z9 -> 'items' else '[]'::jsonb end) e where e ->> 'lvl' = '0';
    if n > 0 then out := out || E'\n\nІнтернет-магазин 9119' || case when (z9 ->> 'd')::date < p_day - 1 then ' (дані на ' || to_char((z9 ->> 'd')::date, 'DD.MM') || ')' else '' end || E':\n' || s; end if;
  exception when others then null; end;
  if out = '' then out := E'\n\nТермінових справ немає.'; end if;
  select count(*) into n from public.zv_tg_act a where a.owner = p_owner and a.st is not null and not a.ok and a.at > v.items_at;
  if n > 0 then out := out || E'\n\nВідмічено кнопками й ще не записано в програму: ' || n || '. Відкрийте «Звітність», щоб записати; до того список вище їх ще показує.'; end if;
  at := v.items_at at time zone 'Europe/Kyiv';
  if at is null then out := out || E'\n\nСписок справ ще не передано: відкрийте «Звітність».';
  elsif at < p_day - 7 then out := out || E'\n\nУвага: «Звітність» не відкривали з ' || to_char(at, 'DD.MM') || ', список може бути неповним.';
  else out := out || E'\n\nЗа даними «Звітності» на ' || to_char(at, 'DD.MM HH24:MI') || '.'; end if;
  return left(hdr || out, 4000);
end $$;

-- короткий запит до Telegram з відповіддю одразу (кнопки); помилка — null
create or replace function public.zv_tg_http_(p_token text, p_method text, p_body jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '8'); perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT', '5');  -- типово розширення чекає на з’єднання лише секунду
  r := extensions.http(row('POST', 'https://api.telegram.org/bot' || p_token || '/' || p_method, null, 'application/json', p_body::text)::extensions.http_request);
  return r.content::jsonb;
exception when others then return null;
end $$;

-- повідомлення з кнопками: {text, kb}
create or replace function public.zv_tg_actview_(p_owner uuid, p_batch bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.zv_tg_act; tx text := E'Відмітити тут. Число на кнопці — номер рядка, назва банку — звідки вже оплачено.\n'; kb jsonb := '[]'::jsonb; rw jsonb; c text;
begin
  for a in select * from public.zv_tg_act x where x.owner = p_owner and x.batch = p_batch order by x.n loop
    tx := tx || E'\n' || a.n || '. ' || case a.st when 'paid' then '✅ оплачено, ' || case a.bank when 'П' then 'ПриватБанк' when 'Р' then 'Райффайзен' else 'НоваПей' end || ': ' when 'done' then '✅ зроблено: ' when 'snz' then '⏰ завтра: ' else '' end || a.t;
    if a.st is null then
      rw := '[]'::jsonb;
      if a.kind = 'p' then
        foreach c in array string_to_array(a.banks, null) loop
          rw := rw || jsonb_build_object('text', a.n || ' ✓ ' || case c when 'П' then 'Приват' when 'Р' then 'Райф' else 'НоваПей' end, 'callback_data', a.id || ':' || case c when 'П' then 'P' when 'Р' then 'R' else 'N' end);
        end loop;
      else rw := rw || jsonb_build_object('text', a.n || ' ✓ Зроблено', 'callback_data', a.id || ':D'); end if;
      kb := kb || jsonb_build_array(rw || jsonb_build_object('text', a.n || ' ⏰ Завтра', 'callback_data', a.id || ':Z'));
    elsif a.taken is null then
      kb := kb || jsonb_build_array(jsonb_build_array(jsonb_build_object('text', a.n || ' ↩ Скасувати', 'callback_data', a.id || ':U')));
    end if;
  end loop;
  return jsonb_build_object('text', left(tx, 4000), 'kb', jsonb_build_object('inline_keyboard', kb));
end $$;

-- після ранкового підсумку: список на сьогодні з кнопками (до 15 рядків)
create or replace function public.zv_tg_actsend_(p_owner uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_tg; bt bigint; w jsonb; k int;
begin
  select * into v from public.zv_tg z where z.owner = p_owner;
  delete from public.zv_tg_act a where a.owner = p_owner and (a.st is null or (a.ok and a.at < now() - interval '30 days'));
  bt := nextval('public.zv_tg_batch');
  insert into public.zv_tg_act(owner, batch, n, key, kind, t, banks)
    select p_owner, bt, row_number() over (order by q.o), q.key, q.kind, q.t, q.b from (
      select e ->> 'key' as key, e ->> 'kind' as kind, (e ->> 't') || case when (e ->> 'd')::date < p_day then ' (до ' || to_char((e ->> 'd')::date, 'DD.MM') || ')' else '' end as t, coalesce(e ->> 'b', '') as b, i as o
      from jsonb_array_elements(coalesce(v.items, '[]'::jsonb)) with ordinality x(e, i)
      where e ->> 'k' = 'a' and (e ->> 'd')::date <= p_day and coalesce((e ->> 'f')::date, p_day) <= p_day
        and not exists (select 1 from public.zv_tg_act a where a.owner = p_owner and a.key = e ->> 'key' and a.st is not null
                        and (a.at > v.items_at or not a.ok) and (a.st <> 'snz' or (a.at at time zone 'Europe/Kyiv')::date >= p_day))
      order by i limit 15) q;
  get diagnostics k = row_count;
  if k = 0 or v.chat is null then return; end if;
  w := public.zv_tg_actview_(p_owner, bt);
  perform public.zv_tg_http_(v.token, 'sendMessage', jsonb_build_object('chat_id', v.chat, 'text', w ->> 'text', 'reply_markup', w -> 'kb'));
end $$;

-- прочитати натискання кнопок (раз на хвилину); приймаються лише з чату власника
create or replace function public.zv_tg_poll_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_tg; j jsonb; u jsonb; c jsonb; a public.zv_tg_act; d text; msg text; w jsonb; off bigint;
begin
  select * into v from public.zv_tg z where z.owner = p_owner;
  if v.chat is null or coalesce(v.token, '') = '' then return; end if;
  if not exists (select 1 from public.zv_tg_act x where x.owner = p_owner and x.created > now() - interval '3 days') then return; end if;
  j := public.zv_tg_http_(v.token, 'getUpdates', jsonb_strip_nulls(jsonb_build_object('offset', v.upd_off, 'timeout', 0, 'limit', 50, 'allowed_updates', '["callback_query"]'::jsonb)));
  for u in select * from public.zv_tg_arr_(j -> 'result') loop
    off := greatest(off, (u ->> 'update_id')::bigint + 1); c := u -> 'callback_query';
    if c is null or c -> 'from' ->> 'id' is distinct from v.chat::text or c -> 'message' -> 'chat' ->> 'id' is distinct from v.chat::text then continue; end if;
    d := coalesce(c ->> 'data', ''); if d !~ '^[0-9]{1,18}:[PRNDZU]$' then continue; end if;
    select * into a from public.zv_tg_act x where x.id = split_part(d, ':', 1)::bigint and x.owner = p_owner for update;
    if not found then
      msg := 'Цей список уже застарів';
      perform public.zv_tg_http_(v.token, 'editMessageReplyMarkup', jsonb_build_object('chat_id', v.chat, 'message_id', c -> 'message' -> 'message_id'));
    else
      d := split_part(d, ':', 2);
      if d = 'U' then
        if a.taken is not null then msg := 'Уже записано в програму: виправте там';
        else update public.zv_tg_act x set st = null, bank = null, at = null where x.id = a.id; msg := 'Скасовано'; end if;
      elsif a.st is not null then msg := 'Уже відмічено';
      elsif (d in ('P', 'R', 'N')) = (a.kind = 'p') or d = 'Z' then
        update public.zv_tg_act x set st = case d when 'D' then 'done' when 'Z' then 'snz' else 'paid' end, bank = case d when 'P' then 'П' when 'R' then 'Р' when 'N' then 'Н' end, at = now() where x.id = a.id;
        msg := case d when 'Z' then 'Нагадаю завтра' else 'Відмічено' end;
      end if;
      w := public.zv_tg_actview_(p_owner, a.batch);
      perform public.zv_tg_http_(v.token, 'editMessageText', jsonb_build_object('chat_id', v.chat, 'message_id', c -> 'message' -> 'message_id', 'text', w ->> 'text', 'reply_markup', w -> 'kb'));
    end if;
    perform public.zv_tg_http_(v.token, 'answerCallbackQuery', jsonb_build_object('callback_query_id', c ->> 'id', 'text', msg));
  end loop;
  if off is not null then update public.zv_tg z set upd_off = off where z.owner = p_owner; end if;
end $$;

-- вечір: запитати в Poster чеки за день
create or replace function public.zv_tg_eve_ask_(p_owner uuid, p_day date) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v public.zv_tg; cfg jsonb; a text; tok text; r jsonb := '{}'::jsonb;
begin
  select * into v from public.zv_tg z where z.owner = p_owner;
  select e -> 'j' into cfg from public.zv_tg_arr_(v.items) e where e ->> 'k' = 'r' and (e ->> 'd')::date = p_day limit 1;
  if cfg is null then return false; end if;
  for a in select distinct s ->> 0 from public.zv_tg_arr_(cfg) p, public.zv_tg_arr_(p -> 'sp') s loop
    tok := null;
    begin
      select t.token into tok from public.zv_po_tok t where t.owner = p_owner and t.acc = a and coalesce(t.token, '') <> '';
      if tok is null and a = '' then select z.token into tok from public.zv_po z where z.owner = p_owner and coalesce(z.token, '') <> ''; end if;
    exception when undefined_table then tok := null; end;
    if tok is null then r := r || jsonb_build_object(a, 0); continue; end if;
    r := r || jsonb_build_object(a, net.http_get(url => 'https://joinposter.com/api/dash.getTransactions',
      params => jsonb_build_object('dateFrom', to_char(p_day, 'YYYYMMDD'), 'dateTo', to_char(p_day, 'YYYYMMDD'), 'include_products', 'true', 'status', '2', 'per_page', '1000', 'page', '1', 'token', tok), timeout_milliseconds => 60000));
  end loop;
  update public.zv_tg z set eve = jsonb_build_object('d', p_day, 'r', r), eve_asked = now() where z.owner = p_owner;
  return true;
end $$;

-- вечірній текст; виручка точки — оплачене в чеках (каса + картка), для точки з планом без сигарет вони віднімаються
create or replace function public.zv_tg_eve_text_(p_owner uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_tg; cfg jsonb; dy date; p jsonb; sp jsonb; res jsonb; trs jsonb; rev numeric; cig numeric; n int; k int; bad text; tot numeric := 0; plan numeric; out text; o jsonb; ts bigint; note text; good int := 0;
  dn text[] := array['понеділок','вівторок','середу','четвер','п’ятницю','суботу','неділю'];
begin
  select * into v from public.zv_tg z where z.owner = p_owner; dy := (v.eve ->> 'd')::date;
  select e -> 'j' into cfg from public.zv_tg_arr_(v.items) e where e ->> 'k' = 'r' and (e ->> 'd')::date = dy limit 1;
  if cfg is null then return null; end if;
  out := 'Виручка за ' || dn[extract(isodow from dy)::int] || ', ' || to_char(dy, 'DD.MM.YYYY') || E'\n';
  for p in select * from public.zv_tg_arr_(cfg) loop
    rev := 0; n := 0; bad := ''; note := ''; plan := public.zv_tg_n_(p ->> 'plan');
    if (p ->> 'z9')::boolean then
      select d.body::jsonb, d.ts into o, ts from public.zv_data d where d.owner = p_owner and d.app = 'z9119' and d.key = 'Замовлення 9119/замовлення-9119.json';
      if o is null then bad := 'немає даних 9119'; else
        select coalesce(sum(q.s), 0), count(*) into rev, n from (select (select sum(round(public.zv_tg_n_(i ->> 'qty') * public.zv_tg_n_(i ->> 'price'), 2)) from public.zv_tg_arr_(x -> 'items') i where coalesce(i ->> 'name', '') <> '' or coalesce(i ->> 'art', '') <> '') s
          from public.zv_tg_arr_(o -> 'n9orders') x where x ->> 'payDate' = dy::text and coalesce(x ->> 'cancel', 'false') in ('false', '')) q;
        rev := rev - coalesce((select sum(round(public.zv_tg_n_(i ->> 'qty') * public.zv_tg_n_(i ->> 'price'), 2)) from public.zv_tg_arr_(o -> 'n9cret') x, public.zv_tg_arr_(x -> 'items') i where x ->> 'date' = dy::text), 0);
        o := (select d.body::jsonb from public.zv_data d where d.owner = p_owner and d.app = 'z9119' and d.key = 'Замовлення/замовлення.json');
        select n + count(*), rev + coalesce(sum(q.s), 0) into n, rev from (select (select sum(round(round(public.zv_tg_n_(i ->> 'qty') * public.zv_tg_n_(i ->> 'price'), 2) / 1.2, 2)) from public.zv_tg_arr_(x -> 'items') i where coalesce(i ->> 'name', '') <> '' or coalesce(i ->> 'art', '') <> '') s
          from public.zv_tg_arr_(o -> 'orders') x where x ->> 'payDate' = dy::text and coalesce(x ->> 'cancel', 'false') in ('false', '')) q;
        note := ', оплачених замовлень ' || n;
      end if;
    else
      for sp in select * from public.zv_tg_arr_(p -> 'sp') loop
        if coalesce((v.eve -> 'r' ->> (sp ->> 0))::bigint, 0) = 0 then bad := 'токена Poster немає на сервері'; continue; end if;
        res := null;
        begin select h.content::jsonb into res from net._http_response h where h.id = (v.eve -> 'r' ->> (sp ->> 0))::bigint and h.status_code between 200 and 299; exception when others then res := null; end;
        if res is null or res ? 'error' or not res ? 'response' then bad := 'Poster не відповів'; continue; end if;
        trs := case when jsonb_typeof(res -> 'response') = 'array' then res -> 'response' else res -> 'response' -> 'data' end;
        select count(*), coalesce(sum(case when public.zv_tg_n_(t ->> 'payed_cash') + public.zv_tg_n_(t ->> 'payed_card') <> 0 then public.zv_tg_n_(t ->> 'payed_cash') + public.zv_tg_n_(t ->> 'payed_card') else public.zv_tg_n_(t ->> 'payed_sum') end), 0) / 100
          into k, cig from public.zv_tg_arr_(trs) t where t ->> 'spot_id' = sp ->> 1;
        n := n + k; rev := rev + cig;
        if (p ->> 'cig')::boolean then
          select coalesce(sum(public.zv_tg_n_(coalesce(x ->> 'payed_sum', x ->> 'product_sum'))), 0) / 100 into cig from public.zv_tg_arr_(trs) t, public.zv_tg_arr_(t -> 'products') x
            where t ->> 'spot_id' = sp ->> 1 and x ->> 'product_id' in (select m ->> 'product_id' from public.zv_po_cache c, public.zv_tg_arr_(c.res::jsonb -> 'response') m
              where c.owner = p_owner and c.acc = sp ->> 0 and c.method = 'menu.getProducts' and c.res like '{%' and m ->> 'category_name' ~* 'сигар|тютюн|стік|iqos|heets|terea|вейп|кальян');
          rev := rev - cig; if not exists (select 1 from public.zv_po_cache c where c.owner = p_owner and c.acc = sp ->> 0 and c.method = 'menu.getProducts') then note := note || ', разом із сигаретами'; end if; if cig > 0 then note := note || ', без сигарет (ще ' || public.zv_tg_m_(cig) || ')'; end if;
        end if;
      end loop;
      note := ', чеків ' || n || note;
    end if;
    if bad <> '' then out := out || E'\n' || (p ->> 'n') || ': ' || bad; continue; end if;
    good := good + 1; tot := tot + rev;
    out := out || E'\n' || case when plan <= 0 then '' when rev >= plan then '✅ ' else '🔻 ' end || (p ->> 'n') || ': ' || public.zv_tg_m_(rev) || ' грн'
      || case when plan > 0 then ' з ' || public.zv_tg_m_(plan) || ' за планом (' || round(rev / plan * 100) || '%)' else ', плану немає' end || note
      || case when (p ->> 'z9')::boolean and (to_timestamp(ts / 1000.0) at time zone 'Europe/Kyiv')::date < dy then ', дані 9119 на ' || to_char(to_timestamp(ts / 1000.0) at time zone 'Europe/Kyiv', 'DD.MM HH24:MI') else '' end;
  end loop;
  if good > 1 then out := out || E'\n\nРазом: ' || public.zv_tg_m_(tot) || ' грн'; end if;
  return left(out, 4000);
end $$;

-- надіслати вечірній звіт, коли Poster відповів (або минуло 3 хвилини)
create or replace function public.zv_tg_eve_send_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_tg; s text;
begin
  select * into v from public.zv_tg z where z.owner = p_owner;
  if v.eve is null or v.req is not null or v.chat is null then return; end if;
  if v.eve_asked > now() - interval '3 minutes' and exists (select 1 from jsonb_each_text(v.eve -> 'r') e where e.value <> '0' and not exists (select 1 from net._http_response h where h.id = e.value::bigint)) then return; end if;
  s := public.zv_tg_eve_text_(p_owner);
  update public.zv_tg z set eve = null where z.owner = p_owner;
  if s is not null then perform public.zv_tg_call_(p_owner, 'eve', 'sendMessage', jsonb_build_object('chat_id', v.chat, 'text', s)); end if;
end $$;

-- забрати відповідь Telegram на поточний запит
create or replace function public.zv_tg_collect_(p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_tg; r record; j jsonb; u jsonb; msg text; good boolean;
begin
  select * into v from public.zv_tg z where z.owner = p_owner for update;
  if not found or v.req is null then return; end if;
  select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = v.req;
  if not found then
    if v.req_at > now() - interval '3 minutes' then return; end if;
    good := false; msg := 'Telegram не відповів вчасно';
  else
    begin j := r.content::jsonb; exception when others then j := null; end;
    good := coalesce(r.status_code = 200 and (j ->> 'ok')::boolean, false);
    if not good then
      msg := case when r.status_code in (401, 404) then 'Telegram не прийняв токен бота: скопіюйте його з @BotFather ще раз'
                  when r.status_code = 403 then 'Бота заблоковано в Telegram: відкрийте чат з ботом і натисніть «Розблокувати» або Start'
                  else 'Telegram: ' || left(coalesce(j ->> 'description', r.error_msg, 'HTTP ' || coalesce(r.status_code::text, '?')), 200) end;
    end if;
  end if;
  update public.zv_tg z set req = null, err = msg where z.owner = p_owner;
  if v.kind = 'me' and good then
    update public.zv_tg z set bot = j -> 'result' ->> 'username' where z.owner = p_owner;
  elsif v.kind = 'upd' and good then
    select e -> 'message' into u from jsonb_array_elements(j -> 'result') e
      where e -> 'message' ->> 'text' = '/start ' || v.code and e -> 'message' -> 'chat' ->> 'type' = 'private' limit 1;
    if u is null then
      update public.zv_tg z set err = 'Бот ще не отримав команду Start: натисніть «Відкрити бота», а в Telegram — Start' where z.owner = p_owner;
    else
      update public.zv_tg z set chat = (u -> 'chat' ->> 'id')::bigint, who = left(coalesce(u -> 'chat' ->> 'first_name', u -> 'chat' ->> 'username', ''), 60), code = null,
        sent_on = case when (now() at time zone 'Europe/Kyiv')::time >= z.send_at then (now() at time zone 'Europe/Kyiv')::date else z.sent_on end where z.owner = p_owner;
      perform public.zv_tg_call_(p_owner, 'test', 'sendMessage', jsonb_build_object('chat_id', (u -> 'chat' ->> 'id')::bigint, 'text', E'Підключено. Щоранку надсилатиму сюди справи зі «Звітності».\n\nОсь приклад:\n\n' || public.zv_tg_text_(p_owner, (now() at time zone 'Europe/Kyiv')::date)));
    end if;
  elsif v.kind in ('day', 'test', 'eve') and good then
    update public.zv_tg z set ok_at = now(), tries = 0 where z.owner = p_owner;
    if v.kind <> 'eve' then
      begin perform public.zv_tg_actsend_(p_owner, (now() at time zone 'Europe/Kyiv')::date); exception when others then update public.zv_tg z set err = left('Кнопки: ' || sqlerrm, 200) where z.owner = p_owner; end;
    end if;
  elsif v.kind = 'day' and v.tries < 3 then
    update public.zv_tg z set sent_on = null, tries = z.tries + 1 where z.owner = p_owner;  -- повторити за хвилину, не більше трьох разів
  end if;
end $$;

-- розклад: забрати відповіді, надіслати підсумок тим, кому настав час (не пізніше ніж за 3 години після вибраного)
create or replace function public.zv_tg_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare v public.zv_tg; t timestamp := now() at time zone 'Europe/Kyiv';
begin
  for v in select * from public.zv_tg z where z.req is not null loop
    begin perform public.zv_tg_collect_(v.owner); exception when others then update public.zv_tg z set err = left(sqlerrm, 200), req = null where z.owner = v.owner; end;
  end loop;
  for v in select * from public.zv_tg z where z.active and z.chat is not null and coalesce(z.token, '') <> '' and z.req is null and z.sent_on is distinct from t::date
      and t >= t::date + z.send_at and t < t::date + z.send_at + interval '3 hours' and (not z.wd or extract(isodow from t) < 6) for update skip locked loop
    begin
      update public.zv_tg z set tries = case when z.err is null then 0 else z.tries end, sent_on = t::date where z.owner = v.owner;
      perform public.zv_tg_call_(v.owner, 'day', 'sendMessage', jsonb_build_object('chat_id', v.chat, 'text', public.zv_tg_text_(v.owner, t::date)));
    exception when others then update public.zv_tg z set err = left(sqlerrm, 200) where z.owner = v.owner; end;
  end loop;
  -- вечірній звіт: спершу запит до Poster, за хвилину-дві — повідомлення (не пізніше ніж за 2 години після вибраного часу)
  for v in select * from public.zv_tg z where z.active and z.eve_on and z.chat is not null and coalesce(z.token, '') <> '' and z.eve is null and z.eve_sent is distinct from t::date
      and t >= t::date + z.eve_at and t < t::date + z.eve_at + interval '2 hours' for update skip locked loop
    begin
      update public.zv_tg z set eve_sent = t::date where z.owner = v.owner; perform public.zv_tg_eve_ask_(v.owner, t::date);
    exception when others then update public.zv_tg z set err = left(sqlerrm, 200) where z.owner = v.owner; end;
  end loop;
  for v in select * from public.zv_tg z where z.eve is not null loop
    begin perform public.zv_tg_eve_send_(v.owner); exception when others then update public.zv_tg z set err = left(sqlerrm, 200), eve = null where z.owner = v.owner; end;
  end loop;
  for v in select * from public.zv_tg z where z.chat is not null loop
    begin perform public.zv_tg_poll_(v.owner); exception when others then raise warning 'zv_tg_poll_: %', sqlerrm; end;
  end loop;
end $$;

-- для програми: стан (без токена)
create or replace function public.zv_tg_state() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); v public.zv_tg;
begin
  perform public.zv_tg_collect_(me);
  select * into v from public.zv_tg z where z.owner = me;
  return json_build_object('v', 3, 'eve_at', to_char(coalesce(v.eve_at, '21:30'::time), 'HH24:MI'), 'eve_on', coalesce(v.eve_on, true), 'key', coalesce(v.token, '') <> '', 'bot', v.bot, 'code', v.code, 'chat', v.chat is not null, 'who', v.who,
    'at', to_char(coalesce(v.send_at, '08:30'::time), 'HH24:MI'), 'wd', coalesce(v.wd, false), 'on', coalesce(v.active, true), 'pending', v.req is not null,
    'ok_at', to_char(v.ok_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'), 'err', v.err, 'cron', exists (select 1 from cron.job j where j.jobname = 'zv-tg'));
end $$;

-- зберегти токен бота (порожній — вимкнути й видалити)
create or replace function public.zv_tg_key(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); k text := nullif(trim(coalesce(p_token, '')), '');
begin
  delete from public.zv_tg_act a where a.owner = me and a.st is null;
  if k is null then delete from public.zv_tg z where z.owner = me; return json_build_object('ok', true); end if;
  if k !~ '^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$' then raise exception 'Це не схоже на токен бота. Він має вигляд 123456789:AAH…'; end if;
  insert into public.zv_tg(owner, token, code) values (me, k, replace(gen_random_uuid()::text, '-', ''))
    on conflict (owner) do update set token = excluded.token, code = excluded.code, bot = null, chat = null, who = null, req = null, err = null, tries = 0, upd_off = null, eve = null;
  perform public.zv_tg_call_(me, 'me', 'getMe', '{}'::jsonb);
  return json_build_object('ok', true);
end $$;

-- знайти чат, з якого натиснули Start
create or replace function public.zv_tg_link() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_();
begin
  update public.zv_tg z set err = null where z.owner = me and z.code is not null;
  if found then perform public.zv_tg_call_(me, 'upd', 'getUpdates', '{"timeout": 0, "allowed_updates": ["message"]}'::jsonb); end if;
  return json_build_object('ok', true);
end $$;

drop function if exists public.zv_tg_set(text, boolean, boolean);
create or replace function public.zv_tg_set(p_at text, p_wd boolean, p_on boolean, p_eve text default null, p_eon boolean default null) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); a time := p_at::time; ev time := nullif(p_eve, '')::time; t timestamp := now() at time zone 'Europe/Kyiv';
begin
  if a > '20:30' then raise exception 'Час підсумку — не пізніше 20:30'; end if;
  if ev < '12:00' or ev > '23:30' then raise exception 'Час вечірнього звіту — від 12:00 до 23:30'; end if;
  -- новий час уже минув сьогодні — перший підсумок завтра
  update public.zv_tg z set send_at = a, wd = coalesce(p_wd, false), active = coalesce(p_on, true), eve_at = coalesce(ev, z.eve_at), eve_on = coalesce(p_eon, z.eve_on),
    eve_sent = case when ev is distinct from z.eve_at and t::time >= ev then t::date else z.eve_sent end,
    sent_on = case when a <> z.send_at and t::time >= a then t::date else z.sent_on end where z.owner = me;
  return json_build_object('ok', true);
end $$;

-- список справ від програми: [{t назва, d дата, f показувати з дати, k: 'm' — «Гроші» на ранок дня d (j — числа для перерахунку);
-- 'a' — рядок з кнопками (key, kind p | e, b — банки); 'r' — точки й план на вечір дня d (j)}]
create or replace function public.zv_tg_put(p_items jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); a jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'bad items'; end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('t', left(e ->> 't', case when e ->> 'k' = 'm' then 1500 else 200 end), 'd', (e ->> 'd')::date, 'f', (e ->> 'f')::date, 'k', case when e ->> 'k' in ('m', 'a', 'r') then e ->> 'k' end,
      'j', case when e ->> 'k' in ('m', 'r') then e -> 'j' end, 'key', case when e ->> 'k' = 'a' then left(e ->> 'key', 2000) end, 'kind', case when e ->> 'k' = 'a' then case when e ->> 'kind' = 'p' then 'p' else 'e' end end,
      'b', case when e ->> 'k' = 'a' then left(translate(e ->> 'b', translate(e ->> 'b', 'ПРН', ''), ''), 3) end))), '[]'::jsonb) into a
    from (select x.e from jsonb_array_elements(p_items) with ordinality x(e, i) where coalesce(x.e ->> 't', '') <> '' and x.e ->> 'd' is not null order by x.i limit 250) q;
  update public.zv_tg z set items = a, items_at = now() where z.owner = me;
  return json_build_object('ok', found);
end $$;

-- надіслати підсумок зараз (кнопка «Надіслати пробний»)
create or replace function public.zv_tg_test() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); v public.zv_tg;
begin
  select * into v from public.zv_tg z where z.owner = me;
  if v.chat is null then raise exception 'Бота ще не підключено'; end if;
  if v.req is not null and v.req_at > now() - interval '20 seconds' then return json_build_object('ok', false, 'wait', true); end if;
  perform public.zv_tg_call_(me, 'test', 'sendMessage', jsonb_build_object('chat_id', v.chat, 'text', public.zv_tg_text_(me, (now() at time zone 'Europe/Kyiv')::date)));
  return json_build_object('ok', true);
end $$;

-- натиснуте кнопками → програмі. take видає кожен рядок одному пристрою (через хвилину після натискання, щоб устигнути «Скасувати»); ok — записано.
-- Не підтверджене за 10 хвилин видається знову
create or replace function public.zv_tg_take() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); r json;
begin
  with x as (update public.zv_tg_act a set taken = now() where a.owner = me and a.st is not null and not a.ok and a.at < now() - interval '1 minute'
               and (a.taken is null or a.taken < now() - interval '10 minutes') returning a.*)
  select coalesce(json_agg(json_build_object('id', x.id, 'key', x.key, 'kind', x.kind, 't', x.t, 'st', x.st, 'bank', x.bank,
    'at', to_char(x.at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'), 'ms', (extract(epoch from x.at) * 1000)::bigint) order by x.id), '[]'::json) into r from x;
  return json_build_object('rows', r);
end $$;
create or replace function public.zv_tg_ok(p_ids bigint[]) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_();
begin update public.zv_tg_act a set ok = true where a.owner = me and a.id = any(p_ids) and a.taken is not null; return json_build_object('ok', true); end $$;
-- «Пробний вечірній»: запит зараз, повідомлення прийде за 1–3 хвилини
create or replace function public.zv_tg_eve_test() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_();
begin
  if not exists (select 1 from public.zv_tg z where z.owner = me and z.chat is not null) then raise exception 'Бота ще не підключено'; end if;
  if exists (select 1 from public.zv_tg z where z.owner = me and z.eve is not null and z.eve_asked > now() - interval '3 minutes') then return json_build_object('ok', false, 'wait', true); end if;
  return json_build_object('ok', public.zv_tg_eve_ask_(me, (now() at time zone 'Europe/Kyiv')::date));
end $$;

revoke all on function public.zv_tg_m_(numeric), public.zv_tg_n_(text), public.zv_tg_arr_(jsonb), public.zv_tg_money_(uuid, jsonb, timestamptz), public.zv_tg_http_(text, text, jsonb), public.zv_tg_actview_(uuid, bigint),
  public.zv_tg_actsend_(uuid, date), public.zv_tg_poll_(uuid), public.zv_tg_eve_ask_(uuid, date), public.zv_tg_eve_text_(uuid), public.zv_tg_eve_send_(uuid) from public, anon, authenticated;
revoke all on function public.zv_tg_take(), public.zv_tg_ok(bigint[]), public.zv_tg_eve_test() from public, anon;
grant execute on function public.zv_tg_take(), public.zv_tg_ok(bigint[]), public.zv_tg_eve_test() to authenticated;
revoke all on function public.zv_tg_me_() from public, anon, authenticated;
revoke all on function public.zv_tg_call_(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_tg_text_(uuid, date) from public, anon, authenticated;
revoke all on function public.zv_tg_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_tg_tick() from public, anon, authenticated;
revoke all on function public.zv_tg_state() from public, anon;
revoke all on function public.zv_tg_key(text) from public, anon;
revoke all on function public.zv_tg_link() from public, anon;
revoke all on function public.zv_tg_set(text, boolean, boolean, text, boolean) from public, anon;
revoke all on function public.zv_tg_put(jsonb) from public, anon;
revoke all on function public.zv_tg_test() from public, anon;
grant execute on function public.zv_tg_state() to authenticated;
grant execute on function public.zv_tg_key(text) to authenticated;
grant execute on function public.zv_tg_link() to authenticated;
grant execute on function public.zv_tg_set(text, boolean, boolean, text, boolean) to authenticated;
grant execute on function public.zv_tg_put(jsonb) to authenticated;
grant execute on function public.zv_tg_test() to authenticated;

-- розклад: щохвилини (кнопки мають відповідати швидко)
select cron.schedule('zv-tg', '* * * * *', $$select public.zv_tg_tick()$$);
