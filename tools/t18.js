// «Аналітика» 9119 лише для власника (9119 build 48) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'}]) });
 const tok = (await (await fetch(BASE + 'sb/auth/v1/token?grant_type=password', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({email:'a@test.ua', password:'secret123'}) })).json()).access_token;
 const g = await fetch(BASE + 'sb/rest/v1/rpc/zv_grant', { method:'POST', headers:{'content-type':'application/json', authorization:'Bearer ' + tok}, body: JSON.stringify({p_email:'b@test.ua', p_app:'z9119'}) }); console.log('grant', g.status);
 const br = await chromium.launch();
 for(const em of ['a@test.ua', 'b@test.ua']){ const ctx = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.addInitScript(() => { try{ localStorage.setItem('z9119-tab', 'n9anal'); }catch(e){} });
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', em); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
  await p.evaluate(() => { S.tab = 'n9anal'; render(); }); await sleep(500);
  console.log(em, 'build', await p.evaluate(() => APP_BUILD), 'owner', await p.evaluate(() => ZV_CLOUD.isOwner()), 'menu has Аналітика:', await p.evaluate(() => !!document.querySelector('[data-tab="n9anal"]')), 'tab:', await p.evaluate(() => S.tab), 'title:', await p.textContent('#pageTitle'));
  await ctx.close(); }
 await br.close(); })();
