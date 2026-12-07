// «Pan BEERhoff» (build 241): власник змінює описи, працівник з доступом 'pan' бачить лише цю сторінку, описи не змінює, касу/снеки змінює (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const login = async (br, em) => { const ctx = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR', em, e.message)); p.on('dialog', d => d.accept());
  await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', em); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500); return { ctx, p }; };
(async()=>{
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'zv', key:'Працівники/працівники.json', body: JSON.stringify({employees:[{id:'e1', name:'Таємний Працівник'}]}), hash:'s1', ts:1}]) });
 const tok = (await (await fetch(BASE + 'sb/auth/v1/token?grant_type=password', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({email:'a@test.ua', password:'secret123'}) })).json()).access_token;
 const g = await fetch(BASE + 'sb/rest/v1/rpc/zv_grant', { method:'POST', headers:{'content-type':'application/json', authorization:'Bearer ' + tok}, body: JSON.stringify({p_email:'b@test.ua', p_app:'pan'}) }); console.log('grant', g.status);
 const br = await chromium.launch();
 // власник: змінює опис і робить замовлення
 let { ctx, p } = await login(br, 'a@test.ua');
 await p.evaluate(() => { S.tab = 'pan'; S.panSec = 'drinks'; render(); }); await sleep(300);
 await p.click('#panEd'); await p.fill('tr[data-pd] [data-f="tip"] >> nth=0', 'ПОРАДА ВЛАСНИКА'); await p.press('tr[data-pd] [data-f="tip"] >> nth=0', 'Tab');
 await p.evaluate(() => { const W = panWW(); W.sn = {sups:[{id:'s1', name:'Петько'}], items:[{id:'i1', name:'Анчоус', p:{s1:326}, q:'2'}]}; save(); });
 await sleep(3000);
 const st = await (await fetch(BASE + '__state')).json(); console.log('rows:', st.rows.map(r => r.app + ':' + r.key).join(', '));
 await ctx.close();
 // працівник
 ({ ctx, p } = await login(br, 'b@test.ua'));
 const r = await p.evaluate(() => ({ panOnly: ZV_CLOUD.panOnly, tab: S.tab, visibleNav: [...document.querySelectorAll('#tabs button[data-tab]')].filter(b => b.offsetParent).map(b => b.dataset.tab), emps: (S.data.employees||[]).length,
   tip: panDesc().drinks[0].tip, own: panOwn(), edBtn: !!document.getElementById('panEd'), sn: (panWR().sn||{}).items }));
 console.log('member:', JSON.stringify(r));
 await p.evaluate(() => { S.panSec = 'cash'; render(); }); await p.fill('[data-den="100"]', '3'); await p.fill('[data-x="c1"]', '300'); await p.click('#panCSave'); await sleep(2500);
 // спроба змінити описи в обхід програми — сервер не дає
 await p.evaluate(() => { panDescW().drinks[0].tip = 'ЗЛАМ'; save(); }); await sleep(3000);
 console.log('member err:', await p.evaluate(() => ZV_CLOUD.state.err));
 const body = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|pan|Pan BEERhoff/описи.json'))).text(); console.log('desc on server keeps owner tip:', body.includes('ПОРАДА ВЛАСНИКА'), 'hacked:', body.includes('ЗЛАМ'));
 const wb = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|pan|Pan BEERhoff/робоче.json'))).text(); console.log('cash log saved by member:', /"total": ?300/.test(wb));
 const st2 = await (await fetch(BASE + '__state')).json(); const h1 = {}; st.rows.forEach(x => { h1[x.app + '|' + x.key] = x.hash; }); console.log('zv rows changed by member:', st2.rows.filter(x => x.app === 'zv' && h1['zv|' + x.key] !== x.hash).map(x => x.key).join(', ') || 'жодного');
 await p.screenshot({ path: '/tmp/t22-member.png' });
 await ctx.close(); await br.close(); })();
