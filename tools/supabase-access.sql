-- Оновлення бази: доступ інших користувачів до окремих програм (наприклад, лише до «Онлайн-замовлення 9119»)
-- і передавання звіту 9119 у «Звітність» через хмару.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.

-- 1. Хто кому дав доступ і до якої програми ('z9119' = «Онлайн-замовлення 9119», 'zv' = «Звітність»)
create table if not exists public.zv_access (
  owner uuid not null references auth.users(id) on delete cascade,
  member uuid not null references auth.users(id) on delete cascade,
  app text not null,
  created_at timestamptz not null default now(),
  primary key (owner, member, app)
);
alter table public.zv_access enable row level security;
grant select on public.zv_access to authenticated;
revoke all on public.zv_access from anon;
drop policy if exists "zv_access see own" on public.zv_access;
create policy "zv_access see own" on public.zv_access for select to authenticated
  using (owner = (select auth.uid()) or member = (select auth.uid()));

-- 2. Перевірка доступу: свої дані або дані власника, який дав доступ до цієї програми
--    (app 'z9119-out' — звіти з 9119 для «Звітності» — належить до програми 'z9119')
create or replace function public.zv_can(p_owner text, p_app text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    p_owner = auth.uid()::text
    or exists (select 1 from public.zv_access a
               where a.owner::text = p_owner and a.member = auth.uid() and a.app = split_part(p_app, '-', 1)))
$$;
revoke all on function public.zv_can(text, text) from public, anon;
grant execute on function public.zv_can(text, text) to authenticated;

drop policy if exists "zv_data own rows" on public.zv_data;
drop policy if exists "zv_data access" on public.zv_data;
create policy "zv_data access" on public.zv_data for all to authenticated
  using (public.zv_can(owner::text, app)) with check (public.zv_can(owner::text, app));

drop policy if exists "zvitnist read own" on storage.objects;
drop policy if exists "zvitnist insert own" on storage.objects;
drop policy if exists "zvitnist update own" on storage.objects;
drop policy if exists "zvitnist delete own" on storage.objects;
create policy "zvitnist read own" on storage.objects for select to authenticated
  using (bucket_id = 'zvitnist' and public.zv_can((storage.foldername(name))[1], (storage.foldername(name))[2]));
create policy "zvitnist insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'zvitnist' and public.zv_can((storage.foldername(name))[1], (storage.foldername(name))[2]));
create policy "zvitnist update own" on storage.objects for update to authenticated
  using (bucket_id = 'zvitnist' and public.zv_can((storage.foldername(name))[1], (storage.foldername(name))[2]));
create policy "zvitnist delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'zvitnist' and public.zv_can((storage.foldername(name))[1], (storage.foldername(name))[2]));

-- 3. Керування доступом з програми (вкладка «Дані» у «Звітності»)
create or replace function public.zv_grant(p_email text, p_app text) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_app not in ('z9119', 'zv') then raise exception 'unknown app'; end if;
  select id into m from auth.users where lower(email) = lower(trim(p_email));
  if m is null then raise exception 'user not found'; end if;
  if m = auth.uid() then raise exception 'це ваш власний акаунт'; end if;
  insert into public.zv_access(owner, member, app) values (auth.uid(), m, p_app) on conflict do nothing;
end $$;

create or replace function public.zv_revoke(p_member uuid, p_app text) returns void
language sql security definer set search_path = '' as $$
  delete from public.zv_access where owner = auth.uid() and member = p_member and app = p_app
$$;

create or replace function public.zv_members() returns table(member uuid, email text, app text)
language sql stable security definer set search_path = '' as $$
  select a.member, u.email::text, a.app from public.zv_access a join auth.users u on u.id = a.member
  where a.owner = auth.uid() order by u.email
$$;

revoke all on function public.zv_grant(text, text) from public, anon;
revoke all on function public.zv_revoke(uuid, text) from public, anon;
revoke all on function public.zv_members() from public, anon;
grant execute on function public.zv_grant(text, text) to authenticated;
grant execute on function public.zv_revoke(uuid, text) to authenticated;
grant execute on function public.zv_members() to authenticated;
