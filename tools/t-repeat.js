// Повторне замовлення в один клік (9119 build 59) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const n9 = [ {id:'o1', no:1, date:'2026-11-01', time:'10:00', customerId:'c1', platform:'телефон', city:'Київ', branch:'5', phone:'+38 050 111 2233', courier:'Нова Пошта', items:[it('Кабель','A1',2,100), it('Зарядка','B2',1,300)], invDate:'', payDate:'2026-11-02', shipDate:'2026-11-02', cancel:false, ttn:'2045'},
   {id:'prom-9', no:2, date:'2026-11-20', time:'11:00', customerId:'c1', platform:'Prom', city:'Київ', items:[it('Кабель','A1',3,120)], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'9', src:'prom'},
   {id:'o3', no:3, date:'2026-12-01', time:'09:00', customerId:'c2', platform:'телефон', items:[it('Зарядка','B2',1,350)], cancel:false},
   {id:'o4', no:4, date:'2026-12-02', time:'09:00', customerId:'c2', platform:'телефон', items:[it('Кабель','A1',1,999)], cancel:true} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', city:'Київ', fop:'kai'},{id:'c2', name:'Сидоренко Олена', city:'Львів', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(600);
 // 1) from dialog of prom order
 await p.click('tr[data-id="prom-9"] td:nth-child(4)'); await sleep(500); await p.click('#oRep'); await sleep(800);
 const r1 = await p.evaluate(() => ({h: document.querySelector('#dlgForm h3').textContent, cu: $('fCu').value, pl: $('fPl').value, city: $('fCity').value, items: readItems($('oItems')), bar: $('oRepBar').textContent}));
 console.log('1', JSON.stringify(r1)); await p.screenshot({ path: OUT + '/rep-dlg.png' });
 await p.click('#oSave'); await sleep(500);
 console.log('count', await p.evaluate(() => S.data.n9orders.length + ' last no ' + S.data.n9orders[S.data.n9orders.length-1].no + ' ttn ' + JSON.stringify(S.data.n9orders[S.data.n9orders.length-1].ttn) + ' pay ' + S.data.n9orders[S.data.n9orders.length-1].payDate));
 // 2) doc menu on o1 → prices updated (A1 last price = 120 from new order)
 await p.click('tr[data-id="o1"] [data-docm]'); await sleep(300); await p.click('.dmenu button[data-k="rep"]'); await sleep(700);
 console.log('2', JSON.stringify(await p.evaluate(() => ({items: readItems($('oItems')), bar: $('oRepBar').textContent, ph: $('fPh').value, br: $('fBr').value}))));
 await p.click('#oCancel'); await sleep(300);
 // 3) new order, choose customer c2 → «Як минулого разу» (skips cancelled o4)
 await p.click('#oNew'); await sleep(500);
 await p.evaluate(() => { const s = $('fCu'); s.value = 'c2'; s.dispatchEvent(new Event('change')); }); await sleep(300);
 console.log('3bar', await p.evaluate(() => $('oRepBar').textContent));
 await p.screenshot({ path: OUT + '/rep-new.png' });
 await p.click('#oRepLast'); await sleep(300);
 console.log('3', JSON.stringify(await p.evaluate(() => ({items: readItems($('oItems')), bar: $('oRepBar').textContent}))));
 await p.click('#oCancel'); await sleep(300);
 // 4) customer dialog
 await p.evaluate(() => { S.tab = 'customers'; render(); }); await sleep(500);
 await p.click('tr[data-id="c2"]'); await sleep(300); console.log('4btn', await p.evaluate(() => !!$('cRep')));
 await p.click('#cRep'); await sleep(600); console.log('4', await p.evaluate(() => S.tab + ' ' + document.querySelector('#dlgForm h3').textContent + ' ' + JSON.stringify(readItems($('oItems')))));
 await br.close(); })();
