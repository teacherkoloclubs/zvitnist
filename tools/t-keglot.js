// «Термін КЕГ» build 513: накладну в Poster виправили, не змінивши суми, — залишок має перейти на правильну партію (node tools/mock.js <сайт, повний шлях> 8787; node tools/t-keglot.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{ const po = async o => (await (await fetch(BASE + '__po', { method:'POST', body: JSON.stringify(o || {}) })).json()), iso = m => new Date(Date.now() + m * 6e4).toISOString();
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}]}), hash:'k1'}]) });
 await po({ key:'111:8888abc', toks:{ '':'111:8888abc' }, keg:true, kegSwap:{ '1':'23' } });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); let bad = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if(!c) bad++; };
 const p = await (await br.newContext({ viewport:{ width:1400, height:900 }, deviceScaleFactor:2 })).newPage(); p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.addInitScript(() => { if(!localStorage.getItem('grafik-poster')) localStorage.setItem('grafik-poster', JSON.stringify({ token:'111:8888abc', accs:[{ id:'', tok:'111:8888abc', name:'Pan Beerhoff' }] })); });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout:60000 });
 const idle = () => p.waitForFunction(() => !S.kegBusy && !S.kegOpn && !S.kegFd && !S.poAutoBusy, null, { timeout:90000 }), nSup = async () => (await po()).log.filter(x => x.m === 'storage.getSupply').length;
 const lots = () => p.evaluate(() => JSON.stringify(kegRows().active.filter(x => /\|21$/.test(x.i)).map(x => [x.k.split('|')[1], x.rest])));
 await p.evaluate(() => { S.tab = 'pan'; S.panSec = 'keg'; render(); }); await sleep(9000); await p.waitForFunction(() => kegR().at, null, { timeout:60000 }); await idle();
 ok(await lots() === '[["5",10],["2",30]]', 'до виправлення накладної 10 л припадає на стару партію № 5: ' + await lots());
 await po({ kegSwap:{} });
 /* тихе читання: звіряє найдавніше прочитані постачання, сьогоднішні не чіпає */
 let n = await nSup(); await p.evaluate(() => kegLoad(false)); ok(await nSup() === n, 'щойно прочитані постачання тихе читання не повторює');
 await p.evaluate(() => { const K = kegW(); Object.keys(K.rd).forEach(k => { K.rd[k] = new Date(Date.now() - 30*36e5).toISOString(); }); }); await p.evaluate(() => kegLoad(false)); ok(await lots() === '[["1",10],["2",30]]', 'через добу тихе читання саме переносить 10 л на партію № 1: ' + await lots());
 /* кнопка — одразу */
 await po({ kegSwap:{ '1':'23' } }); await p.evaluate(() => { const K = kegW(); Object.keys(K.rd).forEach(k => { K.rd[k] = new Date(Date.now() - 20*6e4).toISOString(); }); }); await p.click('#kegGo'); await p.waitForFunction(() => S.kegBusy); await idle(); ok(await lots() === '[["5",10],["2",30]]', '«Оновити з Poster» перечитує всі постачання'); await po({ kegSwap:{} });
 /* дані попередньої версії: один раз читається все, навіть коли знімок сервера свіжий */
 await po({ kegFeed: iso(-1) }); await p.evaluate(() => { const K = kegW(); delete K.fu; K.rd = {}; K.at = K.da = new Date().toISOString(); S.kegTry = 0; return kegStale(); }); await idle(); ok(await lots() === '[["1",10],["2",30]]' && await p.evaluate(() => kegR().fu === KEG_FU), 'після оновлення програми все перечитано один раз'); n = await nSup(); await p.evaluate(() => { S.kegTry = 0; return kegStale(); }); ok(await nSup() === n, 'вдруге — ні');
 /* знімок сервера з давнішими рядками не затирає щойно прочитане */
 await p.evaluate(() => { const f = ZV_CLOUD.keg.feed; ZV_CLOUD.keg.feed = async s => { const j = await f(s); (j.accs||[]).forEach(a => { if(a.data) Object.values(a.data.det).forEach(L => L.forEach(x => { x.supply_ingredient_num = 1; })); }); return j; }; }); await po({ kegFeed: iso(2) }); await p.evaluate(() => kegFeed(true)); ok(await lots() === '[["1",10],["2",30]]' && await p.evaluate(() => Object.values(kegR().b).some(x => x.q === 50)), 'старіші рядки знімка не затирають прочитаного напряму');
 await p.evaluate(() => render()); const t = await p.locator('.keg-lots').first().innerText(); ok(/Залишок у Poster разом 40 л\. Партії: .*30 л з 30 л; .* — 10 л з 30 л/.test(t), 'у картці видно всі партії: ' + t);
 for(const w of [1400, 1160, 390]){ await p.setViewportSize({ width:w, height:900 }); await sleep(200); ok(await p.evaluate(() => [...document.querySelectorAll('.keg-c')].every(c => c.scrollWidth <= c.clientWidth + 1)), 'картки вміщуються, ' + w); if(w === 1400) await p.locator('.keg-c').first().screenshot({ path:'/tmp/w/keglot.png' }); }
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });
