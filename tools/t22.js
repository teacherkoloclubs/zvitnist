// Меню документів у рядку замовлення замість «Р / ВН» (9119 build 55) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const seed = rows => fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
(async()=>{
 const it = n => [{art:'a'+n, name:'Черевики робочі Insight Morgan O2P SRC чорні 28.4 см 43 (Sp000075745)', qty:1, price:2000}];
 const n9orders = [1,2,3,4].map(i=>({id: i%2 ? 'rz-'+(800+i) : 'prom-'+(900+i), no:String(2185+i), date:'2026-12-07', time:'20:0'+i, platform: i%2?'Rozetka':'Prom', city:'Київ', items: it(i),
   mkSt: i%2 ? {st:'1', t:'Обробляється менеджером', g:'1'} : {st:'paid', t:'Оплачено'}, cb: i===2 ? {st:'done', fc:'123'} : undefined}));
 await seed([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s22'}]);
 const br = await chromium.launch();
 for(const w of [1400, 1900]){ const ctx = await br.newContext({ viewport: { width: w, height: 900 } }); const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
  await p.evaluate(() => { const a = document.querySelector('[data-tab="n9orders"]'); if(a) a.click(); }); await sleep(800);
  const r = await p.evaluate(() => { const s = document.querySelector('#view .scroll'); return { build: APP_BUILD, overflow: s.scrollWidth - s.clientWidth, btns: document.querySelectorAll('[data-docm]').length, oldBtns: document.querySelectorAll('#view [data-doc="nak"]').length }; });
  console.log(w, JSON.stringify(r));
  await p.click('tr[data-id] [data-docm]'); await sleep(300);
  console.log('menu:', (await p.textContent('.dmenu')).replace(/\s+/g,' '), 'dialogOpen:', await p.evaluate(() => !!document.querySelector('#dlg[open], dialog[open]')));
  await p.screenshot({ path: `/tmp/t22-${w}.png` });
  await p.keyboard.press('Escape'); console.log('closed by Esc:', !(await p.$('.dmenu')));
  await p.click('tr[data-id] [data-docm]'); await sleep(200); await p.click('.dmenu button[data-k="nak"]'); await sleep(800);
  console.log('after nak: menu gone', !(await p.$('.dmenu')), 'pages', ctx.pages().length, 'docTitle', await p.evaluate(() => (document.querySelector('#docWin, .doc-ov, #dlg h3, dialog[open] h3')||{}).textContent || ''));
  await ctx.close(); }
 await br.close(); })();
