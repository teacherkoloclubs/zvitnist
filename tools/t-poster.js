// Poster через сервер (build 297): «Чеки Poster» в «Аналітиці продажів» без SQL → кнопка «Скопіювати SQL Poster», з SQL → чеки через zv_po_ask/zv_po_res (node tools/mock.js <сайт> 8787; node tools/t-poster.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', prro:'4001566998', hours:12}]}), hash:'z1'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp'}, posterSpots:{'1':'Pan Beerhoff'}}), hash:'d1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) }); await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: true, key: '' }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 let direct = 0; await p.route('https://joinposter.com/**', r => { direct++; r.abort(); });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 ok(await p.evaluate(() => APP_BUILD >= 297 && posterSrv()), 'build ≥ 297, Poster через сервер');
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sanal'; render(); }); await sleep(400);
 await p.click('#saPos'); await p.fill('#saTok', '123456:abcdef'); await p.click('#saLoad'); await sleep(1500);
 const m1 = await p.evaluate(() => document.getElementById('saMsg').innerText);
 ok(/SQL Poster/.test(m1) && await p.$('[data-posql]'), 'без SQL: зрозуміле повідомлення і кнопка «Скопіювати SQL Poster»: ' + m1.slice(0, 120));
 await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: false }) });
 await p.click('#saLoad'); await sleep(4000);
 const m2 = await p.evaluate(() => document.getElementById('saMsg').innerText + ' | ' + document.getElementById('saSpots').innerText.replace(/\s+/g, ' '));
 ok(/Чеків за місяць: 40/.test(m2), 'з SQL: 40 чеків через сервер: ' + m2.slice(0, 160));
 ok(await p.evaluate(() => document.querySelector('[data-sasp="2"]').value === 'ps'), 'точка Poster Sloyka → Sloyka');
 await p.click('#dSave'); await sleep(800);
 const v = await p.evaluate(() => document.getElementById('view').innerText.replace(/\s+/g, ' '));
 ok(/Pan BEERhoff \(КВВ\): чеки Poster/.test(v) && /Sloyka \(КАІ\): чеки Poster/.test(v), 'панелі обох точок з чеків Poster');
 ok(/Середній чек 100,00/.test(v), 'середній чек 100,00');
 const log = (await (await fetch(BASE + '__po', { method:'POST', body: '{}' })).json()).log;
 ok(log.some(x => x.m === 'dash.getTransactions' && x.P.include_products === 'true' && x.P.page === '1') && !log.some(x => x.P && x.P.token), 'сервер отримав параметри без токена в params');
 ok(direct === 0, 'напряму до joinposter.com запитів немає');
 await p.screenshot({ path: '/tmp/t/poster-cloud.png', fullPage: true });
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
