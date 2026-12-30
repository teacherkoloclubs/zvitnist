// Банки API (build 244): токен Привату, операції з рядка zv-bank у Журнал продаж, «Звірка післяплати НП» (node tools/mock.js <сайт> 8787; node tools/t-bank.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}], points:[]}), hash:'z1'},
   {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[{id:'n1', no:7, date:'2026-12-01', ttn:'20450000000001', items:[{qty:1, price:700}], cancel:false},
     /* build 501: дату оплати поставила 9119 за реєстром NovaPay, Нова пошта дати переказу не дала */
     {id:'n2', no:8, date:'2026-12-02', ttn:'20450000000002', rcvDate:'2026-12-03', payDate:'2026-12-03', npAuto:{nv:{r:'555', d:'2026-12-03', n:1}}, items:[{qty:2, price:150}], cancel:false}]}), hash:'s2'},
   {owner:A, app:'z9119-np', key:'НП/статуси', body: JSON.stringify({items:{'20450000000001':{c:9, s:'Отримано', cod:700, gmd:'2026-12-02 12:00:00'}}, at:'2026-12-07T10:00:00'}), hash:'n1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 console.log('build', await p.evaluate(() => APP_BUILD), 'fops', await p.evaluate(() => S.data.fops.length));
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'sales'; render(); }); await sleep(300);
 await p.click('#incBank'); await sleep(1200);
 console.log('dlg:', (await p.textContent('#baRows')).replace(/\s+/g, ' ').slice(0, 200));
 await p.fill('[data-batok="f1"]', 'TOKEN'); await p.click('[data-basave="f1"]'); await sleep(9000);
 console.log('msg:', await p.textContent('#baMsg'));
 console.log('ops:', JSON.stringify(await p.evaluate(() => incOps().map(o => [o.id, o.date, o.sum, o.net, o.src]))));
 console.log('balance:', JSON.stringify(await p.evaluate(() => S.data.balances)));
 await p.screenshot({ path: '/tmp/wt/cloud-dlg.png' });
 await p.click('#dCancel'); await p.evaluate(() => { S.tab = 'npcod'; render(); }); await sleep(2500);
 console.log('npcod:', (await p.evaluate(() => document.getElementById('view') ? document.getElementById('view').innerText : document.querySelector('main').innerText)).replace(/\s+/g, ' ').slice(0, 400));
 await p.screenshot({ path: '/tmp/wt/cloud-npcod.png' });
 { const t = await p.evaluate(() => { S.data.incOps = incOps().concat({id:'nv1', fopId:'f1', bank:'Н', date:'2026-12-04', sum:300, net:298.5, text:'Переказ коштів по платежам, прийнятим від населення згідно реєстру № 555 від 03.12.2026'}, {id:'nv2', fopId:'f1', bank:'Н', date:'2026-12-05', sum:90, net:89, text:'Переказ коштів по платежам, прийнятим від населення згідно реєстру № 556 від 05.12.2026'}); render();
    const g = d => { const r = document.querySelector('tr[data-npcd="' + d + '"]'); return r ? r.cells[5].innerText.trim() + ' | ' + r.cells[6].innerText.trim() : ''; }; return [g('2026-12-02'), g('2026-12-03'), g('2026-12-05'), !!document.getElementById('npcHow').open]; });
   /* build 502: число в меню, справи «Помічника», «Перевірено» */
   const u = await p.evaluate(() => { S.data._ts = (S.data._ts || 0) + 1; const n = () => { npcBadge(); return document.getElementById('npcBadge').textContent; }, D = d => { const v = npcOpen().L.find(x => x.d === d); return { d, got: v.v, exp: 0 }; }, a = n(), td = tdNpc().length; npcMark('f1', D('2026-12-05'), true); S.data._ts = (S.data._ts || 0) + 1; return [a, td, n()]; });
   console.log(u[0] === '2' && u[1] === 2 && u[2] === '1' ? 'OK' : 'FAIL', 'число НП:', JSON.stringify(u));
   console.log(/^-700/.test(t[0]) && /^✓/.test(t[1]) && /^\+90/.test(t[2]) && t[3] ? 'OK' : 'FAIL', 'звірка НП:', JSON.stringify(t)); }
 await sleep(2500); const st = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|zv|Доходи/доходи.json'))).json(); console.log('cloud incOps:', JSON.stringify((st && st.incOps || []).map(o => o.id)));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
