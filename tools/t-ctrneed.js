// Звірка договорів з постачальниками (build 485): позначка «потрібен / не потрібен» для пари постачальник × ФОП, стан, число в меню
// node tools/mock.js <сайт> 8787; node tools/t-ctrneed.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', shot = process.argv[2];
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Перший', short:'КАІ', tax:'2'}, {id:'f2', name:'ФОП Другий', short:'КВВ', tax:'3'}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1'}]}), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1300, height: 800 }, deviceScaleFactor: 2 }); const p = await c.newPage();
 let bad = 0; const eq = (a, b, msg) => { const g = JSON.stringify(a) === JSON.stringify(b); console.log((g ? 'OK  ' : 'FAIL') + ' ' + msg + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b))); if(!g) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 const login = () => p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }).then(() => sleep(1500));
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await login();
 await p.evaluate(() => { S.data.suppliers = [{id:'s1', name:'ТОВ Альфа', code:'32049199', fops:['f1','f2']}, {id:'s2', name:'ТОВ Бета', fops:['f1']}, {id:'s3', name:'ТОВ Гамма', fops:['f1']}, {id:'s4', name:'ТОВ Дельта', fops:[]}, {id:'s5', name:'ТОВ Епсилон', fops:['f2']}];
  S.data.contracts = [{id:'c3', kind:'Договір поставки', no:'7', date:'2024-01-01', fopId:'f1', supplierId:'s3', to:'2025-01-01'}, {id:'c5', kind:'Додаткова угода', no:'1', date:'2024-01-01', fopId:'f2', supplierId:'s5'}]; S.data.month = S.month; save(); S.tab = 'suppliers'; render(); });
 const st = () => p.evaluate(() => Object.fromEntries(ctrPairs().map(x => [x.s.id + '|' + x.k, x.st]))); const badge = id => p.evaluate(i => { const b = document.getElementById(i); return b.hidden ? '' : b.textContent; }, id);
 const need = (k, v) => p.selectOption(`[data-cneed="${k}"]`, v);
 eq(await st(), {'s1|f1':'und', 's1|f2':'und', 's2|f1':'und', 's3|f1':'und', 's4|_':'und', 's5|f2':'und'}, 'спочатку нічого не вказано'); eq(await badge('ctrBadge'), '', 'числа в меню немає');
 await need('s1|f1', 'потрібен'); await need('s1|f2', 'не потрібен'); await need('s3|f1', 'потрібен'); await need('s4|_', 'потрібен'); await need('s5|f2', 'потрібен');
 eq(await st(), {'s1|f1':'miss', 's1|f2':'no', 's2|f1':'und', 's3|f1':'end', 's4|_':'miss', 's5|f2':'miss'}, 'стани; додаткова угода без договору не рахується'); eq(await badge('ctrBadge'), '4', 'число в меню 4');
 if(shot) await p.screenshot({ path: shot });
 await p.click('[data-cadd="s1|f1"]'); eq(await p.inputValue('#dlgForm [name=party]'), 'ТОВ Альфа', '«немає · додати» відкриває новий договір з постачальником'); eq(await p.inputValue('#dlgForm [name=fopId]'), 'f1', 'і з потрібним ФОП');
 await p.fill('#dlgForm [name=no]', '15'); await p.click('#dSave'); await sleep(300); eq((await st())['s1|f1'], 'ok', 'після внесення договір є'); eq(await badge('ctrBadge'), '3', 'число в меню 3');
 await p.evaluate(() => { S.data.contracts.push({id:'c3a', kind:'Додаткова угода', no:'2', fopId:'f1', supplierId:'s3', to:'2099-01-01'}); render(); }); eq((await st())['s3|f1'], 'ok', 'чинна додаткова угода продовжує договір');
 await p.click('[data-cflt="bad"]'); eq(await p.locator('tr[data-sup]').count(), 2, 'фільтр «треба укласти»');
 await p.click('[data-cflt="und"]'); eq(await p.locator('tr[data-sup]').count(), 1, 'фільтр «не вказано»'); await p.click('[data-cbulk="не потрібен"]'); eq((await st())['s2|f1'], 'und', 'перший клік лише просить підтвердити'); await p.click('[data-cbulk="не потрібен"]'); eq((await st())['s2|f1'], 'no', 'позначка всім показаним');
 await p.click('[data-cflt=""]'); await p.click('tr[data-sup=s4] td:first-child'); await p.check('#dlgForm [data-sfop=f2]'); eq(await p.inputValue('#dlgForm [data-cnd=f2]'), 'потрібен', 'картка: позначка переходить на прикріплений ФОП'); await p.check('#dlgForm [data-sfop=f1]'); await p.selectOption('#dlgForm [data-cnd=f1]', 'не потрібен');
 if(shot) await p.screenshot({ path: shot.replace('.png', '-2.png') });
 await p.click('#dSave'); await sleep(300); const s4 = await st(); eq([s4['s4|f1'], s4['s4|f2']], ['no', 'miss'], 'картка: збережено окремо для кожного ФОП');
 await p.evaluate(() => { S.tab = 'contracts'; render(); }); await p.click('#ctrGoMiss'); eq(await p.evaluate(() => S.tab + S.supF.ctr), 'suppliersbad', 'з «Договорів» — до списку');
 const vis = () => p.evaluate(() => ['ctrBadge', 'ctrBadgeG'].map(x => document.getElementById(x).offsetParent !== null));
 await p.evaluate(() => { const g = document.getElementById('ctrBadgeG').closest('.nav-sec'); if(g.classList.contains('closed')) g.querySelector('.nav-g').click(); }); eq(await vis(), [true, false], 'розкрита група: число біля «Постачальники»');
 await p.evaluate(() => { S.tab = 'payplan'; render(); const g = document.getElementById('ctrBadgeG').closest('.nav-sec'); if(!g.classList.contains('closed')) g.querySelector('.nav-g').click(); }); eq(await vis(), [false, true], 'згорнута група: число біля «Постачання»');
 if(shot) await p.screenshot({ path: shot.replace('.png', '-3.png') });
 await sleep(4000); await p.reload(); await login(); eq((await st())['s4|_'] || (await st())['s4|f2'], 'miss', 'після перезавантаження позначки збережено');
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'Усе гаразд'); process.exit(bad ? 1 : 0); })();
