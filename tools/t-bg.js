const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = '/tmp/w';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const n9 = [ {id:'o1', no:1, date:'2026-12-11', time:'16:26', customerId:'c3', platform:'', city:'Київ', items:[it('Муфта VSplast 50 мм','16345',2000,41)], invDate:'2026-12-11', payDate:'2026-12-14', cancel:false},
   {id:'prom-9', no:2, date:'2026-12-12', time:'11:00', customerId:'c1', platform:'Prom', items:[it('Кабель','A1',3,120)], cancel:false, promId:'9', src:'prom', note:'Prom № 9 · оплата: Безготівковий розрахунок · коментар покупця: рахунок'},
   {id:'prom-10', no:3, date:'2026-12-12', time:'12:00', customerId:'c3', platform:'Prom', items:[it('Кабель','A1',1,120)], cancel:false, promId:'10', src:'prom', note:'Prom № 10 · оплата: Наложенный платеж'},
   {id:'rz-5', no:4, date:'2026-12-13', time:'12:00', customerId:'c2', platform:'Rozetka', items:[it('Кабель','A1',1,120)], cancel:false, rzId:'5', src:'rozetka', note:'Rozetka № 5 · оплата: Оплата карткою (сплачено)'},
   {id:'o5', no:5, date:'2026-12-13', time:'13:00', customerId:'c2', platform:'телефон', items:[it('Кабель','A1',1,120)], cancel:false} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', fop:'kai'},{id:'c2', name:'Сидоренко Олена', fop:'kai'},{id:'c3', name:'ТОВ «АБАДДОН ІНДАСТРІ»', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(600);
 console.log('payT', await p.evaluate(() => JSON.stringify(S.data.n9orders.map(o=>[o.id,o.payT||'']))));
 console.log('list n9orders', await p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].map(t=>t.dataset.id).join(',')));
 console.log('nav', await p.evaluate(() => [...document.querySelectorAll('#tabs button[data-tab^="n9"]')].slice(0,3).map(b=>b.textContent).join(' | ')));
 await p.click('#tabs button[data-tab="n9bg"]'); await sleep(600);
 console.log('title', await p.evaluate(()=>$('pageTitle').textContent), 'list n9bg', await p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].map(t=>t.dataset.id).join(',')));
 await p.screenshot({ path: OUT + '/bg-list.png' });
 await p.click('#oNew'); await sleep(500); console.log('new payT', await p.evaluate(()=>$('fPayT').value));
 await p.evaluate(() => { const s = $('fCu'); s.value = 'c2'; s.dispatchEvent(new Event('change')); }); await sleep(200);
 await p.screenshot({ path: OUT + '/bg-new.png' });
 await p.click('#oSave'); await sleep(500);
 console.log('after new bg list', await p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].length));
 // move o1 to cod
 await p.click('tr[data-id="o1"] td:nth-child(4)'); await sleep(400); await p.selectOption('#fPayT', 'cod'); await p.click('#oSave'); await sleep(500);
 console.log('o1', await p.evaluate(() => S.data.n9orders.find(o=>o.id==='o1').payT), 'bg rows', await p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].map(t=>t.dataset.id).join(',')));
 // new in main tab with legal customer
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(400); await p.click('#oNew'); await sleep(400);
 await p.evaluate(() => { const s = $('fCu'); s.value = 'c3'; s.dispatchEvent(new Event('change')); }); await sleep(200); console.log('legal auto', await p.evaluate(()=>$('fPayT').value));
 await p.click('#oCancel');
 await p.evaluate(() => { S.tab = 'help'; render(); }); await sleep(500); console.log('help', await p.evaluate(()=>!!document.body.innerText.includes('Замовлення б/г (безготівка за рахунком)')));
 await p.evaluate(() => { S.tab = 'orders'; render(); }); await sleep(400); console.log('pdv rows ok', await p.evaluate(()=>!document.getElementById('fPayT')));
 await br.close(); })();
