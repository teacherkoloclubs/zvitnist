// Rozetka: налаштування, створення замовлення, без дублів, оновлення ТТН/скасування (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const it = { '248888186': { id:'248888186', d:'2026-12-05T11:49', st:'1', sg:'1', stn:'Нове замовлення', fn:'Петро', ln:'Петренко', ph:'380501112233', city:'Київ', reg:'Київська обл.', dsv:'Нова Пошта', dsi:'5', br:'76', pay:'Оплата під час отримання товару', pt:'cash', sum:700, note:'Test',
   p:[{s:'A1', e:'12106', n:'Товар укр', q:2, pr:320, t:640}, {e:'777', n:'Новий товар (ZZ-9)', q:1, pr:60}] },
   '248888187': { id:'248888187', d:'2026-12-05T12:00', st:'12', sg:'3', fn:'X', ph:'380671112233', p:[{s:'A1', q:1, pr:320}] } };
 const body = JSON.stringify({ type:'z9119-rozetka', ts: Date.now(), at:'2026-12-06T15:00:00', start:'2026-12-01', err:null, items: it });
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Товар', unit:'шт'}]}), hash:'s3'},
   {owner:A, app:'z9119-rozetka', key:'Rozetka/замовлення', body, hash:'rz1'}]) });
 const br = await chromium.launch(); const p = await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => d.accept());
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 console.log('orders', JSON.stringify(await p.evaluate(() => S.data.n9orders.map(o => ({id:o.id, no:o.no, pl:o.platform, ph:o.phone, city:o.city, reg:o.region, cour:o.courier, br:o.branch, items:o.items.map(i=>i.art+'×'+i.qty+'@'+i.price), note:o.note, cu:o.customerId})))));
 console.log('cust', JSON.stringify(await p.evaluate(() => S.data.customers.map(c => [c.id, c.name, c.fop, c.phone]))));
 console.log('newprod', JSON.stringify(await p.evaluate(() => S.data.products.filter(x=>x.id!=='p1').map(x=>[x.id, x.art, x.name, x.note]))));
 // повтор: без дублів; потім ТТН і скасування
 console.log('again', await p.evaluate(() => z9ApplyRozetka(ZV_CLOUD.rozetka.data().items, '2026-12-01')), await p.evaluate(() => S.data.n9orders.length));
 await p.evaluate(() => { const it = JSON.parse(JSON.stringify(ZV_CLOUD.rozetka.data().items)); it['248888186'].ttn = '20450000000099'; z9ApplyRozetka(it, '2026-12-01'); it['248888186'].sg = '3'; z9ApplyRozetka(it, '2026-12-01'); });
 console.log('upd', JSON.stringify(await p.evaluate(() => { const o = S.data.n9orders[0]; return [o.ttn, o.cancel, o.reason, o.rzAuto]; })));
 // видалене не повертається
 await p.evaluate(() => { S.data.n9orders = []; z9ApplyRozetka(ZV_CLOUD.rozetka.data().items, '2026-12-01'); }); console.log('after delete', await p.evaluate(() => S.data.n9orders.length));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(800);
 console.log('btn', await p.evaluate(() => !!document.getElementById('oRz') && document.getElementById('oRzAt').textContent));
 await p.click('#oRz'); await sleep(1500); console.log('toast', await p.evaluate(() => (document.querySelector('.toast')||{}).textContent));
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1500);
 await p.fill('#rzApi', 'TOKEN'); await p.click('#rzSave'); await sleep(1500);
 console.log('settings', (await p.evaluate(() => document.getElementById('rzSet').innerText)).slice(0, 900));
 await p.screenshot({ path: '/tmp/sqlt/rz-settings.png', fullPage: false });
 await p.evaluate(() => { S.tab = 'help'; render(); }); await sleep(500);
 console.log('help', await p.evaluate(() => document.body.innerText.includes('Rozetka: замовлення з маркетплейсу')));
 await br.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
