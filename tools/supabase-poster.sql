-- Poster для «Звітності»: запити до API Poster через сервер (build 297).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Навіщо: браузер не пускає сторінку напряму до joinposter.com (обмеження безпеки браузера, CORS),
-- тому «Чеки Poster» в «Аналітиці продажів», «Продажі Poster», «Чеки з Poster» КВВ і «Списання з Poster»
-- просять сервер виконати запит (функція zv_po_ask): сервер додає токен і надсилає запит через pg_net,
-- програма за секунду-дві забирає відповідь (zv_po_res).
-- Токен Poster лежить у таблиці zv_po без жодних прав для сайту; записати його може лише власник даних
-- (програма передає токен, який власник вставив у вікні Poster). Дозволено лише читання: точки, працівники,
-- товари меню, чеки, зміни каси, склади й списання.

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
  return json_build_object('key', exists (select 1 from public.zv_po z where z.owner = p_owner and coalesce(z.token, '') <> ''));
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

-- для програми: попросити сервер виконати один запит до Poster. Повертає {id} (відповідь забирати zv_po_res), {nokey} або {err}.
-- p_token (необов’язково): токен з вікна програми; якщо запит робить власник — сервер його запам’ятовує.
create or replace function public.zv_po_ask(p_owner uuid, p_method text, p_params jsonb default '{}'::jsonb, p_token text default null) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); tok text; n int; i bigint; rid bigint; prm jsonb; k text := nullif(trim(coalesce(p_token, '')), '');
begin
  if not public.zv_can(p_owner::text, 'zv') then raise exception 'no access'; end if;
  if p_method not in ('access.getSpots', 'access.getEmployees', 'menu.getProducts', 'dash.getTransactions',
                      'finance.getCashShifts', 'storage.getStorages', 'storage.getWastes') then
    raise exception 'method not allowed';
  end if;
  if k is not null and me = p_owner and k ~ '^[0-9]+:[0-9A-Za-z]+$' then
    insert into public.zv_po(owner, token, updated_at) values (me, k, now())
      on conflict (owner) do update set token = excluded.token, updated_at = now()
      where public.zv_po.token is distinct from excluded.token;
  end if;
  select z.token into tok from public.zv_po z where z.owner = p_owner;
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
    select z.token into tok from public.zv_po z where z.owner = c.owner;
    body := r.content; if coalesce(tok, '') <> '' then body := replace(body, tok, ''); end if;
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
revoke all on function public.zv_po_ask(uuid, text, jsonb, text) from public, anon;
revoke all on function public.zv_po_collect_(bigint) from public, anon, authenticated;
revoke all on function public.zv_po_res(uuid, bigint[]) from public, anon;
grant execute on function public.zv_po_state(uuid) to authenticated;
grant execute on function public.zv_po_key(text) to authenticated;
grant execute on function public.zv_po_ask(uuid, text, jsonb, text) to authenticated;
grant execute on function public.zv_po_res(uuid, bigint[]) to authenticated;
