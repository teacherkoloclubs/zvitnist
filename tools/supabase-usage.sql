-- Ліміти безкоштовного тарифу Supabase у програмі: розмір бази даних і сховища файлів.
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
--
-- Функція повертає лише розміри (числа в байтах), жодних даних. Викликати її може тільки
-- користувач, що увійшов і має власні дані (власник). Людина з доступом лише до 9119 отримає відмову,
-- анонімний ключ сайту — теж.

create or replace function public.zv_usage() returns json
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); r json;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'no access'; end if;
  select json_build_object(
    'db',        pg_database_size(current_database()),
    'storage',   (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o),
    'files',     (select count(*) from storage.objects o),
    'my_data',   (select coalesce(sum(octet_length(d.body)), 0) from public.zv_data d where d.owner = me),
    'my_scans',  (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
                   where o.bucket_id = 'zvitnist' and (storage.foldername(o.name))[1] = me::text and (storage.foldername(o.name))[3] = 'scans'),
    'my_backup', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
                   where o.bucket_id = 'zvitnist' and (storage.foldername(o.name))[1] = me::text and (storage.foldername(o.name))[3] like 'backup%')
  ) into r;
  return r;
end $$;
revoke all on function public.zv_usage() from public, anon;
grant execute on function public.zv_usage() to authenticated;
