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
