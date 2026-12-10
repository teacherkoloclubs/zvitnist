// «Чеки Poster» без повторних рядків (build 303): у списку акаунтів лишився запис '' з назвою Sloyka без токена в браузері (токен лише на сервері),
// а p2 — Sloyka з токеном → один рядок, без попередження, без подвійного підрахунку (node tools/mock.js <сайт> 8787; node tools/t-poster4.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', prro:'4001566998', hours:12}]}), hash:'z4'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp', 'p2:1':'ps', 'p3:1':'ps'}, posterSpots:{'1':'Sloyka', 'p2:1':'Sloyka', 'p3:1':'Sloyka'}, posterAcc:[{id:'', name:'Sloyka'}, {id:'p2', name:'Sloyka'}, {id:'p3', name:'Sloyka'}], saPosV:2, saPos:{}}), hash:'d4'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) }); await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: false, key: '111:9999abc', toks: { '': '111:9999abc', p3: '111:9999abc' } }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 await p.addInitScript(() => { if(!localStorage.getItem('grafik-poster')) localStorage.setItem('grafik-poster', JSON.stringify({ token: '111:9999abc', saScale: 100, accs: [{ id: 'p2', tok: '111:9999abc', name: 'Sloyka' }] })); });
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sanal'; render(); }); await sleep(400);
 await p.click('#saPos'); await sleep(300);
 ok(await p.evaluate(() => posterAccsAll().map(a => a.id + '=' + a.name).join(',')) === 'p2=Sloyka', 'в списку один акаунт Sloyka: ' + await p.evaluate(() => posterAccsAll().map(a => a.id + '=' + a.name).join(',')));
 await p.click('#saLoad'); await sleep(6000);
 const t = await p.evaluate(() => ({ msg: document.getElementById('saMsg').innerText, n: document.querySelectorAll('#saSpots tbody tr').length, txt: document.getElementById('saSpots').innerText.replace(/\s+/g, ' ').slice(0, 300) }));
 ok(t.n === 1, 'один рядок точки Poster: ' + t.txt);
 ok(!/Виберіть точку/.test(t.msg) && /Чеків за місяць: 20/.test(t.msg), 'без хибного попередження, 20 чеків: ' + t.msg);
 await p.click('#dSave'); await sleep(800);
 const R = await p.evaluate(() => S.data.saPos['ps|2026-12']); ok(R && R.n === 20 && R.s === 2000, 'Sloyka: 20 чеків, 2 000,00 — без подвійного підрахунку: ' + (R && R.n + ' / ' + R.s));
 ok(await p.evaluate(() => !S.data.saPos['pp|2026-12']), 'у Pan нічого з чеків Sloyka');
 const log = (await (await fetch(BASE + '__po', { method:'POST', body: '{}' })).json()).log; ok(log.filter(x => x.m === 'dash.getTransactions').length === 1, 'чеки завантажено один раз: ' + log.map(x => x.m + '@' + x.acc).join(' '));
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
