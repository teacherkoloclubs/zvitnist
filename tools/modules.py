#!/usr/bin/env python3
"""Модулі програм «Звітність» і «9119»: код лежить частинами (css/, js/, html/),
а один файл програми (zvitnist.html / zamovlennia-9119.html) збирається з них.

Збирання — це просте склеювання частин у порядку parts.txt, байт у байт, тож
зібраний файл поводиться точно так, як до поділу. Нічого не додається і не
вирізається.

  python3 tools/modules.py build <папка модулів> <файл.html>   # модулі → файл
  python3 tools/modules.py split <файл.html> <папка модулів>   # файл → модулі
  python3 tools/modules.py check <папка модулів> <файл.html>   # чи файл = модулі

parts.txt: рядок «шлях_частини<TAB>початок_першого_рядка». Частина N починається
з першого рядка після частини N-1, який починається з її «початку». Перша
частина — з початку файлу (початок порожній).

build відмовляється писати, якщо файл .html змінили напряму (не через модулі),
щоб не затерти чужу правку: тоді спершу split (забрати правку в модулі).
Перевірки перед записом: розбір назад дає ті самі модулі; немає двох
однойменних функцій/констант верхнього рівня; JavaScript без синтаксичних
помилок (node --check, якщо node є).
"""
import hashlib, os, re, subprocess, sys, tempfile

MANIFEST = 'parts.txt'
STAMP = '.built.sha256'


def sha(b):
    return hashlib.sha256(b).hexdigest()


def read_manifest(src):
    parts = []
    for ln in open(os.path.join(src, MANIFEST), encoding='utf-8').read().split('\n'):
        if not ln.strip() or ln.startswith('#'):
            continue
        path, _, anchor = ln.partition('\t')
        parts.append([path, anchor])
    assert parts and parts[0][1] == '', 'перша частина в parts.txt має бути без початку'
    return parts


def write_manifest(src, parts):
    head = ('# Порядок частин програми. Формат: шлях<TAB>початок першого рядка частини.\n'
            '# Збирання: python3 tools/modules.py build <ця папка> <файл.html>\n')
    data = head + ''.join('%s\t%s\n' % (p, a) for p, a in parts)
    open(os.path.join(src, MANIFEST), 'w', encoding='utf-8', newline='\n').write(data)


def cut(html, parts):
    """html (bytes) → {шлях: bytes} за початками частин."""
    lines = html.splitlines(keepends=True)
    starts = [0]
    i = 0
    for path, anchor in parts[1:]:
        a = anchor.encode('utf-8')
        i += 1
        while i < len(lines) and not lines[i].startswith(a):
            i += 1
        if i >= len(lines):
            raise SystemExit('Не знайдено початок частини %s: «%s»' % (path, anchor))
        starts.append(i)
    starts.append(len(lines))
    return {parts[k][0]: b''.join(lines[starts[k]:starts[k + 1]]) for k in range(len(parts))}


def load_parts(src, parts):
    out = {}
    for path, _ in parts:
        out[path] = open(os.path.join(src, path), 'rb').read()
    return out


def js_dups(chunks):
    """Однойменні function / const / let / class верхнього рівня (рядок без відступу)."""
    seen, dups = {}, []
    rx = re.compile(rb'^(?:async\s+)?(?:function\s*\*?\s*|(?:const|let|var|class)\s+)([A-Za-z_$][\w$]*)', re.M)
    for path, b in chunks:
        for m in rx.finditer(b):
            n = m.group(1).decode()
            if n in seen and seen[n] != path + ':' + str(b.count(b'\n', 0, m.start()) + 1):
                dups.append('%s: %s і %s' % (n, seen[n], path + ':' + str(b.count(b'\n', 0, m.start()) + 1)))
            else:
                seen[n] = path + ':' + str(b.count(b'\n', 0, m.start()) + 1)
    return dups


def node_check(html):
    try:
        subprocess.run(['node', '--version'], capture_output=True, check=True)
    except Exception:
        print('  [увага] node не знайдено — синтаксис JavaScript не перевірено')
        return []
    errs = []
    for k, m in enumerate(re.finditer(rb'<script>([\s\S]*?)</script>', html)):
        with tempfile.NamedTemporaryFile('wb', suffix='.js', delete=False) as f:
            f.write(m.group(1))
        r = subprocess.run(['node', '--check', f.name], capture_output=True, text=True)
        os.unlink(f.name)
        if r.returncode:
            errs.append('скрипт %d: %s' % (k + 1, r.stderr.strip()[-1500:]))
    return errs


