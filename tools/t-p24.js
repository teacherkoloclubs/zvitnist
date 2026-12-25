// Платіж у Приват24 з «Плану оплат» (build 270): node tools/mock.js <абсолютний шлях сайту> 8787; node tools/t-p24.js
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if(!c) process.exitCode = 1; };
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}, {id:'f2', name:'ФОП Другий', short:'КВВ', tax:'3', code:'1234567891'}], points:[]}), hash:'z1'},
   {owner:A, app:'zv', key:'Облік товарних запасів/накладні-і-постачальники.json', body: JSON.stringify({suppliers:[{id:'s1', name:'ТОВ "Постачальник"', code:'31316718', iban:'UA213223130000026007233566001', fops:['f1']}, {id:'s2', name:'ТОВ "Без IBAN"', code:'', fops:['f1']}],
     invoices:[{id:'i1', fopId:'f1', kind:'накладна', date:'2026-12-03', entryDate:'2026-12-03', no:'101', supplierId:'s1', sumIn:1234.5, sumOut:0, payable:true, paid:false},
               {id:'i2', fopId:'f1', kind:'накладна', date:'2026-12-04', entryDate:'2026-12-04', no:'7', supplierId:'s2', sumIn:500, sumOut:0, payable:true, paid:false},
               {id:'i3', fopId:'f2', kind:'накладна', date:'2026-12-04', entryDate:'2026-12-04', no:'8', supplierId:'s1', sumIn:300, sumOut:0, payable:true, paid:false}]}), hash:'z2'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1500, height: 950 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 ok(await p.evaluate(() => APP_BUILD) >= 270, 'build ' + await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'payplan'; render(); }); await sleep(400);
 ok(await p.locator('[data-p24]').count() === 0, 'без підключеного Привату кнопки «Приват24» немає');
 await p.evaluate(async () => { await ZV_CLOUD.bank.saveKey('f1', 'TOKEN', '2026-11-01'); await ZV_CLOUD.bank.refresh(); render(); }); await sleep(1500);
 const n24 = await p.locator('[data-p24]').count(); console.log(await p.evaluate(() => [...document.querySelectorAll('[data-p24]')].map(b => b.closest('tr').cells[0].innerText).join(' / '))); ok(n24 >= 2 && await p.locator('tr', { hasText: 'ТОВ "Постачальник"' }).locator('[data-p24]').count() === 1, 'кнопки «Приват24» лише в рядках КАІ: ' + n24);
 // однакові колонки в усіх таблицях плану
 const widths = await p.evaluate(() => [...document.querySelectorAll('table.pp-t')].map(t => [...t.querySelectorAll('thead th')].map(th => Math.round(th.getBoundingClientRect().width)).join(',')));
 ok(widths.length >= 2 && new Set(widths).size === 1, 'ширини колонок однакові: ' + JSON.stringify([...new Set(widths)]));
 await p.screenshot({ path: '/tmp/wt/p24-plan.png', fullPage: true });
 // build 473: контрольна цифра ЄДРПОУ / РНОКПП і позначка в плані
 const ce = await p.evaluate(() => ({ good: ['43688681','31316718','38324133','33326775','33584049','37193071','36152228','14360570','1234567899',''].map(codeError), bad: ['36396527','31316781','1234567890','1234567'].map(codeError) }));
 ok(ce.good.every(x => !x) && ce.bad.every(Boolean), 'контрольна цифра коду: ' + JSON.stringify(ce));
 ok(!/перевірте код/.test(await p.textContent('#view, main')), 'правильний код — без позначки');
 await p.evaluate(() => { S.data.suppliers.find(x => x.id === 's1').code = '36396527'; render(); }); await sleep(300);
 ok(/перевірте код/.test(await p.locator('table.pp-t tr', { hasText: 'ТОВ "Постачальник"' }).first().textContent()), 'код з опискою — позначка в рядку плану'); await p.screenshot({ path: '/tmp/wt/code-plan.png' });
 await p.evaluate(() => { supEditDialog(S.data.suppliers.find(x => x.id === 's1')); }); await sleep(300); ok(/✕/.test(await p.textContent('input[name=code] + .iban-st')), 'картка постачальника показує описку'); await p.screenshot({ path: '/tmp/wt/code-sup.png' }); await p.click('#dCancel');
 await p.evaluate(() => { S.data.suppliers.find(x => x.id === 's1').code = '31316718'; render(); }); await sleep(300);
 // рядок з реквізитами
 const b1 = p.locator('tr', { hasText: 'ТОВ "Постачальник"' }).locator('[data-p24]').first(); await b1.click(); await sleep(300);
 const v = await p.evaluate(() => ({ payer: bpPayer.value, name: bpName.value, code: bpCode.value, iban: bpIban.value, pur: bpPur.value }));
 ok(v.payer === 'UA00TEST' && v.code === '31316718' && v.iban.replace(/\s/g,'') === 'UA213223130000026007233566001' && /101/.test(v.pur), 'реквізити підставлено: ' + JSON.stringify(v));
 await p.screenshot({ path: '/tmp/wt/p24-dlg.png' });
 await p.click('#bpGo'); await sleep(2500);
 const m1 = await p.textContent('#bpMsg'); ok(/Створено в Приват24, документ № 8165001/.test(m1), 'повідомлення: ' + m1);
 const mk = await p.evaluate(() => Object.values(S.data.bankPays || {})); ok(mk.length === 1 && mk[0].no === '8165001' && mk[0].sum === 1234.5, 'позначка в даних: ' + JSON.stringify(mk));
 // build 472: «Відкрити Приват24 для бізнесу» — сусідня вкладка, та сама при повторному натисканні, номер документа в буфері
 await c.grantPermissions(['clipboard-read', 'clipboard-write']); await c.route('https://otp24.privatbank.ua/**', r => r.fulfill({ contentType: 'text/html', body: '<title>bank</title>bank' }));
 await p.screenshot({ path: '/tmp/wt/p24-open.png' });
 const [bk] = await Promise.all([c.waitForEvent('page'), p.click('#bpOpen')]); await bk.waitForURL(/otp24\.privatbank\.ua/); await bk.evaluate(() => { window.mark = 1; });
 ok(bk.url() === 'https://otp24.privatbank.ua/v3/#!/login', 'відкрито кабінет банку: ' + bk.url());
 ok(await p.evaluate(() => navigator.clipboard.readText()) === '8165001' && /8165001 скопійовано/.test(await p.textContent('#bpMsg')), 'номер документа скопійовано');
 await p.click('#bpOpen'); await sleep(500); ok(c.pages().length === 2 && await bk.evaluate(() => window.mark) === 1, 'повторно — та сама вкладка без перезавантаження');
 await bk.close(); const [bk2] = await Promise.all([c.waitForEvent('page'), p.click('#bpOpen')]); await bk2.waitForURL(/otp24/); ok(true, 'після закриття вкладки відкривається нова'); await bk2.close();
 await p.evaluate(() => { window._wo = window.open; window.open = () => null; }); await p.click('#bpOpen'); ok(/заблокував/.test(await p.textContent('#bpMsg')), 'заблоковане вікно — пояснення'); await p.evaluate(() => { window.open = window._wo; });
 await p.click('#dCancel'); await sleep(300);
 ok(/✓/.test(await p.locator('tr', { hasText: 'ТОВ "Постачальник"' }).locator('[data-p24]').first().textContent()), 'кнопка стала «✓ Приват24»');
 await p.locator('tr', { hasText: 'ТОВ "Постачальник"' }).locator('[data-p24]').first().click(); await sleep(300);
 ok(/уже створено/.test(await p.textContent('#dlgForm')) && (await p.textContent('#bpGo')) === 'Створити ще раз', 'повторне відкриття попереджає'); ok(await p.isVisible('#bpOpen'), 'у вже створеному платежі кнопка банку є');
 await p.click('#dCancel'); await sleep(200);
 // без IBAN: помилка перевірки, потім дописати й запам’ятати
 await p.locator('tr', { hasText: 'Без IBAN' }).locator('[data-p24]').first().click(); await sleep(300); ok(!await p.isVisible('#bpOpen'), 'до створення кнопки банку немає');
 await p.click('#bpGo'); await sleep(300); const m2 = await p.textContent('#bpMsg'); ok(/код отримувача/.test(m2) && /IBAN/.test(m2), 'перевірка порожніх полів: ' + m2);
 // build 473: описка в коді отримувача — платіж не створюється, поки код не виправлено або не підтверджено
 await p.fill('#bpCode', '36396527'); ok(/не сходиться контрольна цифра/.test(await p.textContent('#bpCode + .iban-st')), 'описку в коді видно під полем');
 await p.fill('#bpIban', 'UA743052990000026007233566001'); await p.click('#bpGo'); await sleep(300);
 ok(/Платіж не створено/.test(await p.textContent('#bpMsg')) && await p.textContent('#bpGo') === 'Усе одно створити' && await p.evaluate(() => Object.keys(S.data.bankPays).length) === 1 && !await p.evaluate(() => S.data.suppliers.find(x => x.id === 's2').code), 'платіж з опискою в коді зупинено, картку не змінено');
 await p.screenshot({ path: '/tmp/wt/p24-code.png' });
 await p.fill('#bpCode', '33584049'); ok(await p.textContent('#bpGo') === 'Створити в Приват24' && /✓/.test(await p.textContent('#bpCode + .iban-st')), 'після виправлення коду — звичайна кнопка'); await p.fill('#bpIban', 'UA21 3223 1300 0002 6007 2335 6600 0'); await p.click('#bpGo'); await sleep(300);
 ok(/контрольних цифр/.test(await p.textContent('#bpMsg')), 'IBAN з помилкою відхилено');
 await p.fill('#bpIban', 'UA743052990000026007233566001'); await p.click('#bpGo'); await sleep(2500);
 ok(/Створено/.test(await p.textContent('#bpMsg')), 'другий платіж створено');
 ok(await p.evaluate(() => { const s = S.data.suppliers.find(x => x.id === 's2'); return s.code === '33584049' && s.iban === 'UA743052990000026007233566001'; }), 'реквізити запам’ятано в картці постачальника');
 await p.click('#dCancel'); await sleep(2500);
 const cl = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|zv|Оплати/оплати.json'))).json(); ok(cl && cl.bankPays && Object.keys(cl.bankPays).length === 2, 'позначки синхронізовано в хмару');
 await c.close(); const c2 = await br.newContext({ viewport: { width: 390, height: 844 } }); const p2 = await c2.newPage(); p2.on('pageerror', e => console.log('PAGEERROR m', e.message));
 await p2.goto(BASE + 'index.html'); await p2.fill('#zcEmail', 'a@test.ua'); await p2.fill('#zcPass', 'secret123'); await p2.click('#zcGo');
 await p2.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 await p2.evaluate(() => { S.tab = 'payplan'; render(); }); await sleep(800); await p2.screenshot({ path: '/tmp/wt/p24-mobile.png' });
 console.log(await p2.evaluate(() => [document.documentElement.scrollWidth, innerWidth, [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 2 && !e.closest('.zc-x')).slice(0,5).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))])); ok(await p2.evaluate(() => [...document.querySelectorAll('table.pp-t')].every(t => t.closest('.zc-x'))), 'телефон: таблиці плану гортаються всередині (.zc-x)');
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
