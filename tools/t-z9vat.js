// «9119» → «Договори з ПДВ» (build 510 / 9119 build 163): замовлення з ПДВ, ФОП-продавець з ПДВ, окремо від «Договорів б/г»
// node tools/mock.js <сайт> 8787; node tools/t-z9vat.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', shot = process.argv[2];
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Перший', short:'КАІ', tax:'2', code:'1111111111'}, {id:'f2', name:'ФОП Другий', short:'КВВ', tax:'3', code:'2222222222'}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1'}]}), hash:'c1'} ];
 const it = (n, p) => [{name:'Насос '+n, art:'a'+n, qty:2, price:p}], D = '2026-12-0';
 rows.push({owner:A, app:'z9119', key:'Замовлення/замовлення.json', body: JSON.stringify({orders:[]}), hash:'s1'},
  {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'k1', name:'ТОВ «Альфа»', edrpou:'32049199'}, {id:'k2', name:'ПП Бета'}]}), hash:'s4'});
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2 });
 let bad = 0; const eq = (a, b, msg) => { const g = JSON.stringify(a) === JSON.stringify(b); console.log((g ? 'OK  ' : 'FAIL') + ' ' + msg + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b))); if(!g) bad++; };
 const open = async page => { const p = await c.newPage(); p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; }); await p.goto(BASE + page); await sleep(1500);
  if(await p.locator('#zcEmail').count()){ await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); }
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }); await sleep(1500); return p; };
 const q = await open('9119.html');
 const R = await q.evaluate(([a, b, d, e]) => { S.data.orders = [{id:'v1', no:71, date:d+1, shipDate:d+2, customerId:'k1', items:a}, {id:'v2', no:72, date:d+3, shipDate:d+4, customerId:'k2', items:b}, {id:'v3', no:73, date:d+5, customerId:'k2', items:b}, {id:'v4', no:74, date:d+5, shipDate:d+5, customerId:'k2', cancel:true, items:b}];
  S.data.n9orders = [{id:'o1', no:1, date:d+1, shipDate:d+2, customerId:'k1', payT:'bg', items:e}]; S.data.seller = Object.assign({}, S.data.seller, {tin:'2222222222'}); S.data.seller9 = Object.assign({}, S.data.seller9, {tin:'1111111111'}); return resultsFile(); }, [it(1,100), it(2,50), D, it(3,10)]);
 eq(R.vat.map(o => o.id + ':' + o.sum), ['v1:200', 'v2:100', 'v3:100'], '9119 передає замовлення з ПДВ без скасованих, сума з ПДВ'); eq(R.bg.map(o => o.id + ':' + o.sum), ['o1:20'], 'б/г окремо, як було');
 await q.close(); const p = await open('index.html');
 await p.evaluate(R => { const x = Object.assign({}, R); delete x.vat; S.data.z9res = x; S.tab = 'z9vat'; render(); }, R); eq(await p.locator('text=версія 163').count(), 1, 'стара 9119 ще не передала — підказка');
 await p.evaluate(R => { S.data.z9res = R; save(); S.tab = 'z9vat'; render(); }, R);
 const st = m => p.evaluate(m => Object.fromEntries(z9bClients(Z9B[m]).flatMap(x => x.orders.map(o => [o.id, o.st]))), m), bdg = id => p.evaluate(id => { const b = document.getElementById(id); return b.hidden ? '' : b.textContent; }, id);
 const s0 = await st('vat'); eq([s0.v1, s0.v2, s0.v3], ['miss','miss','wait'], 'стани'); eq([await bdg('z9bBadge'), await bdg('z9vBadge'), await bdg('z9bBadgeG')], ['1','2','3'], 'числа в меню: б/г, ПДВ, разом');
 eq(await p.evaluate(() => document.querySelector('#tabs button.active span').textContent), 'Договори з ПДВ', 'пункт меню');
 if(shot) await p.screenshot({ path: shot });
 const pdf = (n, t) => ({ name:n, mimeType:'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + t) });
 await p.setInputFiles('[data-bu=v2]', pdf('скан.pdf', 'one')); await sleep(500); eq((await st('vat')).v2, 'inv', 'скан видаткової закриває замовлення');
 eq(await p.evaluate(() => { const r = arcRows().find(x => x.f && x.f.z9b), k = arcFopParts(r); return [k.fid, k.root, k.g, r.kind, r.amonth]; }), ['f2', 'Бухгалтерія', 'Онлайн-продажі 9119', 'Видаткова накладна (ПДВ 9119)', '2026-12'], 'місце в архіві — ФОП з ПДВ');
 await p.click('[data-ba=k1]'); eq([await p.inputValue('#dlgForm [name=party]'), await p.inputValue('#dlgForm [name=partyCode]'), await p.inputValue('#dlgForm [name=fopId]')], ['ТОВ «Альфа»', '32049199', 'f2'], '«+ Договір»: покупець, код і ФОП вписано');
 await p.fill('#dlgForm [name=no]', '15'); await p.click('#dSave'); await sleep(400); eq((await st('vat')).v1, 'miss', 'договір без скану не рахується');
 await p.click('[data-bc]'); await p.setInputFiles('#cfIn', pdf('договір.pdf', 'ctr')); await sleep(400); await p.click('#dSave'); await sleep(400); eq((await st('vat')).v1, 'ctr', 'скан договору закриває'); eq((await st('bg')).o1, 'miss', 'на «Договори б/г» договір іншого ФОП не впливає');
 await p.evaluate(() => { S.z9vf = {st:'', q:''}; render(); }); await p.click('[data-bn="vo:v3"]'); eq((await st('vat')).v3, 'no', '«Не потрібно» для замовлення'); await p.click('[data-bn="vo:v3"]'); eq((await st('vat')).v3, 'wait', '«Повернути»');
 await p.evaluate(() => { S.data.files = []; render(); }); await p.click('[data-bn="vc:k1"]'); eq([(await st('vat')).v1, (await st('bg')).o1], ['no', 'miss'], '«Не потрібно» для покупця не чіпає б/г');
 await p.evaluate(() => { S.tab = 'z9bg'; render(); }); await p.setInputFiles('[data-bu=o1]', pdf('b.pdf', 'two')); await sleep(400); eq(await p.evaluate(() => [S.data.files[0].kind, S.data.files[0].fopId]), ['Видаткова накладна (б/г 9119)', 'f1'], '«Договори б/г» працює як раніше');
 await sleep(4000); await p.reload(); await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv')); await sleep(2500); eq([(await st('vat')).v1, (await st('bg')).o1], ['no', 'inv'], 'після перезавантаження збережено');
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'Усе гаразд'); process.exit(bad ? 1 : 0); })();
