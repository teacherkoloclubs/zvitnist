// 9119 build 136: відбір за маржинальністю і Brain через API (node tools/mock.js <сайт> 8787; node tools/t-brain.js [тека для знімків]). Дані вигадані. Потрібен чистий mock.
const { chromium } = require('playwright'), assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), XLSX = require('../lib/xlsx-0.20.3/xlsx.full.min.js');
const BASE = process.env.BASE || 'http://localhost:8787/', A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '', sleep = ms => new Promise(r => setTimeout(r, ms));
const put = (app, key, o) => ({ owner: A, app, key, body: JSON.stringify(o), hash: 'h' + Math.random() }), seed = L => fetch(BASE + '__seed', { method: 'POST', body: JSON.stringify(L) });
const row = (c, n, buy, rrp, g, id) => [c, n, buy, rrp, 2, g, 'Vinga', id].join('\t');
const P1 = [row('U1', 'Кабель USB Vinga 1 м', 100, 200, 'Кабелі', 11), row('U2', 'Мишка Vinga', 180, 200, 'Мишки', 12), row('U3', 'Антивірус Щит', 100, 900, 'Антивіруси', 13), row('U4', 'Кабель дешевий Vinga', 10, 30, 'Кабелі', 14), row('U5', 'Флешка на Prom', 190, 200, 'Флешки', 15)];
(async () => {
  await seed([put('z9119', 'Товари/товари.json', { products: [] }), put('z9119', 'Постачання/надходження-і-повернення.json', { suppliers: [{ id: 'vb', name: 'Магазин Brain' }], supplies: [], returns: [] })]);
  const br = await chromium.launch(), ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 }), p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { errs.push('dialog ' + d.message()); d.accept(); });
  const ev = (f, a) => p.evaluate(f, a), tab = t => ev(t => { S.tab = t; render(); }, t), shot = n => OUT ? p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true }) : null;
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(800);
  // налаштування: спершу SQL, далі логін, далі склад
  await tab('prsup'); await p.waitForSelector('#brSql'); assert.match(await p.textContent('.pr-st .now'), /Підготувати сервер/); await shot('br-sql'); await p.click('#brRe'); await p.waitForSelector('#brL'); await p.fill('#brL', 'me'); await p.fill('#brP', 'pw'); await p.click('#brOk'); await p.waitForSelector('#brT'); await p.selectOption('#brT', '7'); await p.click('#brOk'); await p.waitForSelector('#brGo'); assert.match(await p.textContent('.pr-st .now'), /Отримати прайс/); await shot('br-set');
  // U5 уже є на Prom: лишається попри малу маржу
  await ev(() => { prD().prPl.prom = { at: todayS(), rows: 'U5\tФлешка\t1\t\t\t\t200' }; save(); });
  await seed([put('z9119-brain', 'Brain/прайс', { at: '2026-12-25T08:00:00', n: 5, rows: P1.join('\n') })]); await ev(() => prBrPanel()); await p.click('#brGo'); await p.waitForFunction(() => prD().prRows.prbrain, null, { timeout: 40000 });
  const codes = () => ev(() => prRows('prbrain').filter(prLive).map(r => r.code).sort().join()), sup = () => ev(() => { const s = prBrSup(); return [s.supplierId, s.api, s.rule.src, s.sel.m, s.sel.g]; });
  assert.deepEqual(await sup(), ['vb', 'brain', 'rrp', 10, 50]); assert.equal(await codes(), 'U1,U5'); assert.equal(await ev(() => prCalc(prBrSup(), prRows('prbrain')[0]).price), 200); // ціна = роздрібна
  // інший поріг застосовується одразу
  await tab('prsup'); await p.click('[data-ru="prbrain"]'); await p.fill('#prsG', '0'); await shot('br-rule'); await p.click('#prOk'); await p.waitForFunction(() => prRows('prbrain').filter(prLive).length === 3); assert.equal(await codes(), 'U1,U4,U5');
  // картка: вміст замовлено за ProductID, приходить пізніше й не затирає заповнене
  await tab('prnew'); await p.click('[data-s="u1"]'); await p.click('[data-s="u4"]'); await p.click('#pnMk'); await sleep(1500); const ask = JSON.parse(fs.readFileSync('/tmp/mock-br.json')).filter(x => x[0] === 'zv_br_ask' && x[1].p_ids).pop(); assert.deepEqual(ask[1].p_ids.sort(), [11, 14]);
  await ev(() => { prD().prCards.u4.desc = 'Мій опис'; save(); }); const it = { t: '2026-12-25', p: ['https://i.test/1.jpg'], d: '<p>Опис від Brain</p>', a: [['Довжина', '', '1 м']], c: 'Китай' };
  await seed([put('z9119-brain', 'Brain/картки', { items: { U1: it, U4: it } })]); await p.waitForFunction(() => (prD().prCards.u1 || {}).desc, null, { timeout: 60000 });
  assert.deepEqual(await ev(() => { const c = prD().prCards; return [c.u1.pics, c.u1.desc, c.u1.country, c.u1.attrs.find(a => a[0] === 'Довжина'), c.u4.desc]; }), [['https://i.test/1.jpg'], '<p>Опис від Brain</p>', 'Китай', ['Довжина', '', '1 м'], 'Мій опис']); await shot('br-new');
  // після перезавантаження той самий прайс не накладається вдруге
  await ev(() => ZV_CLOUD.push && ZV_CLOUD.push()); await sleep(1500); const h = await ev(() => prBrSup().hist.length); await p.reload(); await p.waitForFunction(() => ZV_CLOUD.ready && prD().prSup.length); await sleep(3000); assert.equal(await ev(() => prBrSup().hist.length), h);
  // файл xlsx: той самий відбір у вікні завантаження
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Code', 'Vendor', 'Name', 'PriceUSD', 'PriceUAH', 'CategoryName', 'Available', 'RetailPrice'], ['F1', 'V', 'Товар вигідний', 2, 100, 'Г', 1, 200], ['F2', 'V', 'Товар невигідний', 2, 190, 'Г', 1, 200]]), 'S'); const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'br-')), 'p.xlsx'); fs.writeFileSync(f, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  await tab('prsup'); const [c] = await Promise.all([p.waitForEvent('filechooser'), p.click('#prNew')]); await c.setFiles(f); await p.waitForSelector('#puN'); await p.fill('#puN', 'Файл'); await p.fill('#pusM', '10'); await p.dispatchEvent('#pusM', 'change'); await p.waitForFunction(() => /з 2 товарів файлу взято 1/.test(document.getElementById('puR').textContent)); assert.equal(await p.locator('#puR tbody tr').count(), 1); await shot('br-up'); await p.click('#puOk'); await sleep(500);
  assert.deepEqual(await ev(() => { const s = prD().prSup.find(x => x.name === 'Файл'); return [prRows(s.id).map(r => r.code), s.rule.src, s.rule.d1]; }), [['F1'], 'rrp', 0]);
  assert.deepEqual(errs, []); await br.close(); console.log('t-brain: усе гаразд');
})().catch(e => { console.error(e); process.exit(1); });
