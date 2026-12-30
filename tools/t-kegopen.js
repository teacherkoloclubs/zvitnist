// «Термін КЕГ» build 503: нові постачання з’являються без кнопки (node tools/mock.js <сайт> 8787; node tools/t-kegopen.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{ const po = async o => (await (await fetch(BASE + '__po', { method:'POST', body: JSON.stringify(o || {}) })).json()), iso = m => new Date(Date.now() + m * 6e4).toISOString();
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}]}), hash:'k1'}]) });
 await po({ key:'111:8888abc', toks:{ '':'111:8888abc' }, keg:true });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); let bad = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if(!c) bad++; };
 const p = await (await br.newContext({ viewport:{ width:1400, height:900 } })).newPage(); p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.addInitScript(() => { if(!localStorage.getItem('grafik-poster')) localStorage.setItem('grafik-poster', JSON.stringify({ token:'111:8888abc', accs:[{ id:'', tok:'111:8888abc', name:'Pan Beerhoff' }] })); });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout:60000 });
 const open = () => p.evaluate(() => { S.tab = 'pan'; S.panSec = 'keg'; render(); }), away = () => p.evaluate(() => { S.tab = 'events'; render(); });
 const idle = () => p.waitForFunction(() => !S.kegBusy && !S.kegOpn && !S.kegFd && !S.poAutoBusy, null, { timeout:90000 }), nSup = async () => (await po()).log.filter(x => x.m === 'storage.getSupplies').length;
 /* автооновлення при запуску лишається окремо: чекаємо, доки воно мине */
 await sleep(10000); await idle();
 await p.evaluate(() => { S.data.panWork.keg = {}; S.kegTry = 0; save(); }); await open(); await p.waitForSelector('[data-keg]', { timeout:60000 }); await idle();
 ok(await p.locator('[data-keg]').count() === 5, 'сторінку відкрито — список завантажився без кнопки');
 let n = await nSup(); await away(); await open(); await sleep(1500); await idle(); ok(await nSup() === n, 'дані свіжі — повторне відкриття Poster не читає');
 const old = m => p.evaluate(m => { const K = kegW(), k = kegRows().active[0].k; delete K.b[k]; delete K.seen[k.split('|').slice(0, 2).join('|')]; K.at = K.da = new Date(Date.now() - m*6e4).toISOString(); S.kegTry = 0; S.kegFdAt = 0; save(); return k; }, m);
 await away(); const k = await old(20); await open(); await p.waitForFunction(k => kegR().b[k], k, { timeout:60000 }); await idle(); ok(await p.locator(`[data-keg="${k}"]`).count() === 1, 'даним 20 хвилин — нове постачання з’явилося саме');
 /* знімок сервера свіжий, але рядків нового постачання в ньому немає */
 await away(); const k2 = await old(30); await po({ kegFeed: iso(-1) }); await p.evaluate(k => { const f = ZV_CLOUD.keg.feed; ZV_CLOUD.keg.feed = async s => { const j = await f(s); (j.accs||[]).forEach(a => { if(a.data) delete a.data.det[k.split('|')[1]]; }); return j; }; }, k2); n = await nSup();
 await open(); await p.waitForFunction(k => kegR().b[k], k2, { timeout:60000 }); await idle(); ok(await nSup() > n && !await p.evaluate(() => S.kegMiss), 'у знімку бракує постачання — сторінка дочитала його з Poster');
 /* під вікном підтвердження не читається */
 await p.evaluate(() => { kegW().at = kegW().da = '2026-01-01T00:00:00Z'; S.kegTry = 0; openDialog('<p>x</p>', () => {}); }); n = await nSup(); await p.evaluate(() => kegStale()); ok(await nSup() === n, 'під відкритим вікном Poster не читається'); await p.evaluate(() => document.getElementById('dlg').close());
 /* збій інших даних Poster не зупиняє КЕГ */
 await p.evaluate(async () => { ZV_CLOUD.keg.feed = async () => ({ accs:[], err:'' }); window.saPosAuto = async () => { throw new Error('збій'); }; await posterAutoAll(); }); ok(await nSup() > n, 'збій чеків Poster не зупиняє «Термін КЕГ»');
 /* введення в пошуку не збивається */
 await p.evaluate(() => { kegW().at = kegW().da = '2026-01-01T00:00:00Z'; S.kegTry = 0; }); await p.fill('#panQ', 'Сид'); await p.evaluate(() => kegStale()); ok(await p.evaluate(() => document.activeElement.id) === 'panQ' && await p.inputValue('#panQ') === 'Сид', 'тихе читання не збиває введення');
 /* build 504: вхід у хмару ще не завершено, сторінка вже з кешу — напряму до Poster не ходимо, помилки немає */
 const dir = []; p.on('request', r => { if(/joinposter\.com/.test(r.url())) dir.push(r.url().split('?')[0]); });
 await sleep(1000); await idle(); await p.evaluate(() => { document.activeElement.blur(); S.kegMsg = null; kegW().at = kegW().da = '2026-01-01T00:00:00Z'; S.kegTry = 0; S.kegMiss = false; ZV_CLOUD.ready = false; render(); }); await sleep(1500);
 ok(!dir.length && await p.evaluate(() => !S.kegMsg && !S.kegTry) && !/Браузер не пускає/.test(await p.locator('main').innerText()), 'до завершення входу прямих запитів і попередження немає');
 await p.evaluate(() => { ZV_CLOUD.ready = true; render(); }); await p.waitForFunction(() => kegR().at > '2026-06', null, { timeout:60000 }); await idle(); ok(true, 'після входу дані оновилися самі');
 /* справжнє перезавантаження з відкритим «Терміном КЕГ» */
 await p.evaluate(() => { kegW().at = kegW().da = '2026-01-01T00:00:00Z'; save(); }); await sleep(3500); await p.reload(); await p.evaluate(() => { S.tab = 'pan'; S.panSec = 'keg'; render(); }); await p.waitForFunction(() => ZV_CLOUD.ready, null, { timeout:60000 }); await p.evaluate(() => { S.tab = 'pan'; S.panSec = 'keg'; render(); });
 await p.waitForFunction(() => kegR().at > '2026-06', null, { timeout:60000 }); await idle(); ok(!dir.length && !await p.evaluate(() => S.kegMsg && S.kegMsg.bad), 'після перезавантаження сторінки дані оновилися, попередження немає');
 /* тихе читання не вдалося — старі дані лишаються, без попередження; кнопка помилку показує */
 await p.evaluate(async () => { ZV_CLOUD.poster.get = async () => { throw new Error('немає зв’язку'); }; kegW().at = kegW().da = '2026-01-01T00:00:00Z'; S.kegTry = 0; S.kegMsg = null; await kegStale(); }); ok(await p.evaluate(() => !S.kegMsg) && await p.locator('[data-keg]').count() > 0, 'невдале тихе читання: список на місці, попередження немає');
 await p.evaluate(() => kegLoad(true)); ok(/немає зв/.test(await p.locator('#kegMsg').innerText()), 'невдале читання кнопкою помилку показує');
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });
