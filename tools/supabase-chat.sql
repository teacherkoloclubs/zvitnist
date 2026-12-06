-- Чати покупців Prom.ua і Rozetka для «Постачання та замовлення» (9119): читати повідомлення й відповідати з програми.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
-- Потрібен уже виконаний SQL для Prom (tools/supabase-prom.sql) і/або Rozetka (tools/supabase-rozetka.sql): чати беруть ті самі
-- доступи (токен Prom з правом «Чат: Читання та запис»; менеджер Rozetka з правами «Перегляд переписки» і «Відповідь на повідомлення»).
--
-- Як працює: розклад pg_cron щохвилини питає Prom через pg_net:
--   1) GET /api/v1/chat/messages_history — нові повідомлення від останнього отриманого (по 100 за раз, від старих до нових);
--   2) GET /api/v1/chat/messages_history?status=new — які повідомлення ще непрочитані (щоб лічильник збігався з кабінетом Prom).
-- Відповіді складаються в окремий рядок zv_data (app 'z9119-chat', key 'Prom/чати'), програма його лише читає.
-- Відповідь покупцю програма надсилає через RPC zv_chat_send: сервер сам робить POST /chat/send_message з токеном.
-- Токен у браузер не потрапляє. Повідомлення зберігаються 90 днів.
-- Rozetka (кожні 2 хвилини): GET /messages/search (чати про замовлення й про товари, змінені від учора, з повідомленнями)
-- і те саме з read=0 (непрочитані); відповідь — POST /messages/create, «прочитано» — GET /messages/{id} (відкриття чату).
-- Рядок 'Rozetka/чати'. Токен Rozetka бере з zv_rozetka (його оновлює розклад замовлень Rozetka).

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists public.zv_chat (
  owner uuid not null references auth.users(id) on delete cascade,
  src text not null,
  last text,                                -- дата (UTC) найновішого отриманого повідомлення: звідси наступний запит
  req bigint[] not null default '{}',       -- запити pg_net, що чекають відповіді
  kind text[] not null default '{}',        -- до кожного запиту: 'inc' (нові повідомлення) або 'new' (непрочитані)
  sent_at timestamptz,
  ok_at timestamptz,
  err text,
  primary key (owner, src)
);
alter table public.zv_chat enable row level security;
revoke all on public.zv_chat from anon, authenticated;

-- надіслані з програми відповіді й позначки «прочитано»
create table if not exists public.zv_chat_out (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  src text not null,
  kind text not null default 'send',        -- 'send' | 'read'
  room text,
  body text,
  who text,
  req bigint,
  st text not null default 'sent',          -- 'sent' (чекаємо відповідь) | 'ok' | 'err'
  err text,
  mid text,
  at timestamptz not null default now()
);
create index if not exists zv_chat_out_owner on public.zv_chat_out(owner, src, at);
alter table public.zv_chat_out enable row level security;
revoke all on public.zv_chat_out from anon, authenticated;
revoke all on sequence public.zv_chat_out_id_seq from anon, authenticated;

create or replace function public.zv_chat_key_(p_src text) returns text
language sql immutable set search_path = '' as $$
  select case p_src when 'prom' then 'Prom/чати' when 'rozetka' then 'Rozetka/чати' else p_src || '/чати' end
$$;

