// Дублі акаунтів Poster (build 302): дубль «Sloyka» без токена зливається з акаунтом з токеном, паралельні запити не створюють дубль,
// перейменування й видалення акаунта (node tools/mock.js <сайт> 8787; node tools/t-poster3.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', prro:'4001566998', hours:12}]}), hash:'z3'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp', 'p3:1':'ps'}, posterSpots:{'1':'Pan Beerhoff', 'p3:1':'Sloyka'}, posterAcc:[{id:'p2', name:'Sloyka'}, {id:'p3', name:'Sloyka'}], saPosV:2, saPos:{'ps|2026-12':{n:1, s:100, g:{}, d:{}, w:{}, spots:['p3:1'], at:'2026-12-10T20:00:00Z'}}}), hash:'d3'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) }); await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: false, key: '' }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 await p.addInitScript(() => { if(!localStorage.getItem('grafik-poster')) localStorage.setItem('grafik-poster', JSON.stringify({ token: '111:9999abc', saScale: 100, accs: [{ id: 'p2', tok: '111:9999abc', name: 'Sloyka' }] })); });
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sanal'; render(); }); await sleep(400);
 await p.click('#saPos'); await sleep(300);
 const st = await p.evaluate(() => ({ accs: posterAccsAll().map(a => a.id + '=' + a.name).join(','), opts: [...document.querySelectorAll('#saAcc option')].map(o => o.textContent).join('|'), map: S.data.posterMap, spots: S.data.saPos['ps|2026-12'].spots }));
 ok(st.accs === 'p2=Sloyka' && st.opts === 'Sloyka|+ ще акаунт (інший токен)', 'дубль Sloyka прибрано: ' + st.accs + ' / ' + st.opts);
 ok(st.map['p2:1'] === 'ps' && !st.map['p3:1'] && st.map['1'] === 'pp', 'зіставлення точки дубля перенесено на p2: ' + JSON.stringify(st.map));
 ok(JSON.stringify(st.spots) === '["p2:1"]', 'зведення Sloyka посилається на p2:1');
 // паралельні запити з новим токеном того самого акаунта не створюють дубль
 await p.evaluate(async () => { const t = '333:9999xyz'; await Promise.all([posterGet(t, 'access.getSpots'), posterGet(t, 'access.getSpots'), posterGet(t, 'menu.getProducts')]); });
 const n2 = await p.evaluate(() => posterAccsAll().length); ok(n2 === 2, 'паралельні запити: +1 акаунт, без дублів (' + n2 + ')');
 // Pan окремим акаунтом
 await p.evaluate(() => { document.getElementById('dlg').close(); }); await p.click('#saPos'); await sleep(300);
 await p.selectOption('#saAcc', '+'); await p.fill('#saTok', '222:8888pan'); await p.click('#saLoad'); await sleep(7000);
 const accs = await p.evaluate(() => posterAccsAll().map(a => a.id + '=' + a.name).sort().join(','));
 ok(/(^|,)=Pan Beerhoff/.test(accs), 'Pan — окремий (основний) акаунт: ' + accs);
 ok(await p.evaluate(() => document.getElementById('saAcc').value === '+'), 'після завантаження поле «+ ще акаунт» не скидається');
 // перейменувати і видалити
 await p.click('.sa-acc[data-acid="p2"] [data-acren]'); await p.fill('.sa-acc[data-acid="p2"] input', 'Слойка (стара каса)'); await p.click('.sa-acc[data-acid="p2"] button'); await sleep(200);
 ok(await p.evaluate(() => posterAccsAll().find(a => a.id === 'p2').name === 'Слойка (стара каса)' && [...document.querySelectorAll('#saAcc option')].some(o => o.textContent === 'Слойка (стара каса)')), 'перейменування акаунта');
 const other = await p.evaluate(() => posterAccsAll().find(a => a.tok === '333:9999xyz').id);
 await p.click(`.sa-acc[data-acid="${other}"] [data-acdel]`); await p.click(`.sa-acc[data-acid="${other}"] [data-acdel]`); await sleep(200);
 ok(await p.evaluate(t => !posterAccsAll().some(a => a.tok === t), '333:9999xyz'), 'видалення акаунта');
 await p.screenshot({ path: '/tmp/t/poster-accs.png' });
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
