// Лічильник покупця біля поля «Покупець» (9119 build 69) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const n9 = [ {id:'o1', no:1, date:'2026-11-01', customerId:'c1', platform:'Prom', items:[it('Кабель','A1',2,100), it('Зарядка','B2',1,300)], payDate:'2026-11-02', shipDate:'2026-11-02', cancel:false},
   {id:'o2', no:2, date:'2026-11-20', customerId:'c1', platform:'Prom', items:[it('Кабель','A1',3,120)], payDate:'2026-11-21', shipDate:'2026-11-21', cancel:false},
   {id:'o3', no:3, date:'2026-12-01', customerId:'c1', platform:'Prom', items:[it('Зарядка','B2',1,350)], payDate:'2026-12-01', shipDate:'', cancel:false},
   {id:'o4', no:4, date:'2026-12-02', customerId:'c1', platform:'Prom', items:[it('Кабель','A1',1,999)], cancel:true} ];
 const cret = [{id:'r1', no:1, date:'2026-11-25', orderId:'o2', items:[it('Кабель','A1',1,120)]}];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:cret, n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Сватула Андрій', city:'Борзна', fop:'kai'},{id:'c2', name:'Новенький', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(600);
 await p.click('tr[data-id="o3"] td:nth-child(3)'); await sleep(600);
 console.log('1', await p.evaluate(() => $('fCuStat').textContent)); // 2 виконано / 1 скасовано, ще 1, 820-120=700
 await p.screenshot({ path: OUT + '/custat.png', clip:{x:0,y:0,width:1400,height:420} });
 await p.evaluate(() => { const s = $('fCu'); s.value = 'c2'; s.dispatchEvent(new Event('change')); }); await sleep(300);
 console.log('2', await p.evaluate(() => $('fCuStat').textContent));
 await br.close(); })();