-- токен джерела (лише для серверних функцій)
create or replace function public.zv_chat_token_(p_owner uuid, p_src text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare t text;
begin
  if p_src = 'prom' then select z.token into t from public.zv_prom z where z.owner = p_owner; end if;
  if p_src = 'rozetka' then
    begin execute 'select token from public.zv_rozetka where owner = $1 and not bad' into t using p_owner;
    exception when undefined_table then t := null; end;
  end if;
  return nullif(t, '');
end $$;

drop function if exists public.zv_chat_hdr_(text);
create or replace function public.zv_chat_hdr_(p_tok text, p_src text default 'prom') returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('Authorization', 'Bearer ' || p_tok, 'Accept', 'application/json', 'Content-Type', 'application/json',
                            case when p_src = 'rozetka' then 'Content-Language' else 'X-LANGUAGE' end, 'uk')
$$;

-- Rozetka: чати з повідомленнями → msgs/rooms (системні повідомлення sender 0/1 пропускаємо)
create or replace function public.zv_chat_rz_apply_(p_chats jsonb, p_msgs jsonb, p_rooms jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare c jsonb; m jsonb; ident text; rm jsonb; snd int; n int := 0; fio text;
begin
  for c in select * from jsonb_array_elements(case when jsonb_typeof(p_chats) = 'array' then p_chats else '[]'::jsonb end) loop
    ident := c ->> 'id'; if coalesce(ident, '') = '' then continue; end if;
    fio := nullif(trim(coalesce(c ->> 'user_fio', c -> 'user' ->> 'contact_fio', '')), '');
    rm := coalesce(p_rooms -> ident, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'rid', ident, 'n', fio, 'uid', nullif(c ->> 'user_id', ''), 'ord', nullif(c ->> 'order_id', ''), 'item', nullif(c ->> 'item_id', ''),
      'subj', nullif(c ->> 'subject', ''), 'ty', nullif(c ->> 'type', '')));
    p_rooms := p_rooms || jsonb_build_object(ident, rm);
    for m in select * from jsonb_array_elements(case when jsonb_typeof(c -> 'messages') = 'array' then c -> 'messages' else '[]'::jsonb end) loop
      if coalesce(m ->> 'id', '') = '' then continue; end if;
      snd := coalesce((m ->> 'sender')::int, 3);
      if snd in (0, 1) then continue; end if;
      p_msgs := p_msgs || jsonb_build_object(m ->> 'id', jsonb_strip_nulls(jsonb_build_object(
        'r', ident, 'b', nullif(m ->> 'body', ''),
        'd', replace(left(m ->> 'created', 16), ' ', 'T'), 'u', replace(left(m ->> 'created', 19), ' ', 'T'),
        's', case when snd = 3 and coalesce(m ->> 'read', '') = '' then 'n' end,
        'me', case when snd = 2 then 1 end,
        'nm', case when snd = 2 then nullif(m -> 'seller' ->> 'fio', '') else fio end,
        'a', case when jsonb_typeof(m -> 'files') = 'array' and jsonb_array_length(m -> 'files') > 0 then
               (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('n', f ->> 'name', 't', case when f ->> 'typeName' ilike 'im%' then 'IMAGE' else 'FILE' end)))
                  from jsonb_array_elements(m -> 'files') f) end)));
      n := n + 1;
    end loop;
  end loop;
  return jsonb_build_object('msgs', p_msgs, 'rooms', p_rooms, 'n', n);
end $$;

create or replace function public.zv_chat_rz_url_(p_type text, p_from text, p_page int, p_unread boolean) returns text
language sql immutable set search_path = '' as $$
  select 'https://api-seller.rozetka.com.ua/messages/search?msgType=' || p_type || '&expand=messages,user_fio&sort=-updated&page=' || p_page
         || case when p_unread then '&read=0' else '&updated_from=' || p_from end
$$;

