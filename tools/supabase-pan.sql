-- Оновлення бази для сторінки «Pan BEERhoff» у «Звітності» (build 241).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
-- 1) Доступ можна давати й до 'pan' (лише сторінка «Pan BEERhoff»): zv_can уже пускає учасника до рядків app 'pan', якщо є такий запис у zv_access.
-- 2) Описи напоїв і чаю ('Pan BEERhoff/описи.json') змінює лише власник даних; решту рядків — як раніше (свої дані або за наданим доступом).

create or replace function public.zv_grant(p_email text, p_app text) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_app not in ('z9119', 'zv', 'pan') then raise exception 'unknown app'; end if;
  select id into m from auth.users where lower(email) = lower(trim(p_email));
  if m is null then raise exception 'user not found'; end if;
  if m = auth.uid() then raise exception 'це ваш власний акаунт'; end if;
  insert into public.zv_access(owner, member, app) values (auth.uid(), m, p_app) on conflict do nothing;
end $$;
revoke all on function public.zv_grant(text, text) from public, anon;
grant execute on function public.zv_grant(text, text) to authenticated;

-- чи можна цьому користувачу записувати рядок: описи «Pan BEERhoff» — лише власник
create or replace function public.zv_can_write(p_owner text, p_app text, p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.zv_can(p_owner, p_app) and not (p_app = 'pan' and p_key like 'Pan BEERhoff/опис%' and p_owner <> auth.uid()::text)
$$;
revoke all on function public.zv_can_write(text, text, text) from public, anon;
grant execute on function public.zv_can_write(text, text, text) to authenticated;

drop policy if exists "zv_data access" on public.zv_data;
drop policy if exists "zv_data read" on public.zv_data;
drop policy if exists "zv_data insert" on public.zv_data;
drop policy if exists "zv_data update" on public.zv_data;
drop policy if exists "zv_data delete" on public.zv_data;
create policy "zv_data read" on public.zv_data for select to authenticated
  using (public.zv_can(owner::text, app));
create policy "zv_data insert" on public.zv_data for insert to authenticated
  with check (public.zv_can_write(owner::text, app, key));
create policy "zv_data update" on public.zv_data for update to authenticated
  using (public.zv_can_write(owner::text, app, key)) with check (public.zv_can_write(owner::text, app, key));
create policy "zv_data delete" on public.zv_data for delete to authenticated
  using (public.zv_can_write(owner::text, app, key));

-- 3) Посилання для працівників без пошти й пароля (build 243). Власник створює секретне посилання; той, хто його має,
--    бачить лише рядки «Pan BEERhoff» цього власника і може змінювати лише робочі дані (націнка, снеки, архів замовлень, каса).
--    Нове посилання замінює старе (старе перестає працювати), «Вимкнути» видаляє його.
create table if not exists public.zv_pan_link (
  owner uuid primary key references auth.users(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table public.zv_pan_link enable row level security;
revoke all on public.zv_pan_link from anon;
grant select on public.zv_pan_link to authenticated;
drop policy if exists "zv_pan_link own" on public.zv_pan_link;
create policy "zv_pan_link own" on public.zv_pan_link for select to authenticated using (owner = (select auth.uid()));

create or replace function public.zv_pan_make() returns text
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.zv_pan_link(owner, token) values (auth.uid(), t)
    on conflict (owner) do update set token = excluded.token, created_at = now();
  return t;
end $$;
create or replace function public.zv_pan_off() returns void
language sql security definer set search_path = '' as $$ delete from public.zv_pan_link where owner = auth.uid() $$;

-- читання за посиланням: лише рядки app 'pan' власника посилання
create or replace function public.zv_pan_rows(p_token text, p_keys text[] default null, p_body boolean default false)
returns table(key text, body text, hash text, ts bigint)
language plpgsql stable security definer set search_path = '' as $$
declare o uuid;
begin
  select l.owner into o from public.zv_pan_link l where length(coalesce(p_token, '')) >= 40 and l.token = p_token;
  if o is null then raise exception 'bad link'; end if;
  return query select d.key, case when p_body then d.body end, d.hash, d.ts
    from public.zv_data d where d.owner = o and d.app = 'pan' and (p_keys is null or d.key = any(p_keys));
end $$;
-- запис за посиланням: лише робочі дані сторінки
create or replace function public.zv_pan_put(p_token text, p_key text, p_body text, p_hash text, p_ts bigint, p_dev text) returns void
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
  select l.owner into o from public.zv_pan_link l where length(coalesce(p_token, '')) >= 40 and l.token = p_token;
  if o is null then raise exception 'bad link'; end if;
  if p_key <> 'Pan BEERhoff/робоче.json' then raise exception 'read only'; end if;
  if length(p_body) > 2000000 then raise exception 'too big'; end if;
  insert into public.zv_data(owner, app, key, body, hash, ts, dev) values (o, 'pan', p_key, p_body, p_hash, coalesce(p_ts, 0), left(coalesce(p_dev, ''), 60))
    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev;
end $$;
revoke all on function public.zv_pan_make() from public, anon;
revoke all on function public.zv_pan_off() from public, anon;
revoke all on function public.zv_pan_rows(text, text[], boolean) from public;
revoke all on function public.zv_pan_put(text, text, text, text, bigint, text) from public;
grant execute on function public.zv_pan_make() to authenticated;
grant execute on function public.zv_pan_off() to authenticated;
grant execute on function public.zv_pan_rows(text, text[], boolean) to anon, authenticated;
grant execute on function public.zv_pan_put(text, text, text, text, bigint, text) to anon, authenticated;
