// План виручки інтернет-магазину: «Звітність» → 9119 (build 240 / 9119 build 52) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const n = new Date(), K = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0'), D1 = K + '-01';
const seed = rows => fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
async function login(br, page, em, w){ const ctx = await br.newContext({ viewport: { width: w || 1400, height: 900 } }); const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto(BASE + page); await p.fill('#zcEmail', em); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500); return { ctx, p }; }
(async()=>{
 await seed([
  {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'Тест', short:'Тест'}], points:[{id:'p9', name:'Інтернет-магазин 9119', ownerFopId:'f1'}]}), hash:'z1'},
  {owner:A, app:'zv', key:'Рентабельність/рентабельність.json', body: JSON.stringify({motiv:{set:{p9:{}}, m:{['p9|' + K]:{planR:300000}}}}), hash:'z2'},
  {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[{id:'o1', no:'1', date:D1, payDate:D1, items:[{art:'a', name:'Товар', qty:2, price:30000}]}], n9cret:[{id:'r1', date:D1, orderId:'o1', items:[{art:'a', qty:1, price:5000}]}], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'}]);
 const tok = (await (await fetch(BASE + 'sb/auth/v1/token?grant_type=password', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({email:'a@test.ua', password:'secret123'}) })).json()).access_token;
 await fetch(BASE + 'sb/rest/v1/rpc/zv_grant', { method:'POST', headers:{'content-type':'application/json', authorization:'Bearer ' + tok}, body: JSON.stringify({p_email:'b@test.ua', p_app:'z9119'}) });
 const br = await chromium.launch();
 { const { ctx, p } = await login(br, 'index.html', 'a@test.ua'); await sleep(1500);
   console.log('zv build', await p.evaluate(() => APP_BUILD), 'mvPlan9119', JSON.stringify(await p.evaluate(() => mvPlan9119())));
   await ctx.close(); }
 const row = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|z9119-out|План/9119'))).json(); console.log('row', JSON.stringify(row));
 for(const [em, w] of [['a@test.ua'], ['b@test.ua'], ['a@test.ua', 390]]){ const { ctx, p } = await login(br, '9119.html', em, w);
   console.log(em, w || '', '9119 build', await p.evaluate(() => APP_BUILD), 'bar:', (await p.textContent('#planBar')).replace(/\s+/g, ' ').trim());
   if(w) await p.screenshot({ path: '/tmp/plan-390.png' }); else if(em === 'a@test.ua') await p.screenshot({ path: '/tmp/plan-1400.png', clip: { x: 0, y: 0, width: 1400, height: 260 } });
   await ctx.close(); }
 // лише власник
 const R2 = Object.assign({}, row, { vis:'own' }); await seed([{owner:A, app:'z9119-out', key:'План/9119', body: JSON.stringify(R2), hash:'own1'}]);
 for(const em of ['a@test.ua', 'b@test.ua']){ const { ctx, p } = await login(br, '9119.html', em); console.log('vis own', em, 'bar empty:', !(await p.textContent('#planBar')).trim()); await ctx.close(); }
 await br.close(); })();
