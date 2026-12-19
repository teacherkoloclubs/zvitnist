// 9119 build 110 / 112 (дві валюти в постачальника, вибір #sCur): ціни в євро так само, як у доларах (sup.eur, s.cur='EUR', курс євро НБУ)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const sup = [ {id:'s1', no:'100', date:'2026-12-01', supplierId:'v1', rate:42.8268, nbu:41.9871, items:[{name:'Ущільнювач', art:'A1', unit:'шт', qty:5, usd:1, price:42.83}]} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'e2'},
   {owner:A, app:'z9119', key:'Постачання/надходження-і-повернення.json', body: JSON.stringify({suppliers:[{id:'v1', name:'Страйд С', usd:true}, {id:'v2', name:'Євро Постач', eur:true}, {id:'v3', name:'Гривня'}, {id:'v4', name:'GEIZER B2B', usd:true, eur:true}]}), hash:'e5'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Ущільнювач', unit:'шт'}]}), hash:'e3'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 950 } }); const p = await ctx.newPage();
 const urls = []; await ctx.route('https://bank.gov.ua/**', r => { const u = r.request().url(); urls.push(u.match(/valcode=(\w+)/)[1]); const eur = /valcode=EUR/.test(u); r.fulfill({status:200, contentType:'application/json', body: JSON.stringify([{rate: eur ? 50 : 40, cc: eur ? 'EUR' : 'USD'}])}); });
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 const st = () => p.evaluate(() => ({lbl:$('sRateT').textContent, sel:$('sCur').hidden?'-':$('sCur').value, th:$('sUsdTh').textContent, vis:$('sRateW').style.display, rate:$('sRate').value, h:$('sRateH').textContent, tot:$('sTot').textContent, ph:(document.querySelector('#sItems tr:first-child [data-k="usd"]')||{}).placeholder, price:(document.querySelector('#sItems tr:first-child [data-k="price"]')||{}).value}));
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9supplies'; render(); }); await sleep(300);
 await p.click('#sNew'); await sleep(300); await p.evaluate(() => { const s = $('sSup'); s.value = 'v2'; s.dispatchEvent(new Event('change')); }); await sleep(500);
 console.log('eur', JSON.stringify(await st()));
 const n = await p.$('#sItems tr:last-child [data-k="name"]'); await n.fill('Ущільнювач'); await n.dispatchEvent('change'); await sleep(100);
 await p.fill('#sItems tr:first-child [data-k="qty"]', '2'); await p.fill('#sItems tr:first-child [data-k="usd"]', '10'); await p.dispatchEvent('#sItems tr:first-child [data-k="usd"]', 'input'); await sleep(100);
 console.log('eur+row', JSON.stringify(await st()));
 await p.evaluate(() => { const s = $('sSup'); s.value = 'v1'; s.dispatchEvent(new Event('change')); }); await sleep(500); console.log('→usd', JSON.stringify(await st()));
 await p.evaluate(() => { const s = $('sSup'); s.value = 'v3'; s.dispatchEvent(new Event('change')); }); await sleep(300); console.log('→uah', JSON.stringify(await st()));
 await p.evaluate(() => { const s = $('sSup'); s.value = 'v2'; s.dispatchEvent(new Event('change')); }); await sleep(500); console.log('→eur', JSON.stringify(await st()));
 await (await p.$('#dlg')).screenshot({path:'/tmp/w/eur.png'}).catch(async()=>p.screenshot({path:'/tmp/w/eur.png'}));
 await p.fill('#sNo', '7'); await p.click('#sS'); await sleep(300);
 console.log('saved', await p.evaluate(() => JSON.stringify(S.data.n9supplies.filter(s=>s.id!=='s1').map(s=>({cur:s.cur, rate:s.rate, nbu:s.nbu, usd:s.items[0].usd, price:s.items[0].price})))));
 console.log('list', await p.evaluate(() => [...document.querySelectorAll('[title^="Сума у валюті"]')].map(x=>x.textContent).join(' | ')));
 console.log('strd', await p.evaluate(() => JSON.stringify(strdOut().map(x=>({no:x.no, usd:x.usd})))));
 // reopen saved euro receipt
 await p.evaluate(() => supplyDialog(S.data.n9supplies.find(s=>s.cur==='EUR'))); await sleep(400); console.log('reopen', JSON.stringify(await st())); await p.click('#sC');
 // both currencies: default from last receipt of supplier (none → USD), switch to EUR → EUR rate
 await p.click('#sNew'); await sleep(300); await p.evaluate(() => { const s = $('sSup'); s.value = 'v4'; s.dispatchEvent(new Event('change')); }); await sleep(500); console.log('both', JSON.stringify(await st()));
 await p.selectOption('#sCur', 'EUR'); await sleep(500); console.log('both→eur', JSON.stringify(await st()));
 const n2 = await p.$('#sItems tr:last-child [data-k="name"]'); await n2.fill('Ущільнювач'); await n2.dispatchEvent('change'); await sleep(100);
 await p.fill('#sItems tr:first-child [data-k="qty"]', '1'); await p.fill('#sItems tr:first-child [data-k="usd"]', '3'); await p.dispatchEvent('#sItems tr:first-child [data-k="usd"]', 'input'); await sleep(100);
 await p.fill('#sNo', '8'); await p.click('#sS'); await sleep(300);
 console.log('saved both', await p.evaluate(() => JSON.stringify(S.data.n9supplies.filter(s=>s.supplierId==='v4').map(s=>({cur:s.cur, rate:s.rate, price:s.items[0].price})))));
 await p.click('#sNew'); await sleep(300); await p.evaluate(() => { const s = $('sSup'); s.value = 'v4'; s.dispatchEvent(new Event('change')); }); await sleep(500); console.log('both next (last=EUR)', JSON.stringify(await st()));
 await p.evaluate(() => { const s = $('sSup'); s.value = 'v2'; s.dispatchEvent(new Event('change')); }); await sleep(300); console.log('→eur only', JSON.stringify(await st())); await p.click('#sC');
 // supplier card: both checkboxes allowed
 await p.evaluate(() => { S.tab = 'suppliers'; render(); supplierDialog(supBy('v1')); }); await sleep(300);
 await p.check('#sEur'); await p.check('#sUsd'); console.log('card', await p.evaluate(() => [$('sUsd').checked, $('sEur').checked].join())); await p.click('#sSv'); await sleep(200);
 console.log('sup v1', await p.evaluate(() => JSON.stringify(supBy('v1'))), await p.evaluate(() => [...document.querySelectorAll('table.list .tag')].map(x=>x.textContent).join()));
 console.log('nbu calls', urls.join());
 await br.close();
})();
