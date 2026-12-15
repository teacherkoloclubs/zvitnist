const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const n9 = [ {id:'o1', no:1, date:'2026-12-11', time:'16:26', customerId:'c3', platform:'', items:[it('Муфта','16345',2,41)], payDate:'2026-12-14', payT:'bg', cancel:false},
   {id:'o2', no:2, date:'2026-12-12', time:'11:00', customerId:'c1', platform:'телефон', items:[it('Кабель','A1',3,120)], payDate:'2026-12-14', payT:'card', cancel:false} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', fop:'kai'},{id:'c3', name:'ТОВ «АБАДДОН»', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const p = await (await br.newContext({ viewport:{width:1400,height:950} })).newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 await p.evaluate(() => { ZV_CLOUD.np = ZV_CLOUD.np || {}; const d = {cfg:{lic:'x'}}; ZV_CLOUD.cb = Object.assign(ZV_CLOUD.cb||{}, {data:()=>d}); });
 console.log('build', await p.evaluate(() => APP_BUILD), 'quick', await p.evaluate(() => S.data.n9orders.map(o=>o.id+':'+cbCanQuick(o)).join(' ')));
 for (const t of ['n9orders','n9bg']) { await p.evaluate(t => { S.tab = t; render(); }, t); await sleep(400);
   console.log(t, await p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].map(r=>r.dataset.id+':'+!!r.querySelector('[data-cbq]')).join(' ')));
   await p.click('tr[data-id] td:nth-child(4)'); await sleep(400); console.log(' card oCb', await p.evaluate(()=>{const b=$('oCb'); return b?b.textContent:'none';})); await p.keyboard.press('Escape'); await sleep(300); }
 await br.close(); })();
