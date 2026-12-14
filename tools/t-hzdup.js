// build 357: та сама транзакція Poster під двома номерами акаунта (старий p2 і поточний p3 Sloyka) — рахується й зберігається один раз
// node tools/mock.js <сайт> 8787; node tools/t-hzdup.js
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const tx = (acc, n, date, tm, sum, cat) => ({id: acc + ':' + n, acc, date, tm, sum, cat, note:''});
const list = [tx('p2', 101, '2026-12-01', '20:59', 36, 'Прибирання'), tx('p3', 101, '2026-12-01', '20:59', 36, 'Прибирання'),
  tx('p2', 102, '2026-12-02', '19:09', 20, 'Прибирання'), tx('p3', 102, '2026-12-02', '19:09', 20, 'Прибирання'),
  tx('p3', 103, '2026-12-03', '18:12', 300, 'Прибирання'), tx('p3', 104, '2026-12-03', '18:12', 300, 'Прибирання'), // різні № — лишаються обидві з позначкою
  tx('', 101, '2026-12-01', '20:59', 36, 'Прибирання')]; // той самий № в іншому акаунті (Pan) — не чіпати
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', hours:12}]}), hash:'z3'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp', 'p3:1':'ps'}, posterAcc:[{id:'', name:'Pan Beerhoff'}, {id:'p3', name:'Sloyka'}], saPosV:2}), hash:'d3'},
   {owner:A, app:'zv', key:'Рентабельність/рентабельність.json', body: JSON.stringify({obig:{hz:{list, cats:{'прибирання':true}, acc:{'p2':'ps', 'p3':'ps', '':'pp'}, x:{}, at:'2026-12-14T10:00:00Z'}}}), hash:'r3'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const p = await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'obig'; S.obPt = 'ps'; render(); }); await sleep(800);
 const ids = await p.evaluate(() => S.data.obig.hz.list.map(x=>x.id).sort().join(','));
 ok(ids === ':101,p3:101,p3:102,p3:103,p3:104', 'у даних прибрано копії p2: ' + ids);
 const sl = await p.evaluate(() => obMonth(ptById('ps'), '2026-12').rows.filter(r=>r.src==='hz').map(r=>r.sum)); ok(sl.reduce((a,b)=>a+b,0) === 656 && sl.length === 4, 'Sloyka: 36+20+300+300 = 656: ' + sl);
 const pn = await p.evaluate(() => obMonth(ptById('pp'), '2026-12').rows.filter(r=>r.src==='hz').map(r=>r.sum)); ok(pn.join() === '36', 'Pan не зачеплено: ' + pn);
 const log = await p.evaluate(() => S.data.obig.hz.dupLog); ok(log && log.length === 1 && log[0].n === 2 && log[0].sum === 56 && log[0].by['ps|2026-12'][1] === 56, 'журнал прибраного: ' + JSON.stringify(log));
 ok(/Прибрано дублі господарських витрат з Poster.*2 на 56,00/.test(await p.evaluate(() => document.getElementById('view').innerText.replace(/\s+/g,' '))), 'повідомлення на сторінці');
 const tw = await p.evaluate(() => obHzRows(ptById('ps'), '2026-12').filter(r=>/дві однакові/.test(r.sub)).length); ok(tw === 2, 'дві різні транзакції 300 позначено: ' + tw);
 await p.evaluate(() => { S.tab = 'exptt'; render(); }); await sleep(500);
 const pr = await p.evaluate(() => prMonth(ptById('ps'), '2026-12').ex.hz); ok(pr === 656, 'Рентабельність Sloyka 656: ' + pr);
 await sleep(25000); ok(await p.evaluate(() => !document.getElementById('zcDel')), 'без вікна «Видалити N записів?»');
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