-- дата Prom (UTC без поясу) → місцевий час Києва 'YYYY-MM-DDTHH:MI'
create or replace function public.zv_chat_dt_(p text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(p, '') = '' then return null; end if;
  return to_char((left(p, 19)::timestamp at time zone 'UTC') at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI');
exception when others then return left(p, 16);
end $$;

-- забрати відповіді й записати рядок 'Prom/чати'
create or replace function public.zv_chat_collect_(p_owner uuid, p_src text) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v public.zv_chat; r record; o record; j jsonb; m jsonb; x jsonb; rm jsonb; B jsonb; msgs jsonb; rooms jsonb;
  keep bigint[] := '{}'; keepk text[] := '{}'; errs text; n int := 0; got boolean := false; changed boolean := false;
  newids jsonb := null; vlast text; k text := public.zv_chat_key_(p_src); body text; h text; ident text;
  kp text[]; pc int; unr jsonb; rid bigint; tok text := public.zv_chat_token_(p_owner, p_src);
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  select * into v from public.zv_chat z where z.owner = p_owner and z.src = p_src for update;
  if not found then return 0; end if;
  vlast := v.last;
  begin
    select z.body::jsonb into B from public.zv_data z where z.owner = p_owner and z.app = 'z9119-chat' and z.key = k;
  exception when others then B := null; end;
  msgs := coalesce(B -> 'msgs', '{}'::jsonb); rooms := coalesce(B -> 'rooms', '{}'::jsonb);
  if jsonb_typeof(msgs) <> 'object' then msgs := '{}'::jsonb; end if;
  if jsonb_typeof(rooms) <> 'object' then rooms := '{}'::jsonb; end if;

  -- відповіді на запити повідомлень
  for i in 1 .. coalesce(cardinality(v.req), 0) loop
    select h2.status_code, h2.content, h2.timed_out, h2.error_msg into r from net._http_response h2 where h2.id = v.req[i];
    if not found then
      if v.sent_at > now() - interval '5 minutes' then keep := keep || v.req[i]; keepk := keepk || v.kind[i]; end if;
      continue;
    end if;
    got := true;
    begin j := r.content::jsonb; exception when others then j := null; end;
    if p_src = 'rozetka' then
      if r.status_code = 401 or coalesce(j -> 'errors' ->> 'code', '') = '1020' or coalesce(j -> 'errors' ->> 'message', '') ~* 'access_token' then
        errs := 'Rozetka: токен прострочений, він оновиться разом із замовленнями Rozetka'; continue; end if;
      if j is null or r.status_code is distinct from 200 or (j ->> 'success') is distinct from 'true' then
        errs := case when coalesce(j -> 'errors' ->> 'code', '') = '1010'
                     then 'Rozetka: у менеджера немає прав на переписку («Перегляд переписки», «Відповідь на повідомлення»)'
                     else 'Rozetka: ' || coalesce(j -> 'errors' ->> 'description', j -> 'errors' ->> 'message', r.error_msg,
                          case when r.timed_out then 'не відповіла вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end) end;
        continue; end if;
      x := public.zv_chat_rz_apply_(j -> 'content' -> 'chats', msgs, rooms);
      if (x ->> 'n')::int > 0 or (x -> 'rooms') is distinct from rooms then changed := true; end if;
      msgs := x -> 'msgs'; rooms := x -> 'rooms'; n := n + (x ->> 'n')::int;
      kp := string_to_array(v.kind[i], ':');   -- rz : inc|unr : orders|items : сторінка : дата від
      pc := coalesce((j -> 'content' -> '_meta' ->> 'pageCount')::int, 1);
      if kp[2] = 'unr' and pc <= 1 then
        -- повний перелік непрочитаних чатів цього типу: решта чатів цього типу прочитана
        select coalesce(jsonb_object_agg(c ->> 'id', true), '{}'::jsonb) into unr from jsonb_array_elements(j -> 'content' -> 'chats') c;
        select coalesce(jsonb_object_agg(e.key, case when e.value ? 's' and not (unr ? (e.value ->> 'r'))
                                                       and ((rooms -> (e.value ->> 'r') ->> 'ty') = '0') = (kp[3] = 'orders') then e.value - 's' else e.value end), '{}'::jsonb)
          into x from jsonb_each(msgs) e;
        if x is distinct from msgs then msgs := x; changed := true; end if;
      end if;
      if kp[2] = 'inc' then
        vlast := to_char((now() at time zone 'Europe/Kyiv')::date - 1, 'YYYY-MM-DD');
        if pc > kp[4]::int and kp[4]::int < 5 and tok is not null then
          rid := net.http_get(url => public.zv_chat_rz_url_(kp[3], kp[5], kp[4]::int + 1, false), headers => public.zv_chat_hdr_(tok, 'rozetka'), timeout_milliseconds => 20000);
          keep := keep || rid; keepk := keepk || ('rz:inc:' || kp[3] || ':' || (kp[4]::int + 1) || ':' || kp[5]);
        end if;
      end if;
      continue;
    end if;
    if r.status_code in (401, 403) then errs := 'Prom: токен недійсний або не має права «Чат»'; continue; end if;
    if j is null or r.status_code is distinct from 200 or j ->> 'status' = 'error' then
      errs := coalesce(j ->> 'message', j ->> 'error', r.error_msg,
                       case when r.timed_out then 'Prom не відповів вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end);
      continue;
    end if;
    -- порожній результат Prom віддає без масиву (data: {} / [] / null): це не помилка, а «повідомлень немає»
    -- (невідому структуру з даними пропускаємо, щоб не позначити все прочитаним помилково)
    j := case when jsonb_typeof(j -> 'data' -> 'messages') = 'array' then j -> 'data' -> 'messages'
              when jsonb_typeof(j -> 'messages') = 'array' then j -> 'messages'
              when jsonb_typeof(j -> 'data') = 'array' then j -> 'data'
              when coalesce(j -> 'data', 'null'::jsonb) in ('null'::jsonb, '{}'::jsonb) or j -> 'data' -> 'messages' = 'null'::jsonb then '[]'::jsonb
              else null end;
    if j is null then continue; end if;
    j := jsonb_build_object('data', jsonb_build_object('messages', j));
    if v.kind[i] = 'new' then
      -- перелік непрочитаних: якщо він повний (менше 100), усе інше вважаємо прочитаним
      if jsonb_array_length(j -> 'data' -> 'messages') < 100 then
        select coalesce(jsonb_object_agg(e ->> 'id', true), '{}'::jsonb) into newids from jsonb_array_elements(j -> 'data' -> 'messages') e;
      end if;
      continue;
    end if;
    for m in select * from jsonb_array_elements(j -> 'data' -> 'messages') loop
      if coalesce(m ->> 'id', '') = '' then continue; end if;
      ident := coalesce(nullif(m ->> 'room_ident', ''), '?');
      x := jsonb_strip_nulls(jsonb_build_object(
        'r', ident,
        'b', nullif(m ->> 'body', ''),
        'd', public.zv_chat_dt_(m ->> 'date_sent'),
        'u', left(m ->> 'date_sent', 19),
        't', case when coalesce(m ->> 'type', 'message') = 'message' then null else m ->> 'type' end,
        's', case when m ->> 'status' = 'new' then 'n' end,
        'me', case when (m ->> 'is_sender')::boolean then 1 end,
        'nm', nullif(m ->> 'user_name', ''),
        'cx', nullif(m ->> 'context_item_id', ''), 'ct', nullif(m ->> 'context_item_type', ''), 'ci', nullif(m ->> 'context_item_image_url', ''),
        'a', case when jsonb_typeof(m -> 'attachments') = 'array' and jsonb_array_length(m -> 'attachments') > 0 then
               (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('n', a ->> 'attachment_name', 'u', a ->> 'attachment_url', 't', a ->> 'attachment_type')))
                  from jsonb_array_elements(m -> 'attachments') a) end));
      msgs := msgs || jsonb_build_object(m ->> 'id', x);
      rm := coalesce(rooms -> ident, '{}'::jsonb);
      rm := rm || jsonb_strip_nulls(jsonb_build_object(
        'rid', coalesce(nullif(m ->> 'room_id', ''), rm ->> 'rid'),
        'n', case when not coalesce((m ->> 'is_sender')::boolean, false) then coalesce(nullif(m ->> 'user_name', ''), rm ->> 'n') else rm ->> 'n' end,
        'ph', case when not coalesce((m ->> 'is_sender')::boolean, false) then coalesce(nullif(m ->> 'user_phone', ''), rm ->> 'ph') else rm ->> 'ph' end,
        'cl', coalesce(nullif(m ->> 'buyer_client_id', ''), rm ->> 'cl'),
        'uid', coalesce(rm ->> 'uid', case when not coalesce((m ->> 'is_sender')::boolean, false) then nullif(m ->> 'user_ident', '') end)));
      rooms := rooms || jsonb_build_object(ident, rm);
      if vlast is null or left(m ->> 'date_sent', 19) > vlast then vlast := left(m ->> 'date_sent', 19); end if;
      n := n + 1; changed := true;
    end loop;
  end loop;

  -- звірка «прочитано» з Prom
  if newids is not null then
    select coalesce(jsonb_object_agg(e.key, case when e.value ? 's' and not (newids ? e.key) then e.value - 's'
                                                when not (e.value ? 's') and (newids ? e.key) then e.value || '{"s":"n"}'::jsonb
                                                else e.value end), '{}'::jsonb)
      into x from jsonb_each(msgs) e;
    if x is distinct from msgs then msgs := x; changed := true; end if;
  end if;

  -- результати надісланих відповідей
  for o in select * from public.zv_chat_out q where q.owner = p_owner and q.src = p_src and q.st = 'sent' and q.req is not null loop
    select h2.status_code, h2.content, h2.timed_out, h2.error_msg into r from net._http_response h2 where h2.id = o.req;
    if not found then
      if o.at < now() - interval '5 minutes' then update public.zv_chat_out q set st = 'err', err = 'немає відповіді' where q.id = o.id; end if;
      continue;
    end if;
    begin j := r.content::jsonb; exception when others then j := null; end;
    if r.status_code = 200 and coalesce(j ->> 'status', 'ok') = 'ok' and coalesce(j ->> 'success', 'true') = 'true' then
      update public.zv_chat_out q set st = 'ok', mid = coalesce(j -> 'data' ->> 'message_id', j ->> 'message_id', j -> 'content' ->> 'id') where q.id = o.id;
    else
      update public.zv_chat_out q set st = 'err', err = left(coalesce(j -> 'errors' ->> 'description', j -> 'errors' ->> 'message', j ->> 'message', j ->> 'error', r.error_msg,
          case when r.timed_out then 'немає відповіді вчасно' else 'HTTP ' || coalesce(r.status_code::text, '?') end), 300) where q.id = o.id;
    end if;
  end loop;
  delete from public.zv_chat_out q where q.owner = p_owner and q.src = p_src and (q.at < now() - interval '3 days' or (q.kind = 'read' and q.st <> 'sent'));

  if changed or (got and (B is null or (B ->> 'err') is distinct from errs)) then
    -- лише 90 днів і не більше 5000 повідомлень
    select coalesce(jsonb_object_agg(t.key, t.value), '{}'::jsonb) into msgs from (
      select e.key, e.value from jsonb_each(msgs) e
       where coalesce(e.value ->> 'd', '9999') >= to_char(now() - interval '90 days', 'YYYY-MM-DD')
       order by e.value ->> 'u' desc nulls last limit 5000) t;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into rooms from jsonb_each(rooms) e
     where e.key in (select distinct q.value ->> 'r' from jsonb_each(msgs) q);
    h := md5(msgs::text || rooms::text || coalesce(errs, ''));
    body := jsonb_build_object('type', 'z9119-chat', 'src', p_src, 'ts', nowms, 'at', to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI:SS'),
                               'err', errs, 'rooms', rooms, 'msgs', msgs)::text;
    insert into public.zv_data(owner, app, key, body, hash, ts, dev)
      values (p_owner, 'z9119-chat', k, body, h, nowms, 'Chat')
      on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev
      where public.zv_data.hash is distinct from excluded.hash;
  end if;
  update public.zv_chat z set req = keep, kind = keepk, last = coalesce(vlast, z.last),
    ok_at = case when got and errs is null then now() else z.ok_at end,
    err = case when got then errs else z.err end
  where z.owner = p_owner and z.src = p_src;
  return n;
end $$;

-- надіслати запити повідомлень (відповіді забирає zv_chat_collect_)
create or replace function public.zv_chat_send_(p_owner uuid, p_src text) returns int
language plpgsql security definer set search_path = '' as $$
declare v public.zv_chat; tok text := public.zv_chat_token_(p_owner, p_src); f text; id1 bigint; id2 bigint; t text; ids bigint[] := '{}'; ks text[] := '{}';
begin
  if tok is null or p_src not in ('prom', 'rozetka') then return 0; end if;
  insert into public.zv_chat(owner, src) values (p_owner, p_src) on conflict do nothing;
  select * into v from public.zv_chat z where z.owner = p_owner and z.src = p_src for update;
  if p_src = 'rozetka' then
    f := coalesce(v.last, to_char((now() at time zone 'Europe/Kyiv')::date - 14, 'YYYY-MM-DD'));
    foreach t in array array['orders', 'items'] loop
      id1 := net.http_get(url => public.zv_chat_rz_url_(t, f, 1, false), headers => public.zv_chat_hdr_(tok, 'rozetka'), timeout_milliseconds => 20000);
      id2 := net.http_get(url => public.zv_chat_rz_url_(t, f, 1, true), headers => public.zv_chat_hdr_(tok, 'rozetka'), timeout_milliseconds => 20000);
      ids := ids || id1 || id2; ks := ks || ('rz:inc:' || t || ':1:' || f) || ('rz:unr:' || t || ':1:' || f);
    end loop;
  else
    f := coalesce(v.last, to_char(now() at time zone 'UTC' - interval '14 days', 'YYYY-MM-DD"T"HH24:MI:SS'));
    id1 := net.http_get(url => 'https://my.prom.ua/api/v1/chat/messages_history?limit=100&sort=asc&date_from=' || f,
                        headers => public.zv_chat_hdr_(tok), timeout_milliseconds => 20000);
    id2 := net.http_get(url => 'https://my.prom.ua/api/v1/chat/messages_history?limit=100&status=new&date_from='
                               || to_char(now() at time zone 'UTC' - interval '89 days', 'YYYY-MM-DD"T"HH24:MI:SS'),
                        headers => public.zv_chat_hdr_(tok), timeout_milliseconds => 20000);
    ids := array[id1, id2]; ks := array['inc', 'new'];
  end if;
  update public.zv_chat z set req = z.req || ids, kind = z.kind || ks, sent_at = now() where z.owner = p_owner and z.src = p_src;
  return cardinality(ids);
end $$;

-- для розкладу: щохвилини забрати відповіді попереднього запиту і надіслати новий
create or replace function public.zv_chat_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  for o in select z.owner from public.zv_prom z where coalesce(z.token, '') <> '' loop
    begin perform public.zv_chat_collect_(o, 'prom'); perform public.zv_chat_send_(o, 'prom');
    exception when others then
      insert into public.zv_chat(owner, src, err) values (o, 'prom', sqlerrm) on conflict (owner, src) do update set err = excluded.err;
    end;
  end loop;
  -- Rozetka: кожні 2 хвилини (у кожній відповіді всі повідомлення змінених чатів)
  if to_regclass('public.zv_rozetka') is not null and extract(minute from now())::int % 2 = 0 then
    for o in execute 'select owner from public.zv_rozetka where coalesce(token, '''') <> '''' and not bad' loop
      begin perform public.zv_chat_collect_(o, 'rozetka'); perform public.zv_chat_send_(o, 'rozetka');
      exception when others then
        insert into public.zv_chat(owner, src, err) values (o, 'rozetka', sqlerrm) on conflict (owner, src) do update set err = excluded.err;
      end;
    end loop;
  end if;
end $$;

-- для програми: стан (без токена) і надіслані за 3 дні відповіді
create or replace function public.zv_chat_state(p_owner uuid, p_src text) returns json
language plpgsql stable security definer set search_path = '' as $$
declare v public.zv_chat;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  select * into v from public.zv_chat z where z.owner = p_owner and z.src = p_src;
  return json_build_object('key', public.zv_chat_token_(p_owner, p_src) is not null, 'sent_at', v.sent_at, 'ok_at', v.ok_at, 'err', v.err,
    'pending', coalesce(cardinality(v.req), 0), 'cron', exists (select 1 from cron.job j where j.jobname = 'zv-chat-tick'),
    'out', (select coalesce(json_agg(json_build_object('id', q.id, 'room', q.room, 'body', q.body, 'who', q.who, 'st', q.st, 'err', q.err, 'mid', q.mid,
                                                       'at', to_char(q.at at time zone 'Europe/Kyiv', 'YYYY-MM-DD"T"HH24:MI')) order by q.id), '[]'::json)
              from public.zv_chat_out q where q.owner = p_owner and q.src = p_src and q.kind = 'send'));
end $$;

-- для програми: забрати готове й одразу спитати Prom ще раз (не частіше ніж раз на 15 с)
create or replace function public.zv_chat_refresh(p_owner uuid, p_src text) returns json
language plpgsql security definer set search_path = '' as $$
declare v public.zv_chat; got int; n int := 0;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if public.zv_chat_token_(p_owner, p_src) is null then return json_build_object('key', false); end if;
  got := public.zv_chat_collect_(p_owner, p_src);
  select * into v from public.zv_chat z where z.owner = p_owner and z.src = p_src;
  if v.sent_at is null or v.sent_at < now() - interval '15 seconds' then n := public.zv_chat_send_(p_owner, p_src); end if;
  return json_build_object('key', true, 'got', got, 'sent', n);
end $$;

-- для програми: лише забрати відповіді, що вже надійшли
create or replace function public.zv_chat_pull(p_owner uuid, p_src text) returns json
language plpgsql security definer set search_path = '' as $$
declare got int;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  got := public.zv_chat_collect_(p_owner, p_src);
  return json_build_object('got', got,
    'pending', (select coalesce(cardinality(z.req), 0) from public.zv_chat z where z.owner = p_owner and z.src = p_src)
             + (select count(*) from public.zv_chat_out q where q.owner = p_owner and q.src = p_src and q.st = 'sent'),
    'err', (select z.err from public.zv_chat z where z.owner = p_owner and z.src = p_src));
end $$;

-- для програми: надіслати відповідь покупцю (власник або користувач з доступом до 9119)
create or replace function public.zv_chat_reply(p_owner uuid, p_src text, p_room text, p_body text) returns json
language plpgsql security definer set search_path = '' as $$
declare tok text; b text := trim(coalesce(p_body, '')); qid bigint; rid bigint; who text; who2 text;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  if b = '' then raise exception 'Порожнє повідомлення'; end if;
  if length(b) > 2000 then raise exception 'Повідомлення довше за 2000 символів'; end if;
  if coalesce(p_room, '') = '' then raise exception 'Не вказано чат'; end if;
  tok := public.zv_chat_token_(p_owner, p_src);
  if tok is null then raise exception 'Немає доступу до %', case p_src when 'prom' then 'Prom' when 'rozetka' then 'Rozetka' else p_src end; end if;
  select u.email into who from auth.users u where u.id = auth.uid();
  if (select count(*) from public.zv_chat_out q where q.owner = p_owner and q.at > now() - interval '1 minute') >= 20 then
    raise exception 'Забагато повідомлень за хвилину, зачекайте трохи'; end if;
  insert into public.zv_chat_out(owner, src, kind, room, body, who) values (p_owner, p_src, 'send', p_room, b, who) returning id into qid;
  if p_src = 'prom' then
    rid := net.http_post(url => 'https://my.prom.ua/api/v1/chat/send_message',
                         body => jsonb_build_object('room_ident', p_room, 'body', b),
                         headers => public.zv_chat_hdr_(tok), timeout_milliseconds => 20000);
  elsif p_src = 'rozetka' then
    select z.body::jsonb -> 'rooms' -> p_room ->> 'uid' into who2 from public.zv_data z where z.owner = p_owner and z.app = 'z9119-chat' and z.key = public.zv_chat_key_(p_src);
    rid := net.http_post(url => 'https://api-seller.rozetka.com.ua/messages/create',
                         body => jsonb_strip_nulls(jsonb_build_object('body', b, 'chat_id', p_room::bigint, 'receiver_id', who2::bigint, 'sendEmailUser', 0)),
                         headers => public.zv_chat_hdr_(tok, 'rozetka'), timeout_milliseconds => 20000);
  else raise exception 'Невідоме джерело %', p_src; end if;
  update public.zv_chat_out q set req = rid where q.id = qid;
  return json_build_object('ok', true, 'id', qid);
end $$;

-- для програми: позначити чат прочитаним (у Prom і в рядку чатів)
create or replace function public.zv_chat_read(p_owner uuid, p_src text, p_room text) returns json
language plpgsql security definer set search_path = '' as $$
declare tok text; k text := public.zv_chat_key_(p_src); B jsonb; msgs jsonb; x jsonb; mid text; rid text; req bigint; h text; n int := 0;
  nowms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if not public.zv_can(p_owner::text, 'z9119') then raise exception 'no access'; end if;
  tok := public.zv_chat_token_(p_owner, p_src);
  if tok is null then return json_build_object('ok', false); end if;
  perform 1 from public.zv_chat z where z.owner = p_owner and z.src = p_src for update;
  select z.body::jsonb into B from public.zv_data z where z.owner = p_owner and z.app = 'z9119-chat' and z.key = k for update;
  if B is null then return json_build_object('ok', false); end if;
  msgs := coalesce(B -> 'msgs', '{}'::jsonb);
  rid := B -> 'rooms' -> p_room ->> 'rid';
  if p_src = 'rozetka' and exists (select 1 from jsonb_each(msgs) e where e.value ->> 'r' = p_room and e.value ? 's' and not (e.value ? 'me')) then
    -- Rozetka: відкриття чату (GET /messages/{id}) позначає прочитаними всі повідомлення покупця
    req := net.http_get(url => 'https://api-seller.rozetka.com.ua/messages/' || p_room::bigint, headers => public.zv_chat_hdr_(tok, 'rozetka'), timeout_milliseconds => 20000);
    insert into public.zv_chat_out(owner, src, kind, room, req) values (p_owner, p_src, 'read', p_room, req);
    n := 1;
  end if;
  -- Prom: кожне непрочитане повідомлення покупця в цьому чаті (не більше 20 найновіших)
  for mid in select e.key from jsonb_each(msgs) e
              where p_src = 'prom' and e.value ->> 'r' = p_room and e.value ? 's' and not (e.value ? 'me') order by (e.key)::bigint desc limit 20 loop
    n := n + 1;
    if p_src = 'prom' then
      req := net.http_post(url => 'https://my.prom.ua/api/v1/chat/mark_message_read',
                           body => jsonb_strip_nulls(jsonb_build_object('message_id', mid::bigint, 'room_id', rid)),
                           headers => public.zv_chat_hdr_(tok), timeout_milliseconds => 20000);
      insert into public.zv_chat_out(owner, src, kind, room, req) values (p_owner, p_src, 'read', p_room, req);
    end if;
  end loop;
  if n = 0 then return json_build_object('ok', true, 'n', 0); end if;
  select coalesce(jsonb_object_agg(e.key, case when e.value ->> 'r' = p_room and not (e.value ? 'me') then e.value - 's' else e.value end), '{}'::jsonb)
    into x from jsonb_each(msgs) e;
  B := jsonb_set(B, '{msgs}', x); B := jsonb_set(B, '{ts}', to_jsonb(nowms));
  h := md5((B -> 'msgs')::text || coalesce(B -> 'rooms', '{}'::jsonb)::text || coalesce(B ->> 'err', ''));
  update public.zv_data z set body = B::text, hash = h, ts = nowms where z.owner = p_owner and z.app = 'z9119-chat' and z.key = k;
  return json_build_object('ok', true, 'n', n);
end $$;

revoke all on function public.zv_chat_key_(text) from public, anon, authenticated;
revoke all on function public.zv_chat_token_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_chat_hdr_(text, text) from public, anon, authenticated;
revoke all on function public.zv_chat_rz_apply_(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.zv_chat_rz_url_(text, text, int, boolean) from public, anon, authenticated;
revoke all on function public.zv_chat_collect_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_chat_send_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_chat_tick() from public, anon, authenticated;
revoke all on function public.zv_chat_state(uuid, text) from public, anon;
revoke all on function public.zv_chat_refresh(uuid, text) from public, anon;
revoke all on function public.zv_chat_pull(uuid, text) from public, anon;
revoke all on function public.zv_chat_reply(uuid, text, text, text) from public, anon;
revoke all on function public.zv_chat_read(uuid, text, text) from public, anon;
grant execute on function public.zv_chat_state(uuid, text) to authenticated;
grant execute on function public.zv_chat_refresh(uuid, text) to authenticated;
grant execute on function public.zv_chat_pull(uuid, text) to authenticated;
grant execute on function public.zv_chat_reply(uuid, text, text, text) to authenticated;
grant execute on function public.zv_chat_read(uuid, text, text) to authenticated;

-- розклад: щохвилини (Rozetka — у парні хвилини)
select cron.schedule('zv-chat-tick', '* * * * *', $$select public.zv_chat_tick()$$);
