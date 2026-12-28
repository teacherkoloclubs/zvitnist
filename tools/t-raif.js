// «Райф» у «Плані оплат» (build 488): файл платежів iBank2UA для Raiffeisen Business Online
// node tools/t-raif.js zvitnist.html [папка для знімків]
const { chromium } = require('playwright'); const path = require('path'), fs = require('fs'); const [app, shots] = process.argv.slice(2);
(async()=>{
 const b = await chromium.launch({ args: ['--no-proxy-server'] }); const p = await b.newPage({ timezoneId: 'Europe/Kyiv', viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 });
 let bad = 0; const eq = (a, e, m) => { const g = JSON.stringify(a) === JSON.stringify(e); console.log((g ? 'OK  ' : 'FAIL') + ' ' + m + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(e))); if(!g) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.clock.install({ time: new Date('2026-12-28T14:03:05+02:00') }); await p.goto('file://' + path.resolve(app)); await p.waitForTimeout(500);
 await p.evaluate(() => { window.save = () => {}; window.payrollData = () => ({ rows: [] });
  const ib = (m, a) => { for(let i = 0; i < 100; i++){ const v = 'UA' + String(i).padStart(2,'0') + m + a.padStart(19,'0'); if(!ibanError(v)) return v; } }; window.IB = { me: ib('300335','26001234567'), s: ib('305299','26007233566'), tax: ib('899998','333189340099') };
  const inv = (id, s, sum, no) => ({ id, fopId: 'a', kind: 'накладна', date: '2026-12-22', entryDate: '2026-12-22', no, supplierId: s, sumIn: sum, sumOut: 0, payable: true, paid: false });
  S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'КАІ', name: 'ФОП Тест', tax: '2', code: '1234567899' }],
   suppliers: [{ id: 's1', name: 'Товариство з обмеженою відповідальністю "Ґанок’Є"', code: '31316718', iban: IB.s, fops: ['a'] }, { id: 's2', name: 'ТОВ "Без IBAN"', code: '', fops: ['a'] }],
   invoices: [inv('i1','s1',1234.5,'101'), inv('i2','s2',500,'7')],
   expTypes: [{ id: 't', cat: 'tax', fopId: 'a', name: 'Податок', monthly: false, supName: 'ГОЛОВНЕ УДКСУ У ЧЕРНІГІВСЬКІЙ ОБЛАСТІ', supCode: '31316718', iban: IB.tax }],
   payments: [{ id: 'p1', cat: 'tax', fopId: 'a', expTypeId: 't', name: 'Податок', date: '2026-12-28', sum: 455.66, paid: false, purpose: '1234567899;Сплата 30 11011000;;;; Військовий збір' }],
   balances: { 'a|Р': { sum: 9000, at: 1 } }, bankDb: { a: [{ id: 'x', bank: 'Р', iban: IB.me, d: '2026-12-01', s: 1, t: '' }] } }); S.tab = 'payplan'; render(); });
 const row = t => p.locator('table.pp-t tr', { hasText: t }).first(), open = async t => { await row(t).locator('[data-rf]').click(); await p.waitForTimeout(100); };
 eq(await p.locator('[data-ppcp]').count(), 0, 'кнопки «Копіювати» немає'); eq(await p.locator('[data-rf]').count(), 4, '«Райф» у кожному рядку');
 if(shots) await p.screenshot({ path: path.join(shots, 'raif-plan.png'), fullPage: true });
 await open('Без IBAN'); await p.click('#rfGo'); eq(/вкажіть IBAN/.test(await p.textContent('#rfMsg')), true, 'без реквізитів файл не створюється'); await p.click('#dCancel');
 await open('Ґанок'); eq(await p.inputValue('#rfNm'), 'ТОВ "Ґанок’Є"', 'назву скорочено'); eq((await p.inputValue('#rfPayer')).replace(/\s/g,''), await p.evaluate(() => IB.me), 'рахунок платника — з виписок');
 eq(await p.locator('[data-rfo]').evaluateAll(l => l.map(x => x.disabled)), [false, true, true], 'без IBAN додати не можна, податок — можна');
 await p.locator('[data-rfo]:not([disabled])').check(); if(shots) await p.screenshot({ path: path.join(shots, 'raif-dlg.png') });
 await p.evaluate(() => { const f = kvvDl; window.kvvDl = (b, n) => { window.DL = n; f(b, n); }; });
 const [d] = await Promise.all([p.waitForEvent('download'), p.click('#rfGo')]); const buf = fs.readFileSync(await d.path()), t = new TextDecoder('windows-1251').decode(buf); eq(/^Райффайзен КАІ 2026-12-28 1403\d\d\.txt$/.test(await p.evaluate(() => window.DL)), true, 'назва файлу');
 if(shots) fs.writeFileSync(path.join(shots, 'raif.txt'), buf);
 const [head, ...docs] = t.trimEnd().split('\r\n\r\n').map(x => x.split('\r\n')); const D = docs.map(x => Object.fromEntries(x.map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])));
 const I = await p.evaluate(() => IB); eq([head, D.length], [['Content-Type=doc/ua_payment'], 2], 'заголовок і два документи');
 eq([D[0].DATE_DOC, D[0].NUM_DOC.slice(0, 6), D[0].AMOUNT, D[0].CLN_OKPO, D[0].CLN_ACCOUNT, D[0].RCPT_NAME, D[0].RCPT_OKPO, D[0].RCPT_ACCOUNT, D[0].BP_ADD_INFO], ['28.12.2026', '281403', '1234.50', '1234567899', I.me, 'ТОВ "Ґанок’Є"', '31316718', I.s, ''], 'звичайний платіж'); eq(/№ 101/.test(D[0].PAYMENT_DETAILS), true, 'призначення з номером накладної');
 eq([D[1].NUM_DOC - D[0].NUM_DOC, D[1].AMOUNT, D[1].PAYMENT_DETAILS, D[1].BP_TAXCODE, D[0].BP_TAXCODE, D[1].BP_ADD_INFO], [1, '455.66', '', '101', '', '1234567899;Сплата 30 11011000;;;; Військовий збір'], 'бюджет: код виду сплати 101, текст у BP_ADD_INFO');
 eq(await p.evaluate(() => S.data.suppliers[0].name.length > 40), true, 'повна назва в картці не змінилась');
 await p.click('#dCancel'); eq(await p.locator('tr.pp-sent').count(), 2, 'рядки позначено'); eq(await p.evaluate(() => S._ppRes['a|Р'].sum), 1690.16, 'резерв Райффайзену');
 if(shots) await p.screenshot({ path: path.join(shots, 'raif-after.png'), fullPage: true });
 await p.evaluate(() => { window.ZV_CLOUD = { ready: true, bank: { pay: () => {}, data: () => ({ st: { a: { bal: { UA643052990000026001234567890: { b: 1 } } } } }) } }; const x = payables().find(q => /Без IBAN/.test(q.name)); bankPays()[bankPayId(x)] = { at: '2026-12-28', no: '1', sum: x.sum }; render(); });
 const css = (t, s, k) => row(t).locator(s).first().evaluate((e, k) => getComputedStyle(e)[k], k);
 eq([await css('Ґанок', '[data-rf]', 'backgroundColor'), await css('Ґанок', 'td', 'backgroundColor')], ['rgb(224, 176, 0)', 'rgb(253, 245, 211)'], '«✓ Райф» і рядок — жовті');
 eq([await css('Ґанок', '[data-p24]', 'borderTopColor'), await css('Без IBAN', '[data-p24]', 'backgroundColor'), await css('Без IBAN', 'td', 'backgroundColor')], ['rgb(46, 125, 50)', 'rgb(46, 125, 50)', 'rgb(230, 244, 232)'], '«Приват24»: зелена межа, створений — зелений');
 eq(await p.evaluate(() => [...document.querySelectorAll('.pp-act')].every(t => t.lastElementChild.getBoundingClientRect().right <= t.getBoundingClientRect().right + 1)), true, 'кнопки не виходять за колонку');
 if(shots) await p.locator('table.pp-t').first().screenshot({ path: path.join(shots, 'raif-colors.png') });
 await p.evaluate(() => { const x = payables().find(q => /Без IBAN/.test(q.name)); delete bankPays()[bankPayId(x)]; render(); });
 await open('Ґанок'); eq(/уже записано у файл/.test(await p.textContent('#dlg')), true, 'повторно — попередження'); eq(await p.locator('#rfTaxL').isVisible(), false, 'звичайний платіж — без коду виду сплати'); await p.click('#rfUnres'); eq(await p.locator('tr.pp-sent').count(), 1, '«Зняти з резерву»');
 await open('Податок');
 eq([await p.locator('#rfTaxL').isVisible(), await p.inputValue('#rfTax')], [true, '101'], 'податок — поле з кодом 101'); if(shots) await p.screenshot({ path: path.join(shots, 'raif-tax.png') });
 await p.fill('#rfTax', ''); await p.click('#rfGo'); eq(/код виду сплати/.test(await p.textContent('#rfMsg')), true, 'без коду файл не створюється');
 await b.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'усе гаразд'); process.exit(bad ? 1 : 0);
})();
