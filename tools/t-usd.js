const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const sup = [ {id:'s1', no:'100', date:'2026-12-01', supplierId:'v1', items:[it('Ущільнювач','A1',5,40)]} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'u2'},
   {owner:A, app:'z9119', key:'Постачання/надходження-і-повернення.json', body: JSON.stringify({suppliers:[{id:'v1', name:'Страйд С'},{id:'v2', name:'Інший'}]}), hash:'u5'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Ущільнювач', unit:'шт'}]}), hash:'u3'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 950 } }); const p = await ctx.newPage();
 await ctx.route('https://bank.gov.ua/**', r => r.fulfill({status:200, contentType:'application/json', body: JSON.stringify([{r030:840, rate:41.9871, cc:'USD'}])}));
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 // supplier card: set usd
 await p.evaluate(() => { S.tab = 'suppliers'; render(); }); await sleep(300);
 await p.evaluate(() => supplierDialog(supBy('v1'))); await sleep(200); await p.check('#sUsd'); await p.click('#sSv'); await sleep(200);
 console.log('sup.usd', await p.evaluate(() => supBy('v1').usd));
 await p.evaluate(() => { S.tab = 'n9supplies'; render(); }); await sleep(400);
 await p.click('#sNew'); await sleep(400);
 // select Страйд
 await p.evaluate(() => { const s = $('sSup'); s.value = 'v1'; s.dispatchEvent(new Event('change')); }); await sleep(500);
 console.log('rate', await p.inputValue('#sRate'), 'tblOff', await p.evaluate(()=>$('sTbl').classList.contains('usd-off')), await p.evaluate(()=>$('sRateH').textContent));
 const n = await p.$('#sItems tr:last-child [data-k="name"]'); await n.fill('Ущільнювач'); await n.dispatchEvent('change'); await sleep(100);
 await p.fill('#sItems tr:first-child [data-k="qty"]', '15'); await p.dispatchEvent('#sItems tr:first-child [data-k="qty"]', 'input');
 await p.fill('#sItems tr:first-child [data-k="usd"]', '2,2'); await p.dispatchEvent('#sItems tr:first-child [data-k="usd"]', 'input'); await sleep(100);
 console.log('price', await p.inputValue('#sItems tr:first-child [data-k="price"]'), 'tot', await p.evaluate(()=>$('sTot').textContent));
 await p.fill('#sRate', '42'); await p.dispatchEvent('#sRate', 'input'); await sleep(100);
 console.log('price@42', await p.inputValue('#sItems tr:first-child [data-k="price"]'), await p.evaluate(()=>$('sRateH').textContent));
 await p.screenshot({path:'/tmp/w/usd-dlg.png'});
 await p.click('#sS'); await sleep(300);
 const rec = await p.evaluate(() => JSON.stringify(S.data.n9supplies.find(s=>s.id!=='s1')));
 console.log('saved', rec);
 console.log('strd', await p.evaluate(() => JSON.stringify(strdOut())));
 console.log('listhint', await p.evaluate(()=>[...document.querySelectorAll('table.sup td.n .hint')].map(x=>x.textContent).join('|')));
 // other supplier: no usd column
 await p.click('#sNew'); await sleep(300); await p.evaluate(() => { const s = $('sSup'); s.value = 'v2'; s.dispatchEvent(new Event('change')); }); await sleep(200);
 console.log('v2 off', await p.evaluate(()=>$('sTbl').classList.contains('usd-off')), await p.evaluate(()=>getComputedStyle($('sRateW')).display));
 await p.click('#sC'); await sleep(200);
 // reopen saved — rate kept
 await p.evaluate(() => supplyDialog(S.data.n9supplies.find(s=>s.id!=='s1'))); await sleep(400);
 console.log('reopen rate', await p.inputValue('#sRate'), await p.inputValue('#sItems tr:first-child [data-k="usd"]'), await p.inputValue('#sItems tr:first-child [data-k="price"]'));
 // ПДВ section dialog works too
 await p.click('#sC'); await p.evaluate(() => { S.tab = 'supplies'; render(); }); await sleep(300); await p.click('#sNew'); await sleep(300);
 await p.evaluate(() => { const s = $('sSup'); s.value = 'v1'; s.dispatchEvent(new Event('change')); }); await sleep(300);
 console.log('pdv rate', await p.inputValue('#sRate'), 'pct shown', await p.evaluate(()=>!$('sRatePct').hidden));
 await p.fill('#sItems tr:last-child [data-k="name"]', 'Ущільнювач'); await p.dispatchEvent('#sItems tr:first-child [data-k="name"]', 'change'); await p.fill('#sItems tr:first-child [data-k="qty"]', '1'); await p.fill('#sItems tr:first-child [data-k="usd"]', '1'); await p.dispatchEvent('#sItems tr:first-child [data-k="usd"]', 'input'); await p.click('#sS'); await sleep(300);
 console.log('pdv saved', await p.evaluate(() => JSON.stringify(S.data.supplies.map(s=>({rate:s.rate, nbu:s.nbu, price:s.items[0].price})))));
 await p.evaluate(() => supplyDialog(S.data.supplies[0])); await sleep(300); console.log('reopen hint', await p.evaluate(()=>$('sRateH').textContent), 'pct', await p.evaluate(()=>!$('sRatePct').hidden));
 await p.screenshot({path:'/tmp/w/usd2.png'});
 await br.close();
})();
