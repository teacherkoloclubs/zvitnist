/* Автотести основних розрахунків «Звітності» (рекомендація 16 огляду).
   1) Синтетичні перевірки (без даних): мін. зарплата, робочі дні, ПДФО/ВЗ, ставки ПРРО КВВ.
   2) «Золотий зразок» на замороженій копії даних: Книга доходів, журнал продаж і накладні КАІ, КВВ (Книга ОДВ, звіт комісіонера, ПН, податки з/п), контрольні звірки, ліміт 2 групи, ПДВ КВВ, акциз, Книга ОДВ,
      відомість, рентабельність, обігові — за кожен ФОП/точку/місяць. Будь-яка зміна минулих місяців = помилка.
   Дані й зразок НЕ лежать у публічному репо (там реальні суми): тримати їх у приватній папці.
   node tools/calc-test.js zvitnist.html "<копія>.zip" golden.json [--update] [--from 2025-01] [--to 2026-11]   */
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const [app, zip, gold] = process.argv.slice(2).filter(a=>!a.startsWith('--') && !/^\d{4}-\d{2}$/.test(a));
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i+1] : null; };
const UPD = process.argv.includes('--update'), FROM = arg('--from') || '2025-01', TO = arg('--to') || '2026-11';
if(!app){ console.log('usage: node tools/calc-test.js app.html [data.zip golden.json] [--update]'); process.exit(2); }
(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] }); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.clock.install({ time: new Date('2026-12-06T10:00:00+02:00') });
  await p.goto('file://' + path.resolve(app)); await p.waitForTimeout(500);
  /* ---------- 1. синтетичні ---------- */
  const unit = await p.evaluate(() => { const R = []; const eq = (nm, a, e) => R.push({ nm, ok: JSON.stringify(a) === JSON.stringify(e), a, e });
    eq('taxMW 2025', taxMW(2025), 8000); eq('taxMW 2026', taxMW(2026), 8647); eq('taxMW 2027 = 9546 (бюджет-2027)', taxMW(2027), 9546); eq('taxMW 2028 = остання відома', taxMW(2028), 9546);
    eq('ліміт 2 групи 2027 = 9546 × 834', Math.round(incLim('2027').mw * incLim('2027').k), 7961364);
    if(typeof y2027Pay === 'function'){ const keep = S.data, sv = window.save; window.save = () => {};
      S.data = Object.assign(emptyData(), { fops: [{ id: 'a', pay: { minWage: 8647, pm: 3328 } }, { id: 'b', pay: { minWage: 17294, pm: 3328 } }, { id: 'c', pay: { minWage: 9000 } }, { id: 'd', pay: { minWage: 8647 }, payP: { '2027-02': { minWage: 10000 } } }] });
      y2027Pay(); const F = S.data.fops; const mw = (i, k) => paySet(F[i], k).minWage;
      eq('2027: період з 01.2027 = 9546 / 19092, грудень 2026 без змін', [mw(0, '2026-12'), mw(0, '2027-01'), mw(1, '2026-12'), mw(1, '2027-01'), paySet(F[0], '2027-01').pm], [8647, 9546, 17294, 19092, 3691]);
      eq('2027: нестандартна мінімалка і свій період 2027 не змінюються', [!!(F[2].payP || {})['2027-01'], Object.keys(F[3].payP)], [false, ['2027-02']]);
      F[0].payP['2027-01'].minWage = 9600; y2027Pay(); eq('2027: повторно не перезаписує', mw(0, '2027-01'), 9600);
      if(typeof fopEsvFree === 'function'){ F[0].esvFree = '1'; F[0].tax = '2'; F[0].short = 'ФА'; F[1].short = 'ФБ'; const ev = []; taxEvents((d, t) => ev.push(t), '2026-12', '2027-03');
        eq('пільга з ЄСВ: не нагадується, декларація 0', [taxOn('a', 'esv'), taxOn('b', 'esv'), ev.some(t => /ЄСВ за себе.*\(ФА\)/.test(t)), ev.some(t => /ЄСВ за себе.*\(ФБ\)/.test(t)), incDeclData(F[0], '2026').r21], [false, true, false, true, 0]); }
      S.data = keep; window.save = sv; }
    eq('ЄСВ за себе за квартал 2026 = 22% × 8647 × 3', Math.round(0.22 * taxMW(2026) * 3 * 100) / 100, 5707.02);
    eq('npTaxes 18% / 5%', npTaxes(Object.fromEntries(NP_SUMS.map((k, i) => [k, i ? 0 : 10000])), { pdfo: 18, vz: 5 }), { pdfo: '1800.00', vz: '500.00' });
    if(typeof prevWorkday === 'function') eq('prevWorkday 2026-12-20 (неділя) → п’ятниця', prevWorkday('2026-12-20'), '2026-12-18');
    eq('kvvPrroTax: оборот і податок мінус повернення', kvvPrroTax(['Ставка податку', 'Назва', 'Податок', 'Оборот', 'Податок пов.', 'Оборот пов.'], [20, 'ПДВ', 100, 600, 10, 60]), { aa: 540, g: 0, b: 0 });
    eq('payTaxPeriod з id tx-', payTaxPeriod({ id: 'tx-f1-2026-10-pdfo' }), '2026-10');
    if(typeof licSum === 'function'){ const A = { lic: true, licK: 1.5 }, T = { lic: true, licK: 0.35 };
      eq('ліцензія: 1,5 / 0,35 × мін. з/п на 01.01 / 4 (2025, 2027)', [licSum(A, '2025-01'), licSum(T, '2025-04'), licSum(A, '2027-01'), licSum(T, '2027-10'), licSum({ lic: true }, '2027-01')], [3000, 700, 3579.75, 835.28, 0]);
      eq('ліцензія: період і коефіцієнт за назвою', [licPeriod('2026-10'), licPeriod('2027-01'), licKDef('Ліцензія (алкоголь)'), licKDef('Ліцензія (тютюн)')], ['07/11/2026 - 06/02/2027', '07/02/2027 - 06/05/2027', 1.5, 0.35]); }
    if(typeof seaDue === 'function'){ const keep = S.data; S.data = emptyData(); const F = { id: 'v' }, tr = (d, sum, bal) => ({ id: d, d, kind: '2-списання коштів', sum, bal, acc: 'UA1' }); // build 481: борг з ПДВ за місяць (вигадані суми)
      const o = seaOf('v'); o.op.push({ id: 'o', d: '2026-12-18 10:00', type: '2-й лiмiт - Задекларованi до сплати', doc: '900000001', sum: 1000 }); o.tr.push(tr('2026-12-22 10:00', 200, 0));
      const D = () => { const x = seaDue(F, '2026-11', null); return [x.src, x.decl, x.paid, x.over, x.rem]; }; eq('ПДВ: без стану розрахунків — декларація мінус списане', D(), ['decl', 1000, 200, 0, 800]);
      const Q = seaBudParse([['Платіж', '30 14010100 UA1'], ['Дата операції', 'Код операції', 'Назва операції', 'Сума операції', 'Нараховано / зменшено', 'Сплачено / повернуто', 'Податковий борг / Заборгованість'], [null, 'Всього', null, null, 5000, 4500, 500],
        ['30.12.2026', '191', ' Нараховано ПДВ по декларацiї  N 900000001 вiд 18.12.2026 терм.спл. 30.12.2026', 1000, 1000, null, 500], ['22.12.2026', '242', 'Зараховано 22.12.2026', 200, null, 200, null]]);
      seaBudImport(Q, { name: 'x' }, o); eq('ПДВ: стан розрахунків — переплата врахована, списання не двічі', D(), ['bud', 1000, 200, 300, 500]);
      o.tr.push(tr('2026-12-29 10:00', 500, 0)); eq('ПДВ: пізніше списання закриває борг', D().slice(-1), [0]);
      if(typeof autoVatPay === 'function'){ o.tr.pop(); S.data.fops = [F]; const pay = { id: 'vat-v-2026-11', fopId: 'v', cat: 'tax', date: '2026-12-30', sum: 900, adj: 50, paid: false }; S.data.payments = [pay]; const A = () => { autoVatPay(); return [pay.sum, pay.adj || 0]; }; // build 483
        eq('План оплат: ПДВ — за декларацією, різниця не двічі', A(), [500, 0]); pay.sum = 450; pay.adj = -50; eq('План оплат: змінене вручну лишається', A(), [450, -50]);
        o.man.push({ id: 'm', d: '2026-12-28', sum: 100 }); eq('План оплат: нові дані оновлюють суму', A(), [400, 0]); pay.paid = true; o.man = []; eq('План оплат: оплачене не змінюється', A(), [400, 0]); }
      S.data = keep; }
    if(typeof obSelfTax === 'function') eq('податок самого ФОП за назвою картки', ['ФОП (ВЗ - 01.07.26-31.12.26)', 'ФОП (ВЗ)', 'ФОП (Єдиний податок)', 'ФОП (ЄСВ)', 'ФОП (ВЗ річний)', 'ФОП (ПДФО річний)', 'Працівники (ЄСВ)', 'ФОП (ПДВ)', 'Світло'].map(obSelfTax), ['vz', 'vz', 'ep', 'esv', 'year', 'year', '', '', '']);
    if(typeof obInvCovers === 'function'){ const keep = S.data; const t1 = { id: 'tA', cat: 'rent', name: 'Охорона', pointId: 'p2', supCode: '11111111', sum: 900 }, t2 = { id: 'tB', cat: 'rent', name: 'Оренда', pointId: 'p1', supCode: '22222222', sum: 5000 }, t3 = { id: 'tC', cat: 'rent', name: 'Світло', pointId: 'p1', supCode: '22222222', sum: '' };
      const iv = (id, sup, sum, ptS, pur) => ({ id, supplierId: sup, fopId: 'a', date: '2026-12-0' + id.slice(1), no: id, kind: 'рахунок', tk: 'v', pointId: 'p1', sumIn: sum, sumOut: 0, payable: true, ptS, pur });
      S.data = Object.assign(emptyData(), { points: [{ id: 'p1', name: 'П1' }, { id: 'p2', name: 'П2' }, { id: 'p3', name: 'П3' }], expTypes: [t1, t2, t3], suppliers: [{ id: 's1', name: 'Щит', code: '11111111' }, { id: 's2', name: 'Дім', code: '22222222' }],
        invoices: [iv('i1', 's1', 950, { m: 'sum', l: [{ pt: 'p1', v: '250' }, { pt: 'p2', v: '' }] }), iv('i2', 's2', 700, null, 'Електроенергія згідно договору')] });
      const P = S.data.points, c = (t, n) => (obInvCovers(t, P[n], '2026-12') || {}).id || '';
      eq('рахунок-послуга закриває картку точки; інша точка чи інша картка того ж коду — ні', [c(t1, 0), c(t1, 1), c(t1, 2), c(t2, 0), c(t3, 0)], ['i1', 'i1', '', '', '']);
      const pr = invPrevSvc('s1', 'a', PURPOSE_DEF); eq('новий рахунок: суми — лише за тієї самої суми, інакше відсотки', [invPtsFrom(pr, 950).m, invPtsFrom(pr, 1900)], ['sum', { m: 'pct', l: [{ pt: 'p1', v: '26,32' }, { pt: 'p2', v: '' }] }]);
      S.data = keep; }
    if(typeof bxFeeParts === 'function'){ const keep = S.data; // build 482: комісія за платіж → точка накладної (вигадані дані)
      const iv = (no, sup, sum, pt) => ({ id: 'i' + no, supplierId: sup, fopId: 'a', date: '2026-12-01', no, kind: 'видатк.накл.', tk: 't', pointId: pt, sumIn: sum, sumOut: 0, payable: true }), d = (id, s, t, day) => ({ id, d: day || '2026-12-10', s, t, bank: 'П' });
      const y = (c, s) => d(c, 5, `${c}Y 14:22 Комiсiя за виконання платежiв в нацiональнiй валютi у сумi ${s} грн вiд 10.12.2026`), z = (c, v, s, day) => d(c + 'z', v, `${c}Z 14:22 Ком i с i я 3% за виконання платежу за рахунок кредитного лiмiту, вiд суми <${s} грн.>, без ПДВ`, day);
      S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'ФА', tax: '2' }], points: [{ id: 'p1', name: 'П1', ownerFopId: 'a' }, { id: 'p2', name: 'П2', ownerFopId: 'a' }], suppliers: [{ id: 's1', name: 'Дім', code: '11111111' }, { id: 's2', name: 'Щит', code: '22222222' }],
        invoices: [iv('1001', 's1', 1000, 'p2'), iv('1002', 's1', 600, 'p1'), iv('1003', 's1', 200, 'p2'), iv('2001', 's2', 400, 'p1')],
        bankDb: { a: [d('x1', 1000, '1 14:22 Оплата згідно накладної № 1001 від 01.12.2026, на суму 1 000,00 грн Дім 11111111'), y('AAAA1', '1000.00'), z('AAAA1', 18, '600.00'), d('x2', 800, '2 14:22 Оплата згідно накладних № 1002, № 1003 від 01.12.2026 Дім 11111111'), z('BBBB2', 24, '800.00'), z('CCCC3', 12, '400.00', '2026-12-11'), z('DDDD4', 9, '300.00', '2026-12-12')] } });
      const f = {}; bxEval('a', '2026-12').forEach(o => { if(/Ком/.test(o.d.t)) f[o.d.id] = [o.parts.map(x => x.pt + ':' + x.sum).join(), o.fee.replace(/\s/g, ' ')]; });
      eq('комісія 3% і 5 грн — на точку накладної; частина кредитом — за парною; кілька накладних — пропорційно; без платежу — за сумою; не знайдено — за виручкою', f, { AAAA1: ['p2:5', 'за платіж 1 000,00 · Дім № 1001'], AAAA1z: ['p2:18', '3% від 600,00 · Дім № 1001'], BBBB2z: ['p1:18,p2:6', '3% від 800,00 · Дім № 1002, 1003'], CCCC3z: ['p1:12', '3% від 400,00 · Щит № 2001'], DDDD4z: ['p1:4.5,p2:4.5', '3% від 300,00'] });
      S.data = keep; }
    if(typeof tdCollect === 'function'){ const keep = S.data, kL = EVB.L, sv = window.save; window.save = () => {}; // помічник зі списком справ
      const inv = (id, date, sumIn, sumOut) => ({ id, supplierId: 's1', fopId: 'a', date, planDate: date, no: id, kind: 'накладна', sumIn, sumOut, payable: true });
      S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'ФА', tax: '2' }], suppliers: [{ id: 's1', name: 'Дім' }], invoices: [inv('i1', '2026-12-01', 100, 0), inv('i2', '2026-12-01', 0, 30)],
        expTypes: [{ id: 'e', cat: 'tax', fopId: 'a', name: 'ФОП (Єдиний податок)' }], payments: [{ id: 'p1', expTypeId: 'e', cat: 'tax', fopId: 'a', date: '2026-12-07', planDate: '2026-12-07', sum: 1729.4 }] });
      const e = (key, date, cat) => ({ key: key + '@' + date, date, cat, title: key }); EVB.L = [e('own:1', '2026-12-05', 'own'), e('own:2', '2026-12-07', 'own'), e('own:3', '2026-12-09', 'own'), e('pbd:1', '2026-12-06', 'bday')];
      const R = () => tdCollect().map(x => [x.lvl, x.k.split(':').slice(0, 2).join(':')]).filter(x => x[1] !== 'ev:tx-zip' && !/^fix:/.test(x[1])); const P = () => tdCollect().find(x => /^pay:now/.test(x.k)), a = R(), pl = tdCollect().find(x => /^pay:late/.test(x.k));
      eq('помічник: прострочене й завтра — терміново, далі — тиждень, дні народження не справи', a, [[0, 'pay:late'], [0, 'ev:own'], [0, 'ev:own'], [0, 'pay:now'], [1, 'ev:own']]);
      eq('помічник: накладна мінус повернення', /70,00/.test(pl.t), true);
      EVB.L.push(e('tx-ep:a:2026-12', '2026-12-07', 'pay')); eq('помічник: податок не двічі (подія закриває платіж)', !!P(), false);
      tdMark(pl.k, 'snz'); const s1 = tdState(pl, '2026-12-06'), s2 = tdState(pl, '2026-12-07'); tdMark(pl.k, 'hide'); const s3 = tdState(pl, '2026-12-30'); S.data.invoices.push(inv('i3', '2026-12-02', 5, 0));
      const nw = tdCollect().find(x => /^pay:late/.test(x.k)); eq('помічник: відкласти до завтра, приховати, новий платіж показує справу знову', [s1, s2, s3, tdState(nw, '2026-12-06')], ['snz', '', 'hide', '']);
      if(typeof tdParse === 'function'){ const T = '2026-12-22', W = x => { const v = tdParse(x, T); return [v.date, v.repeat, v.title].join('|'); }; // build 434
        eq('помічник: справа словами → дата, повтор, назва', ['подзвонити постачальнику в п’ятницю', 'завтра оплатити світло', 'звіт 05.01', 'через 3 дні ТО', 'оплатити оренду щомісяця 10 числа', 'щопонеділка зняти касу', 'наступного вівторка зустріч', 'до кінця місяця закрити акти', 'купити 1.5 кг кави', 'акт 20 січня 2027 року.'].map(W),
          ['2026-12-25|none|Подзвонити постачальнику', '2026-12-23|none|Оплатити світло', '2027-01-05|none|Звіт', '2026-12-25|none|ТО', '2027-01-10|monthly|Оплатити оренду', '2026-12-28|weekly|Зняти касу', '2026-12-29|none|Зустріч', '2026-12-31|none|Закрити акти', '2026-12-22|none|Купити 1.5 кг кави', '2027-01-20|none|Акт']);
        const row = tdCollect().find(x => x.ev === 'tx-ep:a:2026-12@2026-12-07'); eq('помічник: платіж податку — кнопка «Оплачено» в рядку події', (row.pays || []).map(x => x.sum), [1729.4]);
        const day = (f, d, p) => [f + '|' + d + '|' + p, { s: 100 }]; S.data.incZ = Object.fromEntries([day('a', '2026-09-30', 'p1'), day('a', '2026-11-20', 'p1'), day('a', '2026-12-04', 'p2'), day('a', '2026-05-01', 'p3')]);
        eq('помічник: каса без продажів понад 10 днів і пропущений місяць', tdSalesGaps('2026-12-06').map(x => [x.p, x.late, x.miss.join()]), [['p1', true, '2026-10']]);
        if(typeof tdGaps === 'function') eq('помічник: важливість — не завантажені продажі, ліміт від 90% і розбіжності терміново, борги цього тижня, збиток до відома', [tdCollect().filter(x => /^chk:(sale|gap)/.test(x.k)).map(x => x.lvl).join(''), ...[['warn', '5 неоплачених накладних старші'], ['bad', 'використано 91% річного ліміту 2 групи'], ['warn', 'використано 82% річного ліміту 2 групи'], ['bad', 'листопад: 2 контрольні розбіжності'], ['bad', 'збиток 3 місяці поспіль']].map(([lvl, t]) => tdSigLvl({ lvl, t }))], ['00', 1, 0, 1, 0, 2]); } // build 436
      if(typeof tdDigest === 'function'){ const kR = EVB.ref; EVB.ref = S.data; EVB.L[EVB.L.length - 1].title = 'Сплатити єдиний податок (ФА): 1 729,40 грн'; S.data.todo = { hide: {}, snz: { 'ev:own:2@2026-12-07': '2026-12-08' } }; const D = tdDigest(); EVB.ref = kR; // build 435
        eq('Telegram: без постачальників і днів народження, сум немає в назвах подій', [D.some(x => !x.k && /Дім/.test(x.t) || !x.k && !/^Оплати за планом/.test(x.t) && /\d,\d\d/.test(x.t)), D.find(x => !x.k && /податок/.test(x.t)).t, D.filter(x => /^Оплати за планом/.test(x.t)).length > 0, (D.find(x => /own:2/.test(x.t)) || {}).f, D.some(x => /pbd/.test(x.t))], [false, 'Сплатити єдиний податок (ФА)', true, '2026-12-08', false]); }
      if(typeof tdMoney === 'function'){ const T = '2026-12-06', pay = (id, fopId, planDate, sum) => ({ id, fopId, cat: 'other', name: id, date: planDate, planDate, sum, paid: false }); // build 491 (вигадані суми)
        const D = S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'ФА', tax: '2' }, { id: 'b', short: 'ФБ' }, { id: 'c', short: 'ФВ' }], balances: { 'a|П': { sum: 1000, at: 1 }, 'a|Р': { sum: 200, at: 1 } }, balLim: { 'a|П': 300 },
          payments: [pay('x1', 'a', '2026-12-01', 700), pay('x2', 'a', T, 500), pay('x3', 'a', '2026-12-07', 400), pay('x4', 'a', '2026-12-13', 100), pay('x5', 'a', '2026-12-14', 9000), pay('x6', 'b', T, 50), pay('x7', '', '2026-12-08', 30)] });
        const V = () => tdMoney(T).map(r => [r.name, r.has, r.avail, r.late, r.day.sum, r.day.short, r.next.short, r.week.sum, r.week.short]);
        eq('гроші: залишки + ліміт, прострочене, наростаючим, без залишку нестачі немає', V(), [['ФА', true, 1500, 700, 1200, 0, 100, 1700, 200], ['ФБ', false, 0, 0, 50, 0, 0, 50, 0], ['Спільні', false, 0, 0, 0, 0, 0, 30, 0]]);
        eq('гроші: справа про нестачу на завтра', tdMoneyRows(T).map(x => [x.lvl, x.d, /ФА 100,00/.test(x.t)]), [[0, '2026-12-07', true]]);
        const x = payables().find(v => v.ref.id === 'x2'); D.bankPays = { [bankPayId(x)]: { at: 1 } }; eq('гроші: відправлене в банк — у резерві, а не двічі', V()[0], ['ФА', true, 1000, 700, 700, 0, 100, 1200, 200]);
        eq('гроші: текст на завтрашній ранок', tdMoneyTxt('2026-12-07').split('\n').slice(0, 2).map(s => s.replace(/[\u00a0\u202f]/g, ' ')), ['ФА: доступно 1 000,00 грн (залишок 1 200,00, ліміт 300,00, резерв 500,00)', '– до оплати сьогодні 1 100,00 грн (прострочено 700,00 грн), не вистачає 100,00 грн']);
        if(typeof tgApply === 'function'){ const G = (L, n) => { const p = tdMvPick(L.map(sum => ({ sum })), n); return [p.L.map(v => v.sum).join(), p.rest]; }; // build 492
          eq('перенести: найменший достатній; замало одного — від найбільших; решта нестачі', [G([700, 400, 60], 100), G([700, 400, 60], 1000), G([50, 60], 200)], [['400', 0], ['700,400', 0], ['60,50', 90]]);
          D.bankPays = {}; D.expTypes = [{ id: 'et', cat: 'tax', name: 'Податок', fopId: 'a' }]; D.payments[0].expTypeId = 'et'; const R7 = tdMoney('2026-12-07').find(r => r.fid === 'a'); eq('перенести: податок не пропонується', tdMvCand(R7, '2026-12-07').map(v => v.name), ['x2', 'x3']); D.expTypes = []; delete D.payments[0].expTypeId;
          tdMove('a', 0); eq('перенести: кнопка ставить наступний понеділок і нестачі вже немає', [D.payments.find(v => v.id === 'x3').planDate, tdMoney(T)[0].next.short], ['2026-12-14', 0]);
          D.payments.find(v => v.id === 'x3').planDate = '2026-12-07'; D.balances = { 'a|П': { sum: 1000, at: 1000 }, 'a|Р': { sum: 200, at: 1, api: '2026-12-06T12:00:00' } }; D.suppliers = [{ id: 's1', name: 'Дім' }];
          D.invoices = [inv('g1', '2026-12-05', 100, 0), inv('g2', '2026-12-05', 40, 0), inv('g3', '2026-12-05', 0, 30)]; EVB.L = [e('own:7', T, 'own')]; const kR = EVB.ref; EVB.ref = D; D.todo = {}; let A = tdDigest().filter(v => v.k === 'a');
          const it = t => A.find(v => v.t.startsWith(t)), tap = (v, st, bank, at = '2026-12-06T10:00:00') => ({ key: v.key, kind: v.kind, t: v.t, st, bank, at, ms: 5000 });
          eq('кнопки: платежі, група накладних і подія; без сум інших ФОП', [it('Дім').t.replace(/[\u00a0\u202f]/g, ' '), it('x2').kind, it('x2').b, it('own:7').key], ['Дім, 110,00 грн (ФА)', 'p', 'ПРН', JSON.stringify({ e: 'own:7@' + T })]);
          D.todo.tgAnon = 1; eq('кнопки: без отримувачів', tdDigest().some(v => /Дім|x2/.test(JSON.stringify([v.k === 'a' ? v.t : '', v.j || '']))), false); delete D.todo.tgAnon;
          const tx2 = tap(it('x2'), 'paid', 'П'), tG = tap(it('Дім'), 'paid', 'П'), tx3 = tap(it('x3'), 'paid', 'Р'); tgApply([tx2, tG, tx3, tap(it('own:7'), 'done')]);
          const pp = id => { const v = D.payments.find(o => o.id === id); return [v.paid, v.paidDate, v.payBank].join(); };
          eq('натиснуте: оплачено датою натискання, обидві оплати віднято, новіший залишок банку не змінено', [pp('x2'), pp('x3'), D.invoices.map(v => +!!v.paid).join(''), D.balances['a|П'].sum, D.balances['a|Р'].sum, D.evDone['own:7@' + T]], ['true,2026-12-06,П', 'true,2026-12-06,Р', '111', 390, 200, T]);
          tgApply([tx2, tG, tx3]); eq('натиснуте вдруге: нічого не змінилось', [D.balances['a|П'].sum, (D.events || []).length], [390, 0]);
          tgApply([Object.assign({}, tx2, { t: 'Зникле', key: JSON.stringify({ r: ['нема'], s: 5, f: 'a' }) }), Object.assign({}, tx2, { t: 'Інша сума', key: JSON.stringify({ r: ['x4'], s: 99, f: 'a' }) })]); eq('натиснуте для зміненого платежу: справа «Перевірити», чужа сума не оплачується', [D.events.length, pp('x4').startsWith('true')], [2, false]);
          const v4 = tdDigest().find(v => v.k === 'a' && v.t.startsWith('x4')); D.payments.find(v => v.id === 'x4').planDate = T; tgApply([tap(tdDigest().find(v => v.k === 'a' && v.t.startsWith('x4')), 'snz')]);
          eq('«Завтра»: платіж не в списку до завтра, дата не змінилась', [tdPays([], T, []).some(o => o.pays.some(v => v.ref.id === 'x4')), tdPays([], '2026-12-07', []).some(o => o.pays.some(v => v.ref.id === 'x4')), tdDigest().find(v => v.k === 'a' && v.t.startsWith('x4')).f, D.payments.find(v => v.id === 'x4').planDate], [false, true, '2026-12-07', T]);
          D.points = [{ id: 'k', name: 'Sloyka', ownerFopId: 'a' }, { id: 'o', name: 'Інтернет-магазин', ownerFopId: 'a' }, { id: 'n', name: 'Склад', ownerFopId: 'a' }]; D.posterMap = { 'p2:1': 'k', 3: 'k', 4: '_new' }; D.motiv = { set: {}, m: { 'k|2026-12': { plan: 1200, rows: {} }, 'o|2026-12': { planR: 3100, rows: {} } } };
          eq('вечірній звіт: точки, каси, план на день', tdEveItems(T)[0].j.map(v => [v.n, v.sp.map(o => o.join(':')).sort().join(), v.plan, v.cig, v.z9]), [['Sloyka', ':3,p2:1', 1200, false, false], ['Інтернет-магазин', '', 100, false, true]]); EVB.ref = kR; } }
      S.data = keep; EVB.L = kL; window.save = sv; }
    if(typeof cardPer === 'function'){ const keep = S.data; const vz = { id: 'v', cat: 'tax', fopId: 'a', name: 'ФОП (ВЗ - 01.07.26-31.12.26)', monthly: true, sum: 864.7, planDay: 15 }, ep = { id: 'e', cat: 'tax', fopId: 'a', name: 'ФОП (Єдиний податок)', monthly: true, sum: 1729.4, planDay: 15 };
      const mk = (k, o) => S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'ФА', tax: '2' }], expTypes: [{ ...vz, planDate: k + '-15' }, { ...ep, planDate: k + '-15' }], payments: [{ id: 'p1', expTypeId: 'v', cat: 'tax', fopId: 'a', date: '2026-11-15', sum: 864.7, paid: true }, { id: 'p2', expTypeId: 'e', cat: 'tax', fopId: 'a', date: '2026-11-15', sum: 1729.4, paid: true }] }, o || {});
      const due = () => S.data.expTypes.map(t => (expDue(t) || {}).sum || 0);
      mk('2026-12'); const d26 = due(); mk('2027-01'); const d27 = due(); S.data.expTypes[1].sum = 1800; const own = due();
      eq('ЄП/ВЗ: торішня законна сума в картці з січня рахується від нової мінімалки, своя — ні', [d26, d27, own], [[864.7, 1729.4], [954.6, 1909.2], [954.6, 1800]]);
      mk('2027-01'); const T = S.data.expTypes; const ev = []; const run = () => { ev.length = 0; taxEvents((d, t) => { if(/IBAN/.test(t)) ev.push(d); }, '2026-12-20', '2027-01-31'); return ev.length; };
      const r = [cardExpired(T[0], '2026-12-31'), cardExpired(T[0], '2027-01-01'), run()]; T.push({ id: 'n', cat: 'tax', fopId: 'a', name: 'ФОП (ВЗ - 01.01.27-31.12.27)', monthly: true, sum: '', planDate: '2027-01-15' });
      eq('строк рахунку в назві картки: позначка, подія, перехід на нову картку', [...r, due(), run()], ['', '2026-12-31', 1, [0, 1909.2, 954.6], 0]);
      T.push({ id: 'w0', cat: 'tax', fopId: 'a', name: 'Працівники (ВЗ - 01.07.26-31.12.26)', iban: 'x' }, { id: 'w1', cat: 'tax', fopId: 'a', name: 'Працівники (ВЗ)', iban: 'y' }); const w = payrollTaxCard('a', 'ВЗ', '2027-01-15').id; T.push({ id: 'w2', cat: 'tax', fopId: 'a', name: 'Працівники (ВЗ - 01.01.27-31.12.27)' });
      eq('податок із зарплати йде на картку, рахунок якої діє', [w, payrollTaxCard('a', 'ВЗ', '2026-12-31').id, payrollTaxCard('a', 'ВЗ', '2027-01-15').id], ['w0', 'w0', 'w2']); S.data = keep; }
    if(typeof autoAkcPay === 'function'){ const keep = S.data; const C = { 'a|2026-11-05': [{ n: 'Пиво', g: 'Пиво', s: 2100, gr: 'Г' }] };
      const mk = o => S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'ФА', tax: '1' }], expTypes: [{ id: 'tK', cat: 'tax', fopId: 'a', name: 'ФОП (Акцизний збір)', monthly: true, sum: '', comment: 'Акцизний податок за _____' }], payments: [], kvvChecks: JSON.parse(JSON.stringify(C)) }, o);
      const L = () => payList().map(p => [p.id, p.sum, !!p.paid]); mk(); const az = akcData(S.data.fops[0], '2026-11').azT;
      autoAkcPay(); const p = payList()[0]; eq('АЗ: платіж ставиться сам, один раз, з місяцем звіту в призначенні', [az, autoAkcPay(), L(), payTaxPeriod(p, S.data.expTypes[0]), payables().map(x => x.purpose)], [100, false, [['akc-a-2026-11', 100, false]], '2026-11', ['Акцизний податок за 11/2026']]);
      S.data.kvvChecks['a|2026-11-05'][0].s = 4200; autoAkcPay(); eq('АЗ: неоплачена сума йде за звітом', p.sum, 200);
      p.sum = 150; autoAkcPay(); eq('АЗ: змінену вручну суму не чіпає', p.sum, 150);
      p.sum = 200; p.paid = true; S.data.kvvChecks['a|2026-11-05'][0].s = 6300; eq('АЗ: оплачене не змінює і не дублює', [autoAkcPay(), L()], [false, [['akc-a-2026-11', 200, true]]]);
      mk(); autoAkcPay(); akcDelMark(payList()[0]); S.data.payments = []; eq('АЗ: видалений платіж не повертається', [autoAkcPay(), L()], [false, []]);
      mk({ payments: [{ id: 'm', expTypeId: 'tK', cat: 'tax', fopId: 'a', date: '2026-12-10', sum: 100, paid: true }] }); eq('АЗ: внесений вручну не дублюється', [autoAkcPay(), L().length], [false, 1]);
      mk(); S.data.expTypes[0].carry = { k: '2026-12', sum: -130 }; autoAkcPay(); eq('АЗ: переплата зменшує платіж, решта — на наступний місяць', [L(), S.data.expTypes[0].carry], [[['akc-a-2026-11', 0, false]], { k: '2027-01', sum: -30 }]);
      S.data = keep; }
    return R; });
  let bad = 0; unit.forEach(u => { if(!u.ok){ bad++; console.log('✗', u.nm, 'отримано', JSON.stringify(u.a), 'очікувалось', JSON.stringify(u.e)); } });
  console.log(`Синтетичні: ${unit.length - bad} з ${unit.length} OK`);
  /* ---------- 2. золотий зразок ---------- */
  if(zip){
    const buf = fs.readFileSync(zip).toString('base64');
    const out = await p.evaluate(async ([b64, from, to]) => {
      const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const files = await readZip(bin.buffer);
      const get = n => files['data/' + n] ?? files[n] ?? null; S.data = Object.assign(emptyData(), filesToData(get));
      const months = []; let [y, m] = from.split('-').map(Number); while(`${y}-${String(m).padStart(2, '0')}` <= to){ months.push(`${y}-${String(m).padStart(2, '0')}`); if(++m > 12){ m = 1; y++; } }
      const clean = v => { if(v == null) return v; if(typeof v === 'number') return Math.round(v * 100) / 100; if(typeof v === 'string') return v.length > 300 || /^\s*</.test(v) ? undefined : v;
        if(typeof v === 'function') return undefined; if(Array.isArray(v)) return v.map(clean); if(typeof v === 'object'){ const o = {}; Object.keys(v).sort().forEach(k => { const c = clean(v[k]); if(c !== undefined) o[k] = c; }); return o; } return v; };
      const G = {}; const put = (k, f) => { try { G[k] = clean(f()); } catch(e){ G[k] = 'ПОМИЛКА: ' + e.message; } };
      const F = S.data.fops || [], P = S.data.points || [];
      months.forEach(k => {
        F.forEach(f => {
          P.filter(pt => pt.ownerFopId === f.id || !pt.ownerFopId).forEach(pt => put(`Накладні в Книзі|${f.id}|${pt.id}|${k}`, () => bookRows(f.id, pt.id, k)));
          put(`ПДВ КВВ|${f.id}|${k}`, () => { const r = krpVat(f.id, k); return r && { To: r.To, Ti: r.Ti, mode: r.mode, obl: r.obl, cred: r.cred, neg: r.neg, res: r.res, base: r.base }; });
          put(`Акциз|${f.id}|${k}`, () => akcData(f, k));
          put(`Книга ОДВ гр.9|${f.id}|${k}`, () => kvvOdvTax(f, k));
          put(`Відомість|${f.id}|${k}`, () => { const d = payrollData(f, k); return d && (d.rows || d.R || d); });
        });
        (typeof kvvFops === 'function' ? kvvFops() : []).forEach(f => {
          put(`КВВ місяць|${f.id}|${k}`, () => kvvMonth(f.id, k));
          put(`Книга ОДВ КВВ|${f.id}|${k}`, () => kvvOdvMonth(f.id, k));
          put(`Звіт комісіонера|${f.id}|${k}`, () => kvvAgentData(f.id, k));
          put(`ПН КВВ|${f.id}|${k}`, () => kvvPnData(f.id, k));
          put(`Податки з/п КВВ|${f.id}|${k}`, () => kvvTaxCheck(f, k));
        });
        (typeof incFops === 'function' ? incFops() : []).forEach(f => put(`Журнал продаж КАІ|${f.id}|${k}`, () => { const D = incSalesData(f, k); return {T: D.T, zk: D.tot('zk'), zc: D.tot('zc'), rows: D.rows.map(r => [r.date, r.g21, r.zc, r.zk, r.g3, r.g2, r.g7])}; }));
        put(`Контрольні звірки|${k}`, () => reconRun(k).map(r => [r.fop ? r.fop.id : '', r.t, r.a, r.b, r.d, r.st]));
        P.forEach(pt => { put(`Рентабельність|${pt.id}|${k}`, () => prMonth(pt, k)); put(`Обігові|${pt.id}|${k}`, () => { const s = obSeries(pt, k); return s && s[s.length - 1]; }); });
      });
      [...new Set(months.map(k => k.slice(0, 4)))].forEach(yy => F.forEach(f => { put(`Ліміт 2 гр.|${f.id}|${yy}`, () => incLimitInfo(f.id, Number(yy))); put(`Книга доходів КАІ|${f.id}|${yy}`, () => incYear(f.id, yy)); if(typeof incDeclData === 'function' && fopTax(f) === '2') put(`Річна декларація ЄП|${f.id}|${yy}`, () => { const X = incDeclData(f, yy); return {r9: X.r9, r03: X.r03, r04: X.r04, r21: X.r21, r22: X.r22, ep: X.ep, pEp: X.pEp, vz: X.vz, pVz: X.pVz, pEsv: X.pEsv, due: X.due}; }); }));
      return G; }, [buf, FROM, TO]);
    const n = Object.keys(out).length, perr = Object.entries(out).filter(([, v]) => typeof v === 'string' && v.startsWith('ПОМИЛКА'));
    if(UPD || !fs.existsSync(gold)){ fs.writeFileSync(gold, JSON.stringify(out)); console.log(`Зразок записано: ${n} розрахунків → ${gold}`); }
    else { const G = JSON.parse(fs.readFileSync(gold, 'utf8')); let d = 0;
      for(const k of new Set([...Object.keys(G), ...Object.keys(out)])){ const a = JSON.stringify(G[k]), c = JSON.stringify(out[k]); if(a !== c){ d++; if(d <= 25) console.log('✗', k, '\n   було:', (a || '—').slice(0, 300), '\n   стало:', (c || '—').slice(0, 300)); } }
      console.log(`Золотий зразок: ${n - d} з ${n} без змін${d ? `, ЗМІНЕНО ${d}` : ''}`); bad += d; }
    perr.slice(0, 10).forEach(([k, v]) => console.log('!', k, v)); }
  errs.forEach(e => console.log('pageerror:', e)); await b.close(); process.exit(bad ? 1 : 0);
})();
