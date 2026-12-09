// «Утилізовано» (9119 build 71): скасування, акт списання, «Опрацьовано» (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
(async()=>{
 const mk = (id, no, ttn, extra) => Object.assign({id, no, date: day(-12), customerId:'c1', ttn, courier:'Нова Пошта', phone:'0505558052', platform:'Prom', items:[{name:'Товар', art:'A1', unit:'шт', qty:2, price:500}], invDate:'', payDate:'', shipDate: day(-11), cancel:false}, extra||{});
 const n9 = [ mk('prom-101', 1, '59000000000001', {promId:'101'}), mk('n2', 2, '59000000000002', {platform:'Rozetka', rzId:'202', payDate: day(-12)}) ];
 const sup = [{id:'s1', no:1, date: day(-30), supplierId:'', items:[{name:'Товар', art:'A1', unit:'шт', qty:10, price:200}]}];
 const items = { '59000000000001': {c:103, s:'Відмова одержувача', ur:'Відмова від отримання', cod: 1000}, '59000000000002': {c:7, s:'Прибув у відділення', ad: day(-9)} };
 const rows = [ {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Іваненко Петро', phone:'0505558052', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Товар', unit:'шт'}]}), hash:'s3'},
   {owner:A, app:'z9119-np', key:'НП/статуси', body: JSON.stringify({type:'z9119-np', ts: Date.now(), at: new Date().toISOString().slice(0,19), err:null, items}), hash:'np1', ts: Date.now()} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch(); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('console', m => { if(m.type()==='error') console.log('CONSOLE', m.text().slice(0,200)); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 const stock = () => p.evaluate(() => (stockRows().find(r=>r.art==='A1')||{}).bal);
 console.log('stock before', await stock());
 await p.evaluate(() => { S.tab = 'n9np'; render(); }); await sleep(500);
 console.log('util buttons:', await p.evaluate(() => document.querySelectorAll('table.npu [data-util]').length));
 await p.click('tr[data-id="prom-101"] [data-util]'); await sleep(400);
 console.log('dlg:', (await p.textContent('#dlgForm')).replace(/\s+/g,' ').slice(0, 900));
 await p.screenshot({ path: '/tmp/s/util-dlg.png' });
 await p.click('#utOk'); await sleep(600);
 console.log('order:', await p.evaluate(() => { const o = orderBy('prom-101'); return JSON.stringify({cancel:o.cancel, reason:o.reason, npDone:o.npDone, util:!!o.util}); }));
 console.log('wo:', await p.evaluate(() => JSON.stringify(S.data.n9wo)));
 console.log('stock after', await stock(), 'promReason', await p.evaluate(() => promReason(orderBy('prom-101').reason)), 'promNeed', await p.evaluate(() => promNeed(Object.assign({}, orderBy('prom-101'), {mkSt:{st:'received'}}))));
 console.log('npu rows now:', await p.evaluate(() => document.querySelectorAll('table.npu tbody tr').length));
 // картка: оплачене замовлення Rozetka
 await p.evaluate(() => orderDialog(orderBy('n2'))); await sleep(400);
 console.log('card has oUtil:', await p.evaluate(() => !!document.getElementById('oUtil')));
 await p.click('#oUtil'); await sleep(400);
 console.log('dlg2 warn:', await p.evaluate(() => [...document.querySelectorAll('#dlgForm .warn, #dlgForm p.hint')].map(x=>x.textContent).join(' | ')));
 await p.click('#utOk'); await sleep(800);
 console.log('card after:', await p.evaluate(() => (document.querySelector('#dlgForm')||{}).textContent.includes('Утилізовано Новою поштою')), 'oUtil gone', await p.evaluate(() => !document.getElementById('oUtil')));
 await p.screenshot({ path: '/tmp/s/util-card.png' });
 await p.click('#oUtilWo'); await sleep(400); console.log('wo dialog:', await p.evaluate(() => document.querySelector('#dlgForm h3').textContent));
 console.log('stock end', await stock(), 'wo count', await p.evaluate(() => S.data.n9wo.length));
 await br.close(); process.exit(0);
})();
