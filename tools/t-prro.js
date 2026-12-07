// ПРРО через API (build 247): чеки каси Checkbox з рядка z9119-cb 'Checkbox/чеки' → «Журнал продаж» (node tools/mock.js <сайт> 8787; node tools/t-prro.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const it = (id, t, sum, pay, so, extra) => [id, Object.assign({ t, s:'DONE', sum, pay, so, cr: so + 'T12:00', fn:'4000214233' }, extra || {})];
(async()=>{
 const items = Object.fromEntries([
   it('a1', 'SELL', 70000, [{ t:'CASHLESS', l:'Післяплата Нова пошта', v:70000 }], '2026-12-02'),
   it('a2', 'SELL', 15050, [{ t:'CASH', v:20000 }], '2026-12-02', { rs: 4950 }),
   it('a3', 'RETURN', 30000, [{ t:'CASHLESS', v:30000 }], '2026-12-03'),
   it('a4', 'SELL', 12345, [{ t:'CASHLESS', v:12345 }], '2026-12-03', { s:'ERROR' }),
   it('a5', 'SERVICE_IN', 50000, [{ t:'CASH', v:50000 }], '2026-12-03'),
   it('a6', 'SELL', 99900, [{ t:'CASHLESS', v:99900 }], '2026-11-28'),
   it('a7', 'SELL', 20000, [{ t:'CASHLESS', v:20000 }], '2026-12-05', { fn:'' }) ]);
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}], points:[{id:'p9', name:'Інтернет-магазин 9119', ownerFopId:'f1', prro:'4000214233', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', prro:'4001566998', hours:12}]}), hash:'z1'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({incZ:{'f1|2026-11-28|p9':{by:{'4000214233':{c:0, k:999, r:0}}, src:'prro', c:0, k:999, s:999}}}), hash:'d1'},
   {owner:A, app:'z9119-cb', key:'Checkbox/чеки', body: JSON.stringify({ type:'z9119-cb', at:'2026-12-07T21:00:00', items }), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 const Z = await p.evaluate(() => incZ());
 ok(JSON.stringify(Z['f1|2026-12-02|p9'] && Z['f1|2026-12-02|p9'].by['4000214233']) === JSON.stringify({c:150.5, k:700, r:0, api:1}), '02.12: готівка з решти 150,50, б/г 700 ' + JSON.stringify(Z['f1|2026-12-02|p9']));
 ok(Z['f1|2026-12-03|p9'] && Z['f1|2026-12-03|p9'].r === 300 && Z['f1|2026-12-03|p9'].c === 0 && Z['f1|2026-12-03|p9'].k === 0, '03.12: лише повернення 300 (ERROR і службове внесення не рахуються)');
 ok(Z['f1|2026-11-28|p9'] && Z['f1|2026-11-28|p9'].k === 999 && !Z['f1|2026-11-28|p9'].by['4000214233'].api, 'листопад не змінюється (до 01.12.2026)');
 ok(Z['f1|2026-12-05|p9'] && Z['f1|2026-12-05|p9'].k === 200, 'чек без фіскального № → точка 9119');
 ok(!Object.keys(Z).some(k => k.includes('|ps')), 'Слойка не зачеплена');
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sales'; render(); }); await sleep(500);
 const txt = await p.evaluate(() => document.getElementById('view').innerText.replace(/\s+/g, ' '));
 ok(/Каса Checkbox інтернет-магазину 9119 заповнюється сама/.test(txt), 'підказка в Журналі');
 ok(/Звірка з Excel ПРРО до 01\.12: 1 дн\. збігаються/.test(txt), 'звірка листопада з Excel');
 ok(/Чеки Checkbox у хмарі: 28\.11\.2026–05\.12\.2026, 5 шт/.test(txt), 'період чеків у хмарі');
 ok(/SLOYKA|Sloyka/.test(txt), 'Слойка показана в Журналі без даних');
 ok(/02\.12 Ср 150,50 700,00/.test(txt.replace(/[\u00a0\u202f]/g, ' ')), 'рядок 02.12 у журналі: готівка 150,50, б/г 700,00');
 const n2 = await p.evaluate(() => prroApiApply(ZV_CLOUD.prro ? {} : {})); ok(n2 === 0, 'повторне застосування без змін');
 // закритий місяць не міняється
 const n3 = await p.evaluate(() => { S.data.mLock = {'2026-12':1}; const r = prroApiApply({x:{t:'SELL', s:'DONE', sum:100, pay:[{t:'CASH', v:100}], so:'2026-12-06', fn:'4000214233'}}); delete S.data.mLock['2026-12']; return r; }); ok(n3 === 0, 'закритий місяць не змінюється');
 await p.screenshot({ path: '/tmp/t-prro.png' });
 await sleep(2500); const st = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|zv|Доходи/доходи.json'))).json();
 ok(st && st.incZ && st.incZ['f1|2026-12-02|p9'], 'записано в хмару');
 await br.close(); console.log(bad ? 'FAILED ' + bad : 'ALL OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.error('FAIL', e); process.exit(1); });
