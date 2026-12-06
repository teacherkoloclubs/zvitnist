// Панелі API в «Налаштуваннях» 9119 бачить лише власник; працівник (b@test.ua з доступом) їх не бачить (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222';
(async()=>{
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'}]) });
 const tk = (await (await fetch(BASE + 'sb/auth/v1/token?grant_type=password', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ email:'a@test.ua', password:'secret123' }) })).json()).access_token;
 console.log('grant', (await fetch(BASE + 'sb/rest/v1/rpc/zv_grant', { method:'POST', headers:{ authorization:'Bearer ' + tk, 'content-type':'application/json' }, body: JSON.stringify({ p_email:'b@test.ua', p_app:'z9119' }) })).status);
 const br = await chromium.launch();
 for(const who of ['a@test.ua', 'b@test.ua']){
  const p = await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', who); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
  await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1200);
  console.log(who, 'owner', await p.evaluate(() => ZV_CLOUD.isOwner()), 'panels', await p.evaluate(() => ['npSet','cbSet','promSet','rzSet'].filter(id => document.getElementById(id)).join(',') || 'немає'));
 }
 await br.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
