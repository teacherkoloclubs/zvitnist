// 9119 build 64: сумарний залишок однойменних товарів, авто-рядок, ▲▼, × усі, «Дублювати» надходження, «Фіскалізувати» (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const sup = [ {id:'s1', no:'887934', date:'2026-12-01', supplierId:'v1', items:[it('Рукавички PRO M','М1',5,40)], bg:true},
   {id:'s2', no:'4', date:'2026-12-02', supplierId:'v1', items:[it('Рукавички PRO M','17201206',3,41), it('Мило','U1',10,20)], net:true} ];
 const n9 = [ {id:'o1', no:1, date:'2026-12-05', customerId:'c1', items:[it('Мило','U1',2,50)], payDate:'2026-12-05', shipDate:'', cancel:false, ttn:''},
   {id:'o2', no:2, date:'2026-12-06', customerId:'c1', items:[it('Мило','U1',1,50)], payDate:'', shipDate:'', cancel:false, ttn:''} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', fop:'kai'}]}), hash:'s4'}, {owner:A, app:'z9119', key:'Постачання/надходження-і-повернення.json', body: JSON.stringify({suppliers:[{id:'v1', name:'GEIZER B2B'}]}), hash:'s5'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'М1', name:'Рукавички PRO M', unit:'шт'}, {id:'p2', art:'17201206', name:'Рукавички PRO M', unit:'шт'}, {id:'p3', art:'U1', name:'Мило', unit:'шт'}]}), hash:'s3'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 await p.click('#oNew'); await sleep(500);
 console.log('rows0', await p.evaluate(() => $('oItems').rows.length), 'th', await p.evaluate(() => document.querySelectorAll('#dlgForm table.items thead th').length));
 console.log('dl', await p.evaluate(() => [...$('dlProducts').options].map(o=>o.value + ' | ' + o.label).join(' ;; ')));
 const n = await p.$('#oItems tr:last-child [data-k="name"]'); await n.fill('Рукавички PRO M'); await n.dispatchEvent('input'); await n.dispatchEvent('change'); await sleep(200);
 console.log('row1', await p.evaluate(() => ({rows: $('oItems').rows.length, art: $('oItems').rows[0].querySelector('[data-k=art]').value, stk: $('oItems').rows[0].querySelector('[data-stk]').textContent})));
 const n2 = await p.$('#oItems tr:last-child [data-k="name"]'); await n2.fill('Мило'); await n2.dispatchEvent('input'); await n2.dispatchEvent('change');
 await p.fill('#oItems tr:nth-child(2) [data-k="qty"]', '2'); await p.dispatchEvent('#oItems tr:nth-child(2) [data-k="qty"]', 'input'); await sleep(200);
 console.log('rows2', await p.evaluate(() => $('oItems').rows.length + ' items ' + JSON.stringify(readItems($('oItems')).map(i=>i.art+':'+i.qty))));
 await p.click('#oItems tr:nth-child(2) [data-up]'); await sleep(100);
 console.log('after up', await p.evaluate(() => JSON.stringify(readItems($('oItems')).map(i=>i.art))));
 await p.click('#oItems tr:nth-child(1) [data-dn]'); await sleep(100);
 console.log('after dn', await p.evaluate(() => JSON.stringify(readItems($('oItems')).map(i=>i.art))));
 await p.screenshot({ path: OUT + '/items-order.png' });
 await p.click('[data-clr]'); await sleep(100); console.log('clr armed', await p.textContent('[data-clr]')); await p.screenshot({ path: OUT + '/items-clr.png' });
 await p.click('[data-clr]'); await sleep(100); console.log('after clr rows', await p.evaluate(() => $('oItems').rows.length + ' ' + readItems($('oItems')).length));
 await p.click('#oCancel'); await sleep(300);
 // existing order: blank row added, save does not store blank
 await p.click('tr[data-id="o2"] td:nth-child(4)'); await sleep(500);
 console.log('o2 rows', await p.evaluate(() => $('oItems').rows.length), 'btn', await p.textContent('#oCb').catch(()=>'none'));
 await p.click('#oSave'); await sleep(300); console.log('o2 items', await p.evaluate(() => S.data.n9orders.find(o=>o.id==='o2').items.length));
 // Checkbox setup
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1500);
 await p.fill('#cbLic', 'LICKEY'); await p.fill('#cbLogin', 'cashier1'); await p.fill('#cbPass', 'pw'); console.log('codlab', await p.inputValue('#cbLabCod')); await p.click('#cbSave'); await sleep(1500);
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 console.log('cbq buttons', await p.evaluate(() => [...document.querySelectorAll('[data-cbq]')].map(b=>b.closest('tr').dataset.id).join(',')));
 await p.screenshot({ path: OUT + '/fisc-list.png' });
 await p.click('tr[data-id="o1"] [data-cbq]'); await sleep(300);
 console.log('quick', (await p.textContent('#dlgForm')).replace(/\s+/g,' ').slice(0,250)); await p.screenshot({ path: OUT + '/fisc-confirm.png' });
 await p.click('#cbYes'); await sleep(4000);
 console.log('cb', await p.evaluate(() => JSON.stringify(S.data.n9orders.find(o=>o.id==='o1').cb)));
 console.log('cblog', JSON.stringify(await (await fetch(BASE + '__cblog')).json()).slice(0, 600));
 // supplies duplicate
 await p.evaluate(() => { S.tab = 'n9supplies'; render(); }); await sleep(500);
 await p.screenshot({ path: OUT + '/sup-list.png' });
 await p.click('tr[data-id="s2"] [data-dup]'); await sleep(500);
 console.log('dup', await p.evaluate(() => ({h: document.querySelector('#dlgForm h3').textContent, sup: $('sSup').value, net: $('sPv').checked, items: readItems($('sItems')), rows: $('sItems').rows.length})));
 await p.click('#sS'); await sleep(300); console.log('sup count', await p.evaluate(() => S.data.n9supplies.length + ' ' + JSON.stringify(S.data.n9supplies.slice(-1)[0])));
 await br.close(); })();
