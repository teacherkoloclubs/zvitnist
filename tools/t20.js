// Синхронізація стану Prom/Rozetka і чеки Checkbox, створені не з програми (9119 build 51) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
const today = new Date().toISOString().slice(0, 10);
(async()=>{
 const it = (name, qty, price) => ({ name, art: 'A1', unit: 'шт', qty, price });
 const n9 = [
   // 501: нове в Prom, далі в програмі вписують ТТН і відвантаження → Prom «Прийнято», ТТН у Prom
   { id:'prom-501', no:1, date:today, customerId:'c1', platform:'Prom', courier:'Нова Пошта', items:[it('Кабель', 2, 150)], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'501', src:'prom', mkSt:{st:'pending', t:'Новий'} },
   // 502: оплачено через Пром-оплату, потім скасовано в Prom → скасовується
   { id:'prom-502', no:2, date:today, customerId:'c1', platform:'Prom', courier:'Нова Пошта', items:[it('Кабель', 1, 100)], invDate:'', payDate:today, shipDate:'', cancel:false, promId:'502', src:'prom', promAuto:{pay:today} },
   // 503: самовивіз, у Prom «Виконано» → дата відвантаження
   { id:'prom-503', no:3, date:today, customerId:'c1', platform:'Prom', courier:'Самовивіз', items:[it('Кабель', 1, 120)], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'503', src:'prom' },
   // 504: відвантажено, у Prom скасовано → лише попередження
   { id:'prom-504', no:4, date:today, customerId:'c1', platform:'Prom', courier:'Нова Пошта', ttn:'20450000000001', items:[it('Кабель', 1, 130)], invDate:'', payDate:'', shipDate:today, cancel:false, promId:'504', src:'prom' },
   // 505: виконано в програмі (оплата + відвантаження), у Prom «Прийнято» → «Виконано»
   { id:'prom-505', no:5, date:today, customerId:'c1', platform:'Prom', courier:'Нова Пошта', ttn:'20450000000002', items:[it('Кабель', 1, 140)], invDate:'', payDate:today, shipDate:today, cancel:false, promId:'505', src:'prom', promAuto:{ttn:'20450000000002'} },
   // 999: скасовано в програмі, Prom відповідає помилкою
   { id:'prom-999', no:6, date:today, customerId:'c1', platform:'Prom', courier:'Нова Пошта', items:[it('Кабель', 1, 160)], invDate:'', payDate:'', shipDate:'', cancel:true, reason:'немає в наявності', promId:'999', src:'prom' },
   // 7: Rozetka, ТТН змінили в Rozetka (стара прийшла з Rozetka)
   { id:'rz-700', no:7, date:today, customerId:'c1', platform:'Rozetka', courier:'Нова Пошта', ttn:'20450000000003', items:[it('Кабель', 1, 170)], invDate:'', payDate:'', shipDate:'', cancel:false, rzId:'700', src:'rozetka', rzAuto:{ttn:'20450000000003'} },
   // 8, 9: телефонні замовлення без чеку: сума 333.50 (є чек у Checkbox) і 444.00 (чек з іншою сумою)
   { id:'t8', no:8, date:today, customerId:'c1', platform:'телефон', items:[it('Чай', 1, 333.5)], invDate:'', payDate:today, shipDate:'', cancel:false },
   { id:'t9', no:9, date:today, customerId:'c1', platform:'телефон', items:[it('Чай', 2, 222)], invDate:'', payDate:today, shipDate:'', cancel:false } ];
 const pr = { items: {
   501: { id:'501', d:today+'T10:00', st:'pending' }, 502: { id:'502', d:today+'T10:00', st:'canceled', stn:'Скасовано' }, 503: { id:'503', d:today+'T10:00', st:'delivered', m:today+'T12:00' },
   504: { id:'504', d:today+'T10:00', st:'canceled' }, 505: { id:'505', d:today+'T10:00', st:'received', ttn:'20450000000002' }, 999: { id:'999', d:today+'T10:00', st:'pending' } }, start: today, at: today+'T12:00:00' };
 const rz = { items: { 700: { id:'700', d:today+'T10:00', st:'4', sg:'1', stn:'Доставляється', ttn:'20450000000009' } }, start: today, at: today+'T12:00:00' };
 const cb = { items: {
   'aaaaaaaa-0000-4000-8000-000000000001': { t:'SELL', s:'DONE', fc:'FC-333', sr:3, cr:today+'T13:00', sum:33350, pay:[{t:'CASHLESS', l:'Prom оплата', v:33350}], g:[{n:'Чай', q:1000, s:33350}] },
   'aaaaaaaa-0000-4000-8000-000000000002': { t:'SELL', s:'DONE', fc:'FC-450', sr:4, cr:today+'T14:00', sum:45000, pay:[{t:'CASH', l:'Готівка', v:45000}], g:[{n:'Чай', q:2000, s:45000}] } } };
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([
   {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван Іванович', city:'Київ', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119-prom', key:'Prom/замовлення', body: JSON.stringify(pr), hash:'p1'},
   {owner:A, app:'z9119-rozetka', key:'Rozetka/замовлення', body: JSON.stringify(rz), hash:'r1'},
   {owner:A, app:'z9119-cb', key:'Checkbox/чеки', body: JSON.stringify(cb), hash:'c1'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 const O = id => p.evaluate(id => { const o = S.data.n9orders.find(x => x.id === id); return JSON.stringify({ c: o.cancel, r: o.reason, pay: o.payDate, ship: o.shipDate, ttn: o.ttn, mk: o.mkSt && (o.mkSt.t || o.mkSt.st), push: o.mkPush && (o.mkPush.want + ':' + o.mkPush.st), cb: o.cb && (o.cb.fc + ':' + o.cb.ext) }); }, id);
 for(const id of ['prom-501', 'prom-502', 'prom-503', 'prom-504', 'prom-505', 'prom-999', 'rz-700', 't8', 't9']) console.log(id, await O(id));
 // токен Prom є → статуси передаються
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1200);
 await p.fill('#promKey', 'tok'); await p.click('#promSave'); await sleep(2000);
 console.log('prom panel:', (await p.textContent('#promSet')).replace(/\s+/g, ' ').match(/Статуси з програми[^Ш]{0,80}/)?.[0]);
 await p.evaluate(() => z9MkSync()); await sleep(6000);
 console.log('prlog', JSON.stringify(await (await fetch(BASE + '__prlog')).json()));
 console.log('nplog', JSON.stringify(await (await fetch(BASE + '__nplog')).json()));
 for(const id of ['prom-505', 'prom-999']) console.log(id, await O(id));
 // 501: вписати ТТН і відвантаження в картці → «Прийнято» + ТТН у Prom
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 await p.click('tr[data-id="prom-501"]'); await sleep(400); await p.fill('#fTtn', '20450000000077'); await p.fill('#fShip', new Date().toISOString().slice(0, 10)); await p.click('#oSave'); await sleep(9000);
 console.log('prlog2', JSON.stringify(await (await fetch(BASE + '__prlog')).json()));
 console.log('nplog2', JSON.stringify(await (await fetch(BASE + '__nplog')).json()));
 console.log('prom-501', await O('prom-501'));
 await p.click('tr[data-id="prom-999"]'); await sleep(500);
 console.log('card 999:', (await p.textContent('#dlgForm')).replace(/\s+/g, ' ').match(/Стан у Prom[^·]{0,200}/)?.[0]);
 await p.screenshot({ path: OUT + '/mk-card.png' }); await p.click('#oCancel');
 const rows = await p.evaluate(() => [...document.querySelectorAll('tr[data-id] .np-b')].map(b => b.closest('tr').dataset.id + ' ' + b.textContent.trim()).join(' | '));
 console.log('badges:', rows);
 await p.screenshot({ path: OUT + '/mk-list.png' });
 // чек без замовлення: прив’язати вручну до № 9
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1800);
 console.log('cb free:', (await p.textContent('#cbSet')).replace(/\s+/g, ' ').match(/Чеки без замовлення.{0,160}/)?.[0]);
 await p.fill('#cbSet tr[data-r] [data-no]', '9'); await p.click('#cbSet tr[data-r] [data-bind]'); await sleep(800);
 console.log('t9', await O('t9'));
 // відв’язати чек у № 8
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500); await p.click('tr[data-id="t8"]'); await sleep(400);
 console.log('card t8:', (await p.textContent('#dlgForm')).replace(/\s+/g, ' ').match(/Фіскальний чек продажу.{0,170}/)?.[0]);
 await p.click('[data-cbun]'); await sleep(200); await p.click('[data-cbun]'); await sleep(800);
 console.log('t8 after unbind', await O('t8'));
 await p.evaluate(() => z9ApplyCbExt(ZV_CLOUD.cb.ext())); console.log('t8 after re-apply', await O('t8'));
 await br.close();
})().catch(e => { console.error(e); process.exit(1); });
