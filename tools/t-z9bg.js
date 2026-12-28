// «9119» → «Договори б/г» (build 486 / 9119 build 161): замовлення б/г з 9119, скан договору або видаткової, архів, число в меню
// node tools/mock.js <сайт> 8787; node tools/t-z9bg.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', shot = process.argv[2];
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Перший', short:'КАІ', tax:'2', code:'1111111111'}, {id:'f2', name:'ФОП Другий', short:'КВВ', tax:'3', code:'2222222222'}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1'}]}), hash:'c1'} ];
 const it = (n, p) => [{name:'Насос '+n, art:'a'+n, qty:2, price:p}], D = '2026-12-0';
 const n9orders = [{id:'o1', no:1, date:D+1, shipDate:D+2, payDate:D+2, customerId:'k1', payT:'bg', items:it(1,100)}, {id:'o2', no:2, date:D+3, shipDate:D+4, customerId:'k1', payT:'bg', items:it(2,50)},
  {id:'o3', no:3, date:D+5, shipDate:D+6, customerId:'k2', payT:'bg', items:it(3,10)}, {id:'o4', no:4, date:D+7, customerId:'k3', payT:'bg', items:it(4,10)},
  {id:'o5', no:5, date:D+7, shipDate:D+7, customerId:'k3', payT:'bg', cancel:true, items:it(5,10)}, {id:'o6', no:6, date:D+7, shipDate:D+7, customerId:'k3', payT:'cod', items:it(6,10)}];
 rows.push({owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders, n9cret:[], n9supplies:[], n9returns:[], n9wo:[], seller9:{tin:'1111111111'}}), hash:'s2'},
  {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'k1', name:'ТОВ «Альфа»', edrpou:'32049199', fop:'kai'}, {id:'k2', name:'ПП Бета', fop:'kai'}, {id:'k3', name:'ТОВ Гамма', edrpou:'14360570', fop:'kai'}]}), hash:'s4'});
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
 let bad = 0; const eq = (a, b, msg) => { const g = JSON.stringify(a) === JSON.stringify(b); console.log((g ? 'OK  ' : 'FAIL') + ' ' + msg + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b))); if(!g) bad++; };
 const open = async page => { const p = await c.newPage(); p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; }); await p.goto(BASE + page); await sleep(1500);
  if(await p.locator('#zcEmail').count()){ await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); }
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }); await sleep(1500); return p; };
 const q = await open('9119.html');
 const bg = await q.evaluate(() => resultsFile());
 eq(bg.bg.map(o => o.id + ':' + o.sum), ['o1:200', 'o2:100', 'o3:20', 'o4:20'], '9119 передає лише б/г без скасованих'); eq(bg.bg[0].code, '32049199', 'код покупця');
 await q.close(); const p = await open('index.html');
 await p.evaluate(R => { S.data.z9res = R; save(); S.tab = 'z9bg'; render(); }, bg);
 const st = () => p.evaluate(() => Object.fromEntries(z9bClients().flatMap(x => x.orders.map(o => [o.id, o.st])))), badge = () => p.evaluate(() => { const b = document.getElementById('z9bBadge'); return b.hidden ? '' : b.textContent; });
 const s0 = await st(); eq([s0.o1, s0.o2, s0.o3, s0.o4], ['miss','miss','miss','wait'], 'спочатку бракує трьох'); eq(await badge(), '3', 'число в меню 3');
 if(shot) await p.screenshot({ path: shot });
 const pdf = (n, t) => ({ name:n, mimeType:'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + t) });
 await p.setInputFiles('[data-bu=o1]', pdf('скан.pdf', 'one')); await sleep(500); eq((await st()).o1, 'inv', 'скан видаткової закриває замовлення'); eq((await st()).o2, 'miss', 'але лише своє');
 await p.setInputFiles('[data-bu=o2]', pdf('інша назва.pdf', 'one')); await sleep(500); eq(await p.evaluate(() => S.data.files.map(f => f.z9b)), [['o1','o2']], 'той самий файл не дублюється в архіві');
 eq(await p.evaluate(() => { const r = arcRows().find(x => x.f && x.f.z9b), k = arcFopParts(r); return [k.fid, k.root, k.g, r.kind, r.amonth]; }), ['f1', 'Бухгалтерія', 'Онлайн-продажі 9119', 'Видаткова накладна (б/г 9119)', '2026-12'], 'місце в архіві');
 await p.click('[data-ba=k2]'); eq(await p.inputValue('#dlgForm [name=party]'), 'ПП Бета', '«+ Договір»: покупця вписано'); eq(await p.inputValue('#dlgForm [name=fopId]'), 'f1', 'і ФОП');
 await p.fill('#dlgForm [name=no]', '15'); await p.click('#dSave'); await sleep(400); eq((await st()).o3, 'miss', 'договір без скану не рахується');
 if(shot) await p.screenshot({ path: shot.replace('.png', '-2.png') });
 await p.click('[data-bc]'); await p.setInputFiles('#cfIn', pdf('договір.pdf', 'ctr')); await sleep(400); await p.click('#dSave'); await sleep(400); eq((await st()).o3, 'ctr', 'скан договору закриває замовлення'); eq(await badge(), '', 'числа в меню немає');
 await p.evaluate(() => { S.data.contracts[0].to = '2026-12-04'; render(); }); eq((await st()).o3, 'miss', 'договір закінчився до замовлення'); await p.evaluate(() => { S.data.contracts[0].to = ''; save(); render(); });
 await p.evaluate(() => { S.data.contracts.push({id:'cx', kind:'Договір поставки', no:'9', partyCode:'14360570', party:'Гамма', fopId:'f2'}); S.data.files.push({id:'fx', kind:'Договір', payRefs:['ctr:cx'], name:'x.pdf', mime:'application/pdf', data:'data:application/pdf;base64,AAAA', date:'2026-12-01'}); render(); });
 eq((await st()).o4, 'wait', 'договір іншого ФОП не рахується'); await p.evaluate(() => { S.data.contracts[1].fopId = 'f1'; render(); }); eq((await st()).o4, 'ctr', 'договір знайдено за кодом');
 await p.click('[data-bf=""]'); if(shot) await p.screenshot({ path: shot.replace('.png', '-3.png') });
 await p.fill('#z9bQ', 'бета'); eq(await p.locator('[data-bt]:visible').count(), 1, 'пошук'); await p.fill('#z9bQ', '');
 await sleep(4000); await p.reload(); await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv')); await sleep(2500); const s1 = await st(); eq([s1.o1, s1.o2, s1.o3, s1.o4], ['inv','inv','ctr','ctr'], 'після перезавантаження все збережено');
 await p.evaluate(() => { S.tab = 'z9bg'; S.z9bf = {st:'', q:''}; render(); }); const del = async o => { await p.click(`[data-bd$="|${o}"]`); await p.click(`[data-bd$="|${o}"]`); await sleep(200); };
 await del('o2'); eq(await p.evaluate(() => S.data.files.filter(f => f.z9b).map(f => f.z9b)), [['o1']], 'прибрати скан з одного замовлення'); eq((await st()).o2, 'miss', 'воно знову без документа');
 await del('o1'); eq(await p.evaluate(() => S.data.files.filter(f => f.z9b).length), 0, 'останнє прив’язане — файл зникає з архіву');
 await p.click('[data-bn="o:o1"]'); eq((await st()).o1, 'no', '«Не потрібно» для замовлення'); await p.click('[data-bn="c:k1"]'); eq((await st()).o2, 'no', '«Не потрібно» для покупця'); await p.click('[data-bn="c:k1"]'); eq((await st()).o2, 'miss', 'і назад');
 await p.setViewportSize({ width: 390, height: 800 }); await sleep(500); if(shot) await p.screenshot({ path: shot.replace('.png', '-4.png') });
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'Усе гаразд'); process.exit(bad ? 1 : 0); })();