def cmd_build(src, html_path, force=False):
    parts = read_manifest(src)
    data = load_parts(src, parts)
    # початки: якщо перший рядок частини вже не починається з початку — оновити початок
    changed = False
    for p in parts[1:]:
        first = data[p[0]].split(b'\n', 1)[0].decode('utf-8')
        if not first.startswith(p[1]):
            print('  початок частини %s змінено → «%s»' % (p[0], first[:70]))
            p[1] = first[:70]
            changed = True
        if not data[p[0]]:
            raise SystemExit('Частина %s порожня' % p[0])
    for k in range(len(parts) - 1):
        if not data[parts[k][0]].endswith(b'\n'):
            raise SystemExit('Частина %s має закінчуватися переведенням рядка' % parts[k][0])
    out = b''.join(data[p] for p, _ in parts)
    # файл змінено напряму?
    stamp = os.path.join(src, STAMP)
    if os.path.exists(html_path) and os.path.exists(stamp) and not force:
        cur = open(html_path, 'rb').read()
        if sha(cur) != open(stamp).read().strip() and cur != out:
            raise SystemExit('СТОП: %s змінено напряму, не через модулі (можливо, інший тред).\n'
                             'Спершу забрати ту правку в модулі:\n'
                             '  python3 tools/modules.py split %s %s\n'
                             'і повторити свою правку в модулях. (--force перезапише файл, правку буде втрачено.)'
                             % (html_path, html_path, src))
    # розбір назад має дати ті самі частини
    back = cut(out, parts)
    bad = [p for p, _ in parts if back[p] != data[p]]
    if bad:
        raise SystemExit('Початок частини трапляється раніше, ніж треба (%s): зробіть його унікальнішим у parts.txt' % ', '.join(bad))
    dups = js_dups([(p, data[p]) for p, _ in parts if p.endswith('.js')])
    if dups:
        raise SystemExit('Однойменні оголошення верхнього рівня (друге затирає перше):\n  ' + '\n  '.join(dups))
    errs = node_check(out)
    if errs:
        raise SystemExit('Синтаксична помилка JavaScript:\n' + '\n'.join(errs))
    if changed:
        write_manifest(src, parts)
    same = os.path.exists(html_path) and open(html_path, 'rb').read() == out
    if not same:
        with open(html_path + '.tmp', 'wb') as f:
            f.write(out)
        os.replace(html_path + '.tmp', html_path)
    open(stamp, 'w').write(sha(out) + '\n')
    m = re.search(rb'const (?:APP_BUILD|BUILD) = (\d+)', out)
    print('%s %s: %d байт, %d частин%s' % (html_path, 'без змін' if same else 'зібрано', len(out), len(parts),
                                          (', build ' + m.group(1).decode()) if m else ''))


def cmd_split(html_path, src, force=False):
    parts = read_manifest(src)
    html = open(html_path, 'rb').read()
    stamp = os.path.join(src, STAMP)
    if os.path.exists(stamp) and not force:
        try:
            mine = b''.join(load_parts(src, parts)[p] for p, _ in parts)
        except FileNotFoundError:
            mine = None
        if mine is not None and mine != html and sha(mine) != open(stamp).read().strip():
            raise SystemExit('СТОП: у модулях є незібрані правки, а %s теж змінено — split їх затре.\n'
                             'Збережіть свої правки окремо (git diff / копія), потім split --force і повторіть їх.' % html_path)
    pieces = cut(html, parts)
    n = 0
    for p, b in pieces.items():
        fp = os.path.join(src, p)
        os.makedirs(os.path.dirname(fp), exist_ok=True)
        if not os.path.exists(fp) or open(fp, 'rb').read() != b:
            open(fp, 'wb').write(b)
            n += 1
            print('  оновлено', p)
    assert b''.join(pieces[p] for p, _ in parts) == html
    open(os.path.join(src, STAMP), 'w').write(sha(html) + '\n')
    print('%s → %s: змінено частин %d з %d' % (html_path, src, n, len(parts)))


def cmd_check(src, html_path):
    parts = read_manifest(src)
    out = b''.join(load_parts(src, parts)[p] for p, _ in parts)
    cur = open(html_path, 'rb').read()
    if out == cur:
        print('OK: %s = модулі (%d байт)' % (html_path, len(cur)))
        return
    print('РІЗНЯТЬСЯ: %s і модулі. Модулі новіші → build; файл новіший → split.' % html_path)
    sys.exit(1)


if __name__ == '__main__':
    a = [x for x in sys.argv[1:] if not x.startswith('--')]
    if len(a) != 3 or a[0] not in ('build', 'split', 'check'):
        print(__doc__)
        sys.exit(2)
    {'build': lambda: cmd_build(a[1], a[2], '--force' in sys.argv),
     'split': lambda: cmd_split(a[1], a[2], '--force' in sys.argv),
     'check': lambda: cmd_check(a[1], a[2])}[a[0]]()
