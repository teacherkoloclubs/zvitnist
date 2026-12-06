# Звітність — хмарна версія

Сайт для GitHub Pages: `https://teacherkoloclubs.github.io/zvitnist/`

- `index.html` — «Звітність», `9119.html` — «Постачання та замовлення» (колишнє «Онлайн-замовлення 9119»). Обидва зібрано з звичайних файлів програм скриптом `tools/build.py`.
- `cloud.js` — вхід за паролем, автоматичне збереження в Supabase, синхронізація між пристроями з об’єднанням змін, щоденні копії, перенесення даних з архіву .zip.
- `config.js` — адреса бази Supabase і публічний ключ anon (не секретний: дані закриті входом і правилами доступу RLS).
- `supabase.js` — бібліотека @supabase/supabase-js 2.118.0 (UMD).
- `tools/supabase-setup.sql` — таблиця `zv_data` і сховище `zvitnist` з правилами доступу.

У цьому репозиторії немає жодних даних: усі дані лише в базі Supabase, доступні після входу.

## Оновлення програми

```
python3 tools/build.py <шлях>/zvitnist.html <шлях>/zamovlennia-9119.html .
git commit -am "Звітність build N" && git push
```
