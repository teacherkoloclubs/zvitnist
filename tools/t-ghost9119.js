// build 500: зайві записи каси 9119 за 31.10 і 01.11.2026 прибираються один раз, решта Журналу не змінюється
// node tools/mock.js <сайт> 8787; node tools/t-ghost9119.js
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const xl = (c, k) => ({ c, k, src:'prro-xl', s:c + k }); const by = (reg, c, k) => ({ by:{ [reg]:{ c, k, r:0 } }, src:'prro', c, k, s:c + k });
(async()=>{
 const incZ = { 'f1|2026-10-30|p9':xl(0, 3999), 'f1|2026-10-31|p9':xl(0, 3999), 'f1|2026-10-31|ps':xl(945, 2367), 'f1|2026-11-01|p9':xl(1490, 1015), 'f1|2026-11-01|ps':by('4000209538', 1490, 1015), 'f1|2026-11-02|p9':by('4000214233', 0, 7599) };
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1', hours:12}, {id:'p9', name:'Інтернет-магазин 9119', ownerFopId:'f1', prro:'4000214233', hours:12}]}), hash:'z1'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({incZ}), hash:'d1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const p = await (await br.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 await p.evaluate(() => { S.month = '2026-11'; S.tab = 'sales'; render(); }); await sleep(500);
 const want = { ...incZ }; delete want['f1|2026-10-31|p9']; delete want['f1|2026-11-01|p9'];
 const srt = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k].c, o[k].k]));
 ok(srt(await p.evaluate(() => incZ())) === srt(want), 'прибрано лише 31.10 і 01.11 точки 9119');
 ok(/Прибрано зайві записи ПРРО/.test(await p.evaluate(() => document.getElementById('view').innerText)), 'повідомлення в Журналі');
 const g = await p.evaluate(() => incMonthRows('f1', '2026-11')[0].g2); ok(g === 1490, 'дохід 01.11 — готівка один раз: ' + g);
 await sleep(6000); ok(await p.evaluate(() => !document.getElementById('zcDel')), 'без вікна «Видалити N записів?»');
 const st = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|zv|Доходи/доходи.json'))).json(); ok(st && st.incZ && srt(st.incZ) === srt(want), 'записано в хмару');
 // інші суми чи запис з розбивкою за касою не чіпаються
 const keep = await p.evaluate(() => { const Z = incZ(); Z['f1|2026-11-01|p9'] = {c:1490, k:1000, src:'prro-xl', s:2490}; Z['f1|2026-10-31|p9'] = {by:{'4000214233':{c:0, k:3999, r:0}}, src:'prro', c:0, k:3999, s:3999}; zGhost9119Fix(); return !!Z['f1|2026-11-01|p9'] && !!Z['f1|2026-10-31|p9']; }); ok(keep, 'інші записи не чіпаються');
 await br.close(); console.log(bad ? 'FAILED ' + bad : 'ALL OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.error('FAIL', e); process.exit(1); });
