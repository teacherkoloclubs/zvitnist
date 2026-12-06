// Нова пошта: ключ, «Оновити статуси», статуси в списку й картці, автоматичні дати (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const orders = [ {id:'o1', no:1, date:'2026-12-01', customerId:'', ttn:'20451345445558', phone:'505558052', items:[{name:'Товар', art:'A1', qty:1, price:1200}], invDate:'', payDate:'', shipDate:'', cancel:false},
   {id:'o2', no:2, date:'2026-12-02', customerId:'', ttn:'20451345445559', items:[{name:'Товар', art:'A1', qty:1, price:530}], invDate:'', payDate:'', shipDate:'2026-12-02', cancel:false} ];
 const n9 = [ {id:'n1', no:1, date:'2026-12-03', customerId:'', ttn:'59000000000001', items:[{name:'Товар', art:'A1', qty:1, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false},
   {id:'n2', no:2, date:'2026-12-03', customerId:'', ttn:'59000000000002', items:[{name:'Товар', art:'A1', qty:1, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false} ];
 const rows = [ {owner:A, app:'z9119', key:'Замовлення/замовлення.json', body: JSON.stringify({orders}), hash:'s1'},
   {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Товар', unit:'шт'}]}), hash:'s3'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch(); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('dialog', d.message().slice(0,150)); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD), 'orders', await p.evaluate(() => S.data.orders.length + '/' + S.data.n9orders.length));
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1500);
 console.log('settings:', (await p.textContent('#npSet')).replace(/\s+/g,' ').slice(0, 400));
 await p.fill('#npKey', 'abc'); await p.click('#npSave'); await sleep(1500);
 console.log('after key:', (await p.textContent('#npSet')).replace(/\s+/g,' ').slice(300, 600));
 await p.evaluate(() => { S.tab = 'orders'; render(); }); await sleep(500);
 console.log('toolbar:', await p.textContent('#oNpAt'));
 await p.click('#oNp'); await sleep(7000);
 console.log('toast:', await p.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')));
 console.log('orders:', JSON.stringify(await p.evaluate(() => S.data.orders.map(o => [o.no, o.payDate, o.shipDate, orderState(o).t, o.npAuto]))));
 console.log('badges:', await p.$$eval('.np-b', a => a.map(x => x.textContent).join(' | ')));
 await p.screenshot({ path: 'np-list.png' });
 await p.click('tr[data-id="o1"]'); await sleep(600); console.log('dlg:', (await p.textContent('.np-box')).replace(/\s+/g,' '));
 await p.screenshot({ path: 'np-dlg.png' }); await p.click('#oCancel');
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 console.log('n9:', JSON.stringify(await p.evaluate(() => S.data.n9orders.map(o => [o.no, o.payDate, o.shipDate, orderState(o).t]))), await p.$$eval('.np-b', a => a.map(x => x.textContent).join(' | ')));
 await sleep(3000); const st = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|z9119|Замовлення/замовлення.json'))).json(); console.log('cloud orders:', JSON.stringify(st.orders.map(o => [o.payDate, o.shipDate])));
 // ручне стирання дати не повертається
 await p.evaluate(() => { const o = S.data.orders[0]; o.payDate = ''; save(); z9ApplyNp(ZV_CLOUD.np.data().items); }); console.log('after clear:', await p.evaluate(() => S.data.orders[0].payDate || '(порожньо)'));
 await p.evaluate(() => { S.tab = 'help'; render(); }); console.log('help has NP:', await p.evaluate(() => document.body.innerText.includes('Нова пошта: статуси ТТН')));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
