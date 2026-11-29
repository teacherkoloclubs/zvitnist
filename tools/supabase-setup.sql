-- Налаштування бази для хмарної «Звітності» та «Онлайн-замовлення 9119».
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.

-- 1. Таблиця з даними: кожен рядок — один розділ (як файл у папці data)
create table if not exists public.zv_data (
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  app text not null,
  key text not null,
  body text not null,
  hash text not null,
  ts bigint not null default 0,
  dev text,
  updated_at timestamptz not null default now(),
  primary key (owner, app, key)
);
alter table public.zv_data enable row level security;
grant select, insert, update, delete on public.zv_data to authenticated;
revoke all on public.zv_data from anon;

drop policy if exists "zv_data own rows" on public.zv_data;
create policy "zv_data own rows" on public.zv_data for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

create or replace function public.zv_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists zv_touch on public.zv_data;
create trigger zv_touch before update on public.zv_data for each row execute function public.zv_touch();

-- 2. Сховище файлів (скани й резервні копії), закрите: кожен бачить лише свою папку
insert into storage.buckets (id, name, public, file_size_limit)
values ('zvitnist', 'zvitnist', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "zvitnist read own" on storage.objects;
drop policy if exists "zvitnist insert own" on storage.objects;
drop policy if exists "zvitnist update own" on storage.objects;
drop policy if exists "zvitnist delete own" on storage.objects;
create policy "zvitnist read own" on storage.objects for select to authenticated
  using (bucket_id = 'zvitnist' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "zvitnist insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'zvitnist' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "zvitnist update own" on storage.objects for update to authenticated
  using (bucket_id = 'zvitnist' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "zvitnist delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'zvitnist' and (storage.foldername(name))[1] = (select auth.uid())::text);
