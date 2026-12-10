// Кілька акаунтів Poster (build 299): токен Sloyka у старому єдиному полі, точки Poster «1» в обох акаунтах, неправильне зведення saPos
// → Sloyka стає додатковим акаунтом (p2:1), Pan — основним; чеки кожного акаунта у своїй точці (node tools/mock.js <сайт> 8787; node tools/t-poster2.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', prro:'4001566998', hours:12}]}), hash:'z2'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp'}, posterSpots:{'1':'Sloyka'}, posterSales:{'f2|2026-11-03|1':{cash:10, card:20}}, saPos:{'pp|2026-12':{n:5, s:500, g:{'Круасан':['Випічка',5,500,300]}, d:{}, w:{}, spots:['1'], at:'2026-12-10T20:00:00Z'}}}), hash:'d2'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) }); await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: false, key: '' }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 await p.addInitScript(() => { if(!localStorage.getItem('grafik-poster')) localStorage.setItem('grafik-poster', JSON.stringify({ token: '111:9999abc', saScale: 100 })); });
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sanal'; render(); }); await sleep(400);
 ok(await p.evaluate(() => !S.data.saPos['pp|2026-12'] && S.data.saPosV === 2), 'неправильне зведення Pan (товари Sloyka) очищено');
 await p.click('#saPos'); await p.click('#saLoad'); await sleep(4000);
 ok(await p.evaluate(() => posterAccsAll().map(a => a.id + '=' + a.name).join(',')) === 'p2=Sloyka', 'акаунт з токеном Sloyka став додатковим p2: ' + await p.evaluate(() => JSON.stringify(posterAccsAll())));
 ok(await p.evaluate(() => document.querySelector('[data-sasp="p2:1"]') && document.querySelector('[data-sasp="p2:1"]').value === 'ps'), 'точка Poster Sloyka (p2:1) → Sloyka');
 // другий акаунт — Pan
 await p.selectOption('#saAcc', '+'); await p.fill('#saTok', '222:8888pan'); await p.click('#saLoad'); await sleep(6000);
 const accs = await p.evaluate(() => posterAccsAll().map(a => a.id + '=' + a.name).sort().join(','));
 ok(accs === '=Pan Beerhoff,p2=Sloyka', 'Pan — основний акаунт, Sloyka — p2: ' + accs);
 ok(await p.evaluate(() => document.querySelector('[data-sasp="1"]').value === 'pp'), 'точка Poster «1» основного акаунта → Pan BEERhoff');
 await p.click('#dSave'); await sleep(800);
 const v = await p.evaluate(() => document.getElementById('view').innerText.replace(/\s+/g, ' '));
 const S2 = await p.evaluate(() => S.data.saPos);
 ok(S2['pp|2026-12'] && Object.keys(S2['pp|2026-12'].g).join() === 'Пиво світле', 'у Pan лише пиво: ' + Object.keys((S2['pp|2026-12']||{}).g||{}));
 ok(S2['ps|2026-12'] && Object.keys(S2['ps|2026-12'].g).join() === 'Круасан', 'у Sloyka лише круасани: ' + Object.keys((S2['ps|2026-12']||{}).g||{}));
 const log = (await (await fetch(BASE + '__po', { method:'POST', body: '{}' })).json()).log;
 ok(log.some(x => x.acc === 'p2') && log.some(x => x.acc === ''), 'сервер отримує номер акаунта (p_acc)');
 ok(await p.evaluate(() => S.data.posterSales['f2|2026-11-03|1'] && S.data.posterMap['1'] === 'pp'), 'старі дані Pan (без префікса) не зачеплено');
 ok(await p.$$eval('details.sa-p', L => L.length) === 2, 'дві компактні панелі точок');
 await p.screenshot({ path: '/tmp/t/poster-2acc.png', fullPage: true });
 await p.click('#saFold'); await sleep(200); ok(await p.$$eval('details.sa-p[open]', L => L.length) === 0, '«Згорнути всі»');
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
