// Господарські витрати з Poster (build 301): два акаунти Poster → «Витрати» Обігових коштів і «Рентабельності ТТ»; Постачання / Касові зміни / Перекази не беруться
// node tools/mock.js <сайт> 8787; node tools/t-hz.js (вікно бере період з 1-го числа минулого місяця — транзакції імітації за листопад)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}, {id:'ps', name:'Sloyka', ownerFopId:'f1', hours:12}]}), hash:'z3'},
   {owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({posterMap:{'1':'pp', 'p2:1':'ps'}, posterAcc:[{id:'', name:'Pan Beerhoff'}, {id:'p2', name:'Sloyka'}], saPosV:2}), hash:'d3'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) }); await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ nosql: false, key: '' }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 await p.addInitScript(() => { if(!localStorage.getItem('grafik-poster')) localStorage.setItem('grafik-poster', JSON.stringify({ token: '222:8888pan', accs:[{id:'', tok:'222:8888pan', name:'Pan Beerhoff'}, {id:'p2', tok:'111:9999abc', name:'Sloyka'}] })); });
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 await p.evaluate(() => { S.month = '2026-12'; S.tab = 'obig'; S.obPt = 'ps'; render(); }); await sleep(400);
 await p.click('#obHz'); await p.click('#hzLoad'); await sleep(5000);
 const prev = await p.evaluate(() => document.getElementById('hzPrev').innerText.replace(/\s+/g, ' '));
 ok(/Господарські витрати/.test(prev) && /Реклама/.test(prev), 'у вікні категорії витрат: ' + prev.slice(0, 300));
 ok(await p.evaluate(() => document.querySelector('[data-hzacc="p2"]').value === 'ps' && document.querySelector('[data-hzacc=""]').value === 'pp'), 'акаунт Sloyka → Sloyka, основний → Pan');
 ok(await p.evaluate(() => { const s = document.querySelector('[data-hzcat="постачання"]'); return s && s.disabled && !s.checked; }), '«Постачання» не можна вибрати');
 ok(await p.evaluate(() => document.querySelector('[data-hzcat="господарські витрати"]').checked && !document.querySelector('[data-hzcat="реклама"]').checked), 'типово лише «Господарські витрати»');
 ok(await p.evaluate(() => document.getElementById('hzScale').value === '100'), 'суми в копійках вгадано');
 await p.click('#dSave'); await sleep(800);
 const sl = await p.evaluate(() => { const O = obMonth(ptById('ps'), '2026-11'); return O.rows.filter(r=>r.src==='hz').map(r=>r.name+'='+r.sum).join(','); });
 ok(sl === 'Господарські витрати (Poster)=20', 'Sloyka: 20,00 госп. витрат (без постачання, змін, переказів, видаленої): ' + sl);
 const pn = await p.evaluate(() => prMonth(ptById('pp'), '2026-11').ex.rows['Господарські витрати (Poster)']);
 ok(pn === 50, '«Рентабельність ТТ» Pan: 50,00 — ' + pn);
 ok(await p.evaluate(() => { const M = prMonth(ptById('ps'), '2026-12'); const O = obMonth(ptById('ps'), '2026-12'); return M.fin === O.saldo; }), 'фінрезультат = сальдо Обігових');
 const log = (await (await fetch(BASE + '__po', { method:'POST', body: '{}' })).json()).log;
 ok(log.some(x => x.m === 'finance.getTransactions' && x.acc === 'p2') && log.some(x => x.m === 'finance.getTransactions' && x.acc === ''), 'транзакції з обох акаунтів через сервер');
 await p.evaluate(() => { S.tab = 'profit'; S.prPt = 'pp'; S.month = '2026-11'; render(); }); await sleep(300);
 ok(/Господарські витрати \(Poster\)/.test(await p.evaluate(() => document.getElementById('view').innerText)), 'рядок у «Рентабельності ТТ»');
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })();
