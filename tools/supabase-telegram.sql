-- Ранковий підсумок помічника «Звітності» у Telegram.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Як працює: «Звітність» (лише у власника) передає серверу короткий список справ на найближчі 7 днів: назва і дата, без
-- постачальників і покупців, і готовий текст «Гроші» на кожен ранок: доступно на рахунках, до оплати, нестача за ФОП
-- (функція zv_tg_put). Розклад pg_cron кожні 5 хвилин перевіряє, чи настав вибраний час за Києвом,
-- складає повідомлення (гроші, прострочене, сьогодні, завтра + кількості термінових справ 9119) і надсилає його в Telegram через pg_net.
-- Програма при цьому може бути закрита.
-- Токен бота лежить у таблиці zv_tg без жодних прав для сайту: прочитати його через сайт не можна, записати може лише власник даних.
-- Бот пише лише в той чат, з якого прийшла команда /start з одноразовим кодом із програми.

create extension if not exists pg_net;
create extension if not exists pg_cron;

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

-- текст підсумку на день p_day
create or replace function public.zv_tg_text_(p_owner uuid, p_day date) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_tg; z9 jsonb; s text; hdr text; out text := ''; n int := 0; at timestamp;
  dn text[] := array['понеділок','вівторок','середу','четвер','п’ятницю','суботу','неділю'];
begin
  select * into v from public.zv_tg z where z.owner = p_owner;
  hdr := 'Доброго ранку! Справи на ' || dn[extract(isodow from p_day)::int] || ', ' || to_char(p_day, 'DD.MM.YYYY');
  select string_agg(e ->> 't', E'\n') into s from jsonb_array_elements(coalesce(v.items, '[]'::jsonb)) e where e ->> 'k' = 'm' and (e ->> 'd')::date = p_day;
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
  at := v.items_at at time zone 'Europe/Kyiv';
  if at is null then out := out || E'\n\nСписок справ ще не передано: відкрийте «Звітність».';
  elsif at < p_day - 7 then out := out || E'\n\nУвага: «Звітність» не відкривали з ' || to_char(at, 'DD.MM') || ', список може бути неповним.';
  else out := out || E'\n\nЗа даними «Звітності» на ' || to_char(at, 'DD.MM HH24:MI') || '.'; end if;
  return left(hdr || out, 4000);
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
  elsif v.kind in ('day', 'test') and good then
    update public.zv_tg z set ok_at = now(), tries = 0 where z.owner = p_owner;
  elsif v.kind = 'day' and v.tries < 3 then
    update public.zv_tg z set sent_on = null, tries = z.tries + 1 where z.owner = p_owner;  -- повторити за 5 хвилин, не більше трьох разів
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
end $$;

-- для програми: стан (без токена)
create or replace function public.zv_tg_state() returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); v public.zv_tg;
begin
  perform public.zv_tg_collect_(me);
  select * into v from public.zv_tg z where z.owner = me;
  return json_build_object('v', 2, 'key', coalesce(v.token, '') <> '', 'bot', v.bot, 'code', v.code, 'chat', v.chat is not null, 'who', v.who,
    'at', to_char(coalesce(v.send_at, '08:30'::time), 'HH24:MI'), 'wd', coalesce(v.wd, false), 'on', coalesce(v.active, true), 'pending', v.req is not null,
    'ok_at', to_char(v.ok_at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI'), 'err', v.err, 'cron', exists (select 1 from cron.job j where j.jobname = 'zv-tg'));
end $$;

-- зберегти токен бота (порожній — вимкнути й видалити)
create or replace function public.zv_tg_key(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); k text := nullif(trim(coalesce(p_token, '')), '');
begin
  if k is null then delete from public.zv_tg z where z.owner = me; return json_build_object('ok', true); end if;
  if k !~ '^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$' then raise exception 'Це не схоже на токен бота. Він має вигляд 123456789:AAH…'; end if;
  insert into public.zv_tg(owner, token, code) values (me, k, replace(gen_random_uuid()::text, '-', ''))
    on conflict (owner) do update set token = excluded.token, code = excluded.code, bot = null, chat = null, who = null, req = null, err = null, tries = 0;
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

create or replace function public.zv_tg_set(p_at text, p_wd boolean, p_on boolean) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); a time := p_at::time; t timestamp := now() at time zone 'Europe/Kyiv';
begin
  if a > '20:30' then raise exception 'Час підсумку — не пізніше 20:30'; end if;
  -- новий час уже минув сьогодні — перший підсумок завтра
  update public.zv_tg z set send_at = a, wd = coalesce(p_wd, false), active = coalesce(p_on, true),
    sent_on = case when a <> z.send_at and t::time >= a then t::date else z.sent_on end where z.owner = me;
  return json_build_object('ok', true);
end $$;

-- список справ від програми: [{t назва, d дата, f показувати з дати, k 'm' — текст «Гроші» на ранок дня d}]
create or replace function public.zv_tg_put(p_items jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.zv_tg_me_(); a jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'bad items'; end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('t', left(e ->> 't', case when e ->> 'k' = 'm' then 1500 else 200 end), 'd', (e ->> 'd')::date, 'f', (e ->> 'f')::date, 'k', case when e ->> 'k' = 'm' then 'm' end))), '[]'::jsonb) into a
    from (select x.e from jsonb_array_elements(p_items) with ordinality x(e, i) where coalesce(x.e ->> 't', '') <> '' and x.e ->> 'd' is not null order by x.i limit 100) q;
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

revoke all on function public.zv_tg_me_() from public, anon, authenticated;
revoke all on function public.zv_tg_call_(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_tg_text_(uuid, date) from public, anon, authenticated;
revoke all on function public.zv_tg_collect_(uuid) from public, anon, authenticated;
revoke all on function public.zv_tg_tick() from public, anon, authenticated;
revoke all on function public.zv_tg_state() from public, anon;
revoke all on function public.zv_tg_key(text) from public, anon;
revoke all on function public.zv_tg_link() from public, anon;
revoke all on function public.zv_tg_set(text, boolean, boolean) from public, anon;
revoke all on function public.zv_tg_put(jsonb) from public, anon;
revoke all on function public.zv_tg_test() from public, anon;
grant execute on function public.zv_tg_state() to authenticated;
grant execute on function public.zv_tg_key(text) to authenticated;
grant execute on function public.zv_tg_link() to authenticated;
grant execute on function public.zv_tg_set(text, boolean, boolean) to authenticated;
grant execute on function public.zv_tg_put(jsonb) to authenticated;
grant execute on function public.zv_tg_test() to authenticated;

-- розклад: кожні 5 хвилин
select cron.schedule('zv-tg', '*/5 * * * *', $$select public.zv_tg_tick()$$);
