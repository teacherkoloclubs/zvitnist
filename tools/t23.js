// «Pan BEERhoff» за секретним посиланням без пароля (build 243) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'zv', key:'Працівники/працівники.json', body: JSON.stringify({employees:[{id:'e1', name:'Таємний Працівник'}]}), hash:'s1', ts:1}]) });
 const br = await chromium.launch(); const err = []; 
 const oc = await br.newContext({ viewport: { width: 1400, height: 900 } }); const o = await oc.newPage(); o.on('pageerror', e => err.push('owner ' + e.message)); o.on('dialog', d => d.accept());
 await o.goto(BASE + 'index.html'); await o.fill('#zcEmail', 'a@test.ua'); await o.fill('#zcPass', 'secret123'); await o.click('#zcGo');
 await o.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 await o.evaluate(() => { S.tab = 'pan'; S.panSec = 'drinks'; render(); panDescW().drinks[0].tip = 'ПОРАДА ВЛАСНИКА'; save(); }); await sleep(2500);
 await o.click('#panLinkB'); await sleep(500); await o.click('#panLinkNew'); await sleep(800);
 const url = await o.inputValue('#panLinkU'); console.log('link:', url.replace(/[0-9a-f]{20,}/, '<токен>'));
 await o.screenshot({ path: '/tmp/t23-owner.png' });
 // працівник без входу; на пристрої вже є кеш власника
 const ec = await br.newContext({ viewport: { width: 390, height: 800 } }); const e = await ec.newPage(); e.on('pageerror', x => err.push('link ' + x.message)); e.on('dialog', d => d.accept());
 await e.addInitScript(() => { if(!localStorage.getItem('grafik-data')) localStorage.setItem('grafik-data', JSON.stringify({ employees:[{id:'own1', name:'КЕШ ВЛАСНИКА'}], _ts: 5 })); });
 await e.goto(url); await e.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }); await sleep(1000);
 console.log('link view:', JSON.stringify(await e.evaluate(() => ({ hashGone: !location.hash, tab: S.tab, panOnly: panOnly(), own: panOwn(), tip: panDesc().drinks[0].tip, emps: (S.data.employees||[]).map(x => x.name), linkBtn: !!document.getElementById('panLinkB') }))));
 await e.evaluate(() => { S.panSec = 'cash'; render(); }); await e.fill('[data-den="100"]', '4'); await e.fill('[data-x="c1"]', '400'); await e.click('#panCSave'); await sleep(2500);
 await e.evaluate(() => { panDescW().drinks[0].tip = 'ЗЛАМ'; save(); }); await sleep(2500);
 const desc = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|pan|Pan BEERhoff/описи.json'))).text(); const work = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|pan|Pan BEERhoff/робоче.json'))).text();
 console.log('server: desc owner tip', desc.includes('ПОРАДА ВЛАСНИКА'), 'hacked', desc.includes('ЗЛАМ'), '| cash by link', /"total": ?400/.test(work), '| owner cache intact', (await e.evaluate(() => localStorage.getItem('grafik-data'))).includes('КЕШ ВЛАСНИКА'));
 // власник бачить касу працівника
 await sleep(500); await o.evaluate(() => ZV_CLOUD.pull()); console.log('owner sees link cash:', await o.evaluate(() => ((panWR().cash||{}).log||[]).map(x => x.total + ' ' + x.who).join('; ')));
 // нове посилання — старе не працює; значок без посилання відкриває збережене
 await o.evaluate(() => { S.panLink = null; }); await o.click('#panLinkNew'); await sleep(200); await o.click('#panLinkNew'); await sleep(800);
 await e.goto(BASE + 'index.html'); await sleep(2500); console.log('old link after renew:', await e.evaluate(() => (document.getElementById('zcOv') || {}).textContent || 'no overlay'));
 await e.screenshot({ path: '/tmp/t23-link.png' });
 console.log('ERR', err); await br.close(); })();
