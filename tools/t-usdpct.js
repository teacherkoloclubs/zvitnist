// 9119 build 97: надбавка % до курсу НБУ редагується, зберігається в s.pct, нове надходження бере останню
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const sup = [ {id:'s1', no:'100', date:'2026-12-01', supplierId:'v1', rate:42.8268, nbu:41.9871, items:[{name:'Ущільнювач', art:'A1', unit:'шт', qty:5, usd:1, price:42.83}]} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'u2'},
   {owner:A, app:'z9119', key:'Постачання/надходження-і-повернення.json', body: JSON.stringify({suppliers:[{id:'v1', name:'Страйд С', usd:true}]}), hash:'u5'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Ущільнювач', unit:'шт'}]}), hash:'u3'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 950 } }); const p = await ctx.newPage();
 await ctx.route('https://bank.gov.ua/**', r => r.fulfill({status:200, contentType:'application/json', body: JSON.stringify([{r030:840, rate:40, cc:'USD'}])}));
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 const st = () => p.evaluate(() => ({rate:$('sRate').value, pct:$('sPct').value, btn:$('sNbu').textContent, off:$('sRatePct').classList.contains('off'), h:$('sRateH').textContent, price:(document.querySelector('#sItems tr:first-child [data-k="price"]')||{}).value}));
 console.log('build', await p.evaluate(() => APP_BUILD));
 // old receipt without s.pct → 2%
 await p.evaluate(() => { S.tab = 'n9supplies'; render(); supplyDialog(S.data.n9supplies[0]); }); await sleep(400);
 console.log('old', JSON.stringify(await st()));
 await p.fill('#sPct', '1,5'); await p.dispatchEvent('#sPct', 'input'); await sleep(100);
 console.log('old@1.5', JSON.stringify(await st()));
 await p.click('#sS'); await sleep(300);
 console.log('saved old', await p.evaluate(() => JSON.stringify(S.data.n9supplies[0])));
 // new receipt → 1,5% from last, NBU 40 → 40,6
 await p.click('#sNew'); await sleep(300); await p.evaluate(() => { const s = $('sSup'); s.value = 'v1'; s.dispatchEvent(new Event('change')); }); await sleep(500);
 console.log('new', JSON.stringify(await st()));
 await p.fill('#sPct', '0'); await p.dispatchEvent('#sPct', 'input'); await sleep(100); console.log('new@0', JSON.stringify(await st()));
 await p.fill('#sPct', '3'); await p.dispatchEvent('#sPct', 'input'); await sleep(100); console.log('new@3', JSON.stringify(await st()));
 await (await p.$('#dlg')).screenshot({path:'/tmp/w/pct.png'}).catch(async()=>p.screenshot({path:'/tmp/w/pct.png'}));
 // own rate → off, then change pct → NBU again
 await p.fill('#sRate', '45'); await p.dispatchEvent('#sRate', 'input'); await sleep(100); console.log('own', JSON.stringify(await st()));
 await p.fill('#sPct', '2'); await p.dispatchEvent('#sPct', 'input'); await p.dispatchEvent('#sPct', 'change'); await sleep(500); console.log('own→pct2', JSON.stringify(await st()));
 const n = await p.$('#sItems tr:last-child [data-k="name"]'); await n.fill('Ущільнювач'); await n.dispatchEvent('change'); await sleep(100);
 await p.fill('#sItems tr:first-child [data-k="qty"]', '2'); await p.fill('#sItems tr:first-child [data-k="usd"]', '10'); await p.dispatchEvent('#sItems tr:first-child [data-k="usd"]', 'input'); await sleep(100);
 await p.click('#sS'); await sleep(300);
 console.log('saved new', await p.evaluate(() => JSON.stringify(S.data.n9supplies.filter(s=>s.id!=='s1').map(s=>({rate:s.rate, nbu:s.nbu, pct:s.pct, price:s.items[0].price})))));
 await br.close();
})();
