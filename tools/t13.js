// Checkbox: автоматичний чек після оплати НП — увімкнення, прив’язка до замовлення, без дубля з кнопки (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const n9 = [ {id:'n1', no:1, date:'2026-12-03', customerId:'', ttn:'20450000000001', items:[{name:'Товар', art:'A1', unit:'шт', qty:1, price:100}], invDate:'', payDate:'', shipDate:'2026-12-03', cancel:false},
   {id:'n2', no:2, date:'2026-12-03', customerId:'', ttn:'20450000000002', items:[{name:'Товар', art:'A1', unit:'шт', qty:1, price:100}], invDate:'', payDate:'', shipDate:'2026-12-03', cancel:false} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Товар', unit:'шт'}]}), hash:'s3'}]) });
 const br = await chromium.launch(); const p = await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => d.accept());
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1200);
 await p.fill('#cbLic', 'LICKEY'); await p.fill('#cbLogin', 'c'); await p.fill('#cbPass', 'pw'); await p.check('#cbAutoNp'); await p.click('#cbSave'); await sleep(1500);
 console.log('auto row:', (await p.textContent('#cbSet')).match(/Автоматичні чеки[^А]*/)[0].slice(0, 120));
 await p.screenshot({ path: '/tmp/cbw/auto-settings.png', fullPage: true });
 await fetch(BASE + '__cbauto?ref=n1');
 await p.evaluate(async () => { S.tab = 'n9orders'; render(); await ZV_CLOUD.cb.state(); }); await sleep(500);
 console.log('n1 cb after state:', JSON.stringify(await p.evaluate(() => S.data.n9orders[0].cb)));
 await p.evaluate(async () => { await ZV_CLOUD.cb.run(z9CbPending(), 20000); }); await sleep(300);
 console.log('n1 cb done:', JSON.stringify(await p.evaluate(() => S.data.n9orders[0].cb)));
 console.log('badges:', await p.$$eval('.np-b', a => a.map(x => x.textContent).join(' | ')));
 await p.click('tr[data-id="n1"]'); await sleep(400); console.log('card:', (await p.textContent('#dlgForm')).match(/Фіскальний чек продажу[^]*?податковій/)[0]); await p.click('#oCancel');
 // дубль: автоматичний у роботі, а користувач тисне кнопку для n2
 await fetch(BASE + '__cbauto?ref=n2');
 await p.click('tr[data-id="n2"]'); await sleep(400); await p.click('#oCb'); await sleep(400); if(await p.$('#cbMore')){ await p.click('#cbMore'); await sleep(300); } await p.click('#cbGo'); await p.click('#cbGo'); await sleep(7000);
 console.log('toasts:', await p.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')));
 console.log('n2 cb:', JSON.stringify(await p.evaluate(() => S.data.n9orders[1].cb)));
 const log = await (await fetch(BASE + '__cblog')).json(); console.log('receipts sent:', log.length);
 await p.evaluate(() => { S.tab = 'help'; render(); }); console.log('help auto:', await p.evaluate(() => document.body.innerText.includes('Автоматичний чек після оплати через Нову пошту')));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
