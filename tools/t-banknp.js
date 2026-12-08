// Банки API (build 264): NovaPay — ключ (логін, refresh token, сертифікат), операції з рядка 'Банк/НоваПей' у Журнал продаж (банк Н), залишок Н у «Плані оплат»
// node tools/mock.js <сайт> 8787; node tools/t-banknp.js
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'3', code:'1111111111'}], points:[]}), hash:'z1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 1000 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sales'; render(); }); await sleep(300);
 await p.click('#incBank'); await sleep(1500);
 console.log('np block:', (await p.textContent('#npRows')).replace(/\s+/g, ' ').slice(0, 160));
 await p.fill('#npTok', 'RT1'); await p.click('#npSave'); await sleep(300); console.log('msg (no login):', await p.textContent('#npMsg'));
 await p.fill('#npLogin', 'andrey'); await p.fill('#npCert', '-----BEGIN RSA PUBLIC KEY-----\nAAA\n-----END RSA PUBLIC KEY-----'); await p.click('#npSave'); await sleep(9000);
 console.log('msg:', await p.textContent('#npMsg'));
 console.log('np state:', (await p.textContent('#npRows')).replace(/\s+/g, ' ').slice(-160));
 console.log('ops:', JSON.stringify(await p.evaluate(() => incOps().map(o => [o.id, o.bank, o.date, o.sum, o.src]))));
 console.log('balance:', JSON.stringify(await p.evaluate(() => S.data.balances)));
 await p.screenshot({ path: '/tmp/wt/np-dlg.png' });
 await p.click('#dCancel'); await p.evaluate(() => { S.tab = 'payplan'; render(); }); await sleep(800);
 const el = await p.$('.bal-grid'); if(el) await el.screenshot({ path: '/tmp/wt/np-bal.png' });
 console.log('bal rows:', await p.evaluate(() => [...document.querySelectorAll('.bal-card')].map(c => [...c.querySelectorAll('.bal-row b.bk')].map(b => b.textContent).join(''))));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
