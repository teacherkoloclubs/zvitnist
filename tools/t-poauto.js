// Автооновлення даних Poster по точках (build 304): новий пристрій без токенів у браузері, сторінка «Календар подій» —
// чеки, списання й госп. витрати підтягуються самі з розкладу сервера (zv_po_cached), без живих запитів до Poster
// node tools/mock.js <сайт> 8787; node tools/t-poauto.js
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const now = new Date(), k = now.toISOString().slice(0, 7), old = new Date(Date.now() - 4*3600e3).toISOString();
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', hours:12}]}), hash:'z4'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp', 'p2:1':'ps'}, posterAcc:[{id:'', name:'Pan Beerhoff'}, {id:'p2', name:'Sloyka'}], saPosV:2, poSc:{saScale:100, woScale:100, hzScale:100},
     saPos:{['pp|'+k]:{n:1, s:1, g:{'Пиво світле':['Пиво',1,1,0.5]}, d:{}, w:{}, spots:['1'], at:old}}}), hash:'d4'},
   {owner:A, app:'zv', key:'Рентабельність/рентабельність.json', body: JSON.stringify({obig:{pts:{}, ops:[], kind:{}, m:{}, wo:{list:[], st:{'склад':'ps'}, at:old}, hz:{list:[], cats:{}, acc:{}, x:{}, at:old}}}), hash:'r4'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: false, key: '222:8888pan', toks: {'': '222:8888pan', 'p2': '111:9999abc'}, cache: true, log: [] }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 });
 await p.evaluate(() => { S.tab = 'calendar'; render(); });
 await p.waitForFunction(() => !S.poAutoBusy && S.poCacheHit > 0 && S.data.saPos && S.data.saPos['ps|' + todayS().slice(0,7)], null, { timeout: 60000 }).catch(()=>{}); await sleep(1500);
 const sp = await p.evaluate(() => { const k = todayS().slice(0,7); return { pp: S.data.saPos['pp|'+k], ps: S.data.saPos['ps|'+k] }; });
 ok(sp.ps && Object.keys(sp.ps.g).join() === 'Круасан' && Date.now() - Date.parse(sp.ps.at) < 600e3, 'чеки Sloyka підтягнулись самі (сторінка «Календар»): ' + JSON.stringify(sp.ps && sp.ps.g));
 ok(sp.pp && sp.pp.n > 1, 'чеки Pan оновлено (було 1 чек): ' + (sp.pp && sp.pp.n));
 ok(await p.evaluate(() => obData().hz.list.length > 0 && Date.now() - Date.parse(obData().hz.at) < 600e3), 'госп. витрати оновлено: ' + await p.evaluate(() => obData().hz.list.length));
 ok(await p.evaluate(() => Date.now() - Date.parse(obData().wo.at) < 600e3), 'списання оновлено');
 const log = (await (await fetch(BASE + '__po', { method:'POST', body: '{}' })).json()).log;
 ok(log.some(x => x.m === 'cached:dash.getTransactions' && x.acc === 'p2'), 'чеки з розкладу сервера (zv_po_cached)');
 ok(!log.some(x => x.m === 'dash.getTransactions' || x.m === 'finance.getTransactions'), 'живих запитів до Poster не було: ' + log.filter(x=>!/^cached/.test(x.m)).map(x=>x.m).join(','));
 // без розкладу (старий SQL) — живі запити
 await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ cache: false, log: [] }) });
 await p.evaluate(() => { const k = todayS().slice(0,7); Object.values(S.data.saPos).forEach(R => { R.at = new Date(Date.now() - 4*3600e3).toISOString(); }); S.saAutoTry = {}; return posterAutoAll(); }); await sleep(1500);
 const log2 = (await (await fetch(BASE + '__po', { method:'POST', body: '{}' })).json()).log;
 ok(log2.some(x => x.m === 'dash.getTransactions'), 'без розкладу — звичайні запити');
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
