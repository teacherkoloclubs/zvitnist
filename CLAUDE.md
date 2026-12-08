# Правки програм «Звітність» і «9119»

Джерело коду — модулі у приватній папці проєкту, не цей репозиторій:

- `/mnt/project-files/fop-styles/zvitnist-src/` → збирається в `/mnt/project-files/fop-styles/zvitnist.html`
- `/mnt/project-files/fop-styles/zamovlennia-9119-src/` → `/mnt/project-files/fop-styles/zamovlennia-9119.html`

Порядок роботи:

1. Правити файли в `…-src/js|css|html|data/` (шукати `grep -rn`), а не великий .html.
2. `python3 tools/modules.py build <папка -src> <файл.html>` — збирає один файл байт у байт,
   перевіряє синтаксис і однойменні функції верхнього рівня. Якщо пише «СТОП: змінено напряму» —
   `python3 tools/modules.py split <файл.html> <папка -src>`, потім повторити правку в модулях.
3. `node tools/calc-test.js …` (див. tools/calc-test.js), потім `python3 tools/build.py <zvitnist.html> <zamovlennia-9119.html>` → index.html / 9119.html цього репо.

Модулі містять приватні дані — у цей публічний репозиторій їх не додавати.
