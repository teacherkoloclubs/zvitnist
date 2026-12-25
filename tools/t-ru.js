// 9119 build 133: перевірка на російську мову — список, заміна, поля, друк, імпорт з Prom (node tools/mock.js <сайт> 8787; node tools/t-ru.js [тека для знімків])
const { chromium } = require('playwright'); const assert = require('assert'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '';
(async () => {
 const it = (name, art) => ({ name, art, unit: 'шт', qty: 1, price: 100 }), RU = 'Картридж для удаления железа (A1)', put = (key, o) => ({ owner: A, app: 'z9119', key, body: JSON.stringify(o), hash: key });
 const O = (id, no, x) => Object.assign({ id, no, date: '2026-12-24', customerId: 'c1', platform: 'Prom', city: 'Київ', items: [it(RU, 'A1')], invDate: '', payDate: '', shipDate: '', cancel: false }, x);
 await fetch(BASE + '__seed', { method: 'POST', body: JSON.stringify([
  put('Замовлення 9119/замовлення-9119.json', { n9orders: [O('o1', 1), O('o2', 2, { shipDate: '2026-12-24' }), O('o3', 3, { shipDate: '2026-12-24', cb: { st: 'done' } })], n9cret: [], n9supplies: [{ id: 's1', no: '5', date: '2026-12-20', supplierId: 'v1', items: [it(RU, 'A1')] }], n9returns: [], n9wo: [], seller9: { name: 'ФОП Тест' } }),
  put('Товари/товари.json', { products: [{ id: 'p1', art: 'A1', name: RU, unit: 'шт' }, { id: 'p2', art: 'A2', name: 'Шланг садовий для води', unit: 'шт' }, { id: 'p3', art: 'A3', name: 'Щётка бренд Ёлка', unit: 'шт' }] }),
  put('Покупці/покупці.json', { customers: [{ id: 'c1', name: 'Петренко Іван', phone: '+38 050 111 2233', city: 'Киев', fop: 'kai' }] }), put('Постачання/надходження-і-повернення.json', { suppliers: [{ id: 'v1', name: 'ТОВ "Зразок"' }], supplies: [], returns: [] }) ]) });
 const br = await chromium.launch(), p = await (await br.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 })).newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { errs.push('dialog ' + d.message()); d.accept(); });
 const shot = n => OUT ? p.screenshot({ path: OUT + '/' + n + '.png' }) : null, ev = (f, a) => p.evaluate(f, a), nm = id => ev(id => S.data.n9orders.find(o => o.id === id).items[0].name, id);
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 // словник і винятки
 const W = t => ev(t => ruWords(t), t);
 for(const t of ['Шланг для води 5 с 10 м', 'Клапан 1/2| С', 'Кип\'ятильник 2 кВт уже в наявності', 'Нового врожая чая', 'працюю друкую', 'Іній, станція, приємний']) assert.deepEqual(await W(t), [], t);
 assert.deepEqual(await W('Опора и крепёж с планкой'), ['и', 'крепёж', 'с', 'планкой']); assert.equal(await ev(() => ruSug('Щетка с гибкой ручкой для горячей воды, стальной').t), 'Щітка з гнучкою ручкою для гарячої води, сталевий');
 // попередження перед друком
 await ev(() => { S.tab = 'n9orders'; render(); openDoc({ title: 'Рахунок', build: () => invoiceHtml(S.data.n9orders[0]) }); }); assert((await p.textContent('#pfRu')).includes('удаления')); await shot('ru-print'); await p.click('#pfRuGo');
 // список
 assert.equal(await p.locator('tr[data-n]').count(), 2); assert.equal(await p.locator('tr[data-f]').count(), 1); await shot('ru-list');
 assert.equal(await p.locator('tr[data-n]', { hasText: 'Щётка' }).locator('[data-ck]').isChecked(), false);
 await p.click('tr[data-f] [data-fx]'); assert.equal(await ev(() => S.data.customers[0].city), 'Київ');
 await p.click('#ruDo'); await sleep(300); const UA = 'Картридж для видалення заліза (A1)';
 assert.equal(await ev(() => S.data.products[0].name), UA); assert.equal(await nm('o1'), UA); assert.equal(await ev(() => S.data.n9supplies[0].items[0].name), UA); assert.equal(await nm('o2'), RU); assert.equal(await nm('o3'), RU);
 await p.check('#ruShip'); await sleep(200); await p.locator('tr[data-n]', { hasText: 'Картридж' }).waitFor(); await p.click('#ruDo'); await sleep(300); assert.equal(await nm('o2'), UA); assert.equal(await nm('o3'), RU);
 // Prom і далі передає російську назву без артикула: той самий товар
 assert.deepEqual(await ev(n => { const m = [], p = promProd(S.data, { n, q: 1, pr: 5 }, m, 'Prom'); return [p.id, p.name, m.length, S.data.products.length]; }, 'Картридж для удаления железа'), ['p1', UA, 0, 3]);
 // «Не російська»
 await p.locator('tr[data-n]', { hasText: 'Щётка' }).locator('[data-no]').click(); for(const c of await p.locator('#dlgForm [data-w]').all()) await c.check(); await p.click('#rnS'); await sleep(300); assert.equal(await p.locator('tr[data-n]').count(), 0); assert.equal(await ev(() => ruCount()), 0);
 // поля у вікні: підсвічування, «Українською», збереження не блокується
 await ev(() => productDialog(S.data.products[1])); await p.fill('#pN', 'Лента белая'); assert((await p.textContent('#ruBar')).includes('Лента')); await shot('ru-dlg'); await p.click('#ruBar button'); assert.equal(await p.inputValue('#pN'), 'Стрічка біла'); assert.equal(await p.locator('#ruBar').count(), 0); await p.click('#pC');
 await ev(() => { S.tab = 'n9orders'; render(); orderDialog(S.data.n9orders[2]); }); await sleep(200); assert.equal(await p.locator('#ruBar').count(), 1); await shot('ru-order');
 await ev(() => closeDlg()); await p.setViewportSize({ width: 390, height: 800 }); await ev(() => { S.data.ruOk = {}; S.tab = 'rucheck'; render(); }); await sleep(400); await shot('ru-phone');
 assert.deepEqual(errs, []); console.log('t-ru: усе гаразд'); await br.close(); })().catch(e => { console.error('ПОМИЛКА', e.message); process.exit(1); });
