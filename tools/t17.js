// Посилання ↗ на замовлення Prom/Rozetka (9119 build 47) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const n9 = [ {id:'prom-444512013', no:7, date:'2026-12-06', customerId:'c1', platform:'Prom', city:'Полтава', items:[{name:'Кабель', art:'A1', unit:'шт', qty:1, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'444512013', src:'prom'},
   {id:'rz-101615935', no:8, date:'2026-12-05', customerId:'c1', platform:'Rozetka', city:'Київ', items:[{name:'Кабель', art:'A1', unit:'шт', qty:2, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false, rzId:'101615935', src:'rozetka'},
   {id:'x1', no:9, date:'2026-12-05', customerId:'c1', platform:'Prom', city:'Київ', items:[{name:'Кабель', art:'A1', unit:'шт', qty:2, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', city:'Київ', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(800);
 console.log('links:', await p.$$eval('a.mk-a', a => a.map(x => x.closest('tr').dataset.id + ' ' + x.href + ' ' + x.target + ' ' + x.rel).join(' | ')));
 await p.click('tr[data-id="prom-444512013"] a.mk-a', { modifiers: [] }).catch(e=>console.log('click', e.message)); await sleep(800);
 console.log('dialog opened after link click:', await p.evaluate(() => !!document.querySelector('dialog[open], .dlg.open, #dlg.show')), 'pages', ctx.pages().length);
 await p.screenshot({ path: OUT + '/mk-list.png', clip:{x:0,y:0,width:1400,height:600} });
 await p.click('tr[data-id="rz-101615935"] td:nth-child(4)'); await sleep(800);
 console.log('dialog h3:', await p.evaluate(() => { const a = [...document.querySelectorAll('h3 a.mk-a')]; return a.map(x => x.textContent + ' ' + x.href).join(' | '); }));
 await p.screenshot({ path: OUT + '/mk-dlg.png' });
 await br.close(); })();
