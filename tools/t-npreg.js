// Склад реєстрів NovaPay за ТТН і оплати 9119 на ПриватБанк (node tools/mock.js "$PWD" 8787; node tools/t-npreg.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/', A = '11111111-1111-1111-1111-111111111111';
const ok = (c, t, x) => { console.log(c ? 'OK' : 'FAIL', t, c ? '' : JSON.stringify(x)); if(!c) process.exitCode = 1; };
const T = n => '2045000000000' + n, b64 = s => Buffer.from(s, 'utf8').toString('base64');
(async()=>{
 const O = (id, no, ttn, price, x) => Object.assign({ id, no, date:'2026-12-01', customerId:'', platform:'Prom', ttn, items:[{ name:'Товар', art:'A1', qty:1, price }], invDate:'', payDate:'', shipDate:'2026-12-02', rcvDate:'2026-12-03', cancel:false, payT:'cod' }, x);
 const n9 = [ O('n1', 2101, T(1), 700), O('n2', 2102, T(2), 500), /* сума в замовленні інша, ніж у реєстрі */ O('n3', 2103, T(3), 820), O('n4', 2104, T(4), 300, { payDate:'2026-12-09' }), /* вписано вручну — не чіпати */
   O('n5', 2105, T(5), 250, { payDate:'2026-12-04', npAuto:{ nv:{ r:'1000001', d:'2026-12-04', n:2 } } }), /* раніше підібрано помилково */
   O('n6', 2106, T(6), 111, { npAuto:{ nv:{ r:'1', d:'2026-12-04', n:1 } } }), /* дату стерла людина */
   O('b1', 900100900, '', 31580, { payT:'bg', rcvDate:'' }), O('b2', 900100901, '', 720, { payT:'bg', rcvDate:'' }), O('b3', 900100902, '', 100, { payT:'bg', rcvDate:'' }), O('b4', 900100903, '', 50, { payT:'bg', rcvDate:'' }), O('m1', 2107, '', 999, { ext:'prom:812000638', rcvDate:'', payT:'card' }), O('k1', 900100904, '', 690, { payT:'bg', rcvDate:'', customerId:'cu1', payDate:'2026-12-11' }), O('k2', 900100905, '', 430, { payT:'bg', rcvDate:'', customerId:'cu1' }), O('k3', 900100906, '', 77, { payT:'bg', rcvDate:'', customerId:'cu1' }), O('k4', 900100907, '', 77, { payT:'bg', rcvDate:'', customerId:'cu1' }), O('y', 2026, '', 650, { rcvDate:'' }) ];
 const np = (id, d, r, sum) => ({ id, fopId:'f1', date:d, bank:'Н', sum, net:sum, text:`Переказ коштів по платежам, прийнятим від населення згідно реєстру № ${r} від ${d.split('-').reverse().join('.')}`, src:'api' });
 const pv = (id, d, sum, text) => ({ id, fopId:'f1', date:d, bank:'П', sum, net:sum, text, src:'api' });
 const ops = [ np('a', '2026-12-04', '1000001', 1200), np('b', '2026-12-05', '1000002', 900), np('c', '2026-12-08', '1000003', 410), pv('p1', '2026-12-11', 31580, 'Оплата зг. рф№900100900 від 09.12.2026'), pv('p2', '2026-12-11', 690, 'За товар згідно рф №900100901 від 11.11.2026'),
   pv('p3', '2026-12-12', 150, 'Сплата за рахунки № 900100902, 900100903'), pv('p4', '2026-12-12', 999, 'Замовлення № 812000638 Тестовий Тест'), pv('p5', '2026-12-12', 650, 'Рахунок № 126 від 02 грудня 2026 р.'), pv('p7', '2026-12-11', 690, 'За товар згідно рф №900100903 від 11.11.2026 ТОВ Тест 12345678 UA51'), pv('p8', '2026-12-12', 430, 'За товар ТОВ Тест 12345678'), pv('p9', '2026-12-12', 77, 'За товар ТОВ Тест 12345678'), pv('p6', '2026-12-12', 1000, '"РОЗЕТКА ПЕЙ" переказ') ];
 const csv = ['Реєстр переказів з 2026-12-01 до 2026-12-31', '"№";"Дата платежу";"ТТН";"Одержувач";"Сума, грн";"Комісія, грн";"Номер реєстру"',
   `1;03.12.2026;${T(1)};Іваненко;700,00;14,00;1000001`, `2;03.12.2026;${T(2)};Петренко;500,00;10,00;1000001`, `3;04.12.2026;${T(3)};Сидоренко;800,00;16,00;1000002`, `4;04.12.2026;${T(4)};Коваль;100,00;2,00;1000002`, `5;07.12.2026;${T(9)};Бойко;410,00;8,20;1000003`, `6;30.12.2026;${T(8)};Хтось;55,00;1,10;1000099`].join('\r\n');
 const rows = [ { owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({ fops:[{ id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890' }], points:[] }), hash:'z1' }, { owner:A, app:'zv', key:'Доходи/доходи.json', body: JSON.stringify({ incOps:ops }), hash:'z2' },
   { owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({ n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[] }), hash:'s2' }, { owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({ customers:[{ id:'cu1', name:'ТОВ Тест', edrpou:'12345678' }] }), hash:'s3' }, { owner:A, app:'z9119-np', key:'НП/статуси', body: JSON.stringify({ items:{}, at:'2026-12-10T10:00:00' }), hash:'n1' },
   { owner:A, app:'zv-bank', key:'Банк/Реєстри НП', body: JSON.stringify({ type:'zv-np-reg', files:[{ fop:'f1', f:'2026-12-01', x:'CSV', n:'Реєстр.csv', b:b64(csv) }], st:{ f1:{ ok:'2026-12-10' } } }), hash:'r1' } ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }), c = await br.newContext({ viewport:{ width:1400, height:1100 } });
 const open = async url => { const p = await c.newPage(); p.on('pageerror', e => { console.log('PAGEERROR', e.message); process.exitCode = 1; }); await p.goto(BASE + url); if(await p.waitForSelector('#zcEmail', { timeout:4000 }).catch(() => null)){ await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); }
   await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout:60000 }); await sleep(3500); return p; };
 const z = await open('index.html');
 const tt = await z.evaluate(() => S.data.npcTtn); ok(Object.keys(tt||{}).length === 5 && tt[T(3)].s === 800 && tt[T(3)].r === '1000002' && !tt[T(8)], 'файл із сервера розібрано', tt);
 ok(!/Іваненко|Бойко/.test(await z.evaluate(() => JSON.stringify(S.data))), 'імена не зберігаються');
 await z.evaluate(() => { S.month = '2026-12'; S.tab = 'npcod'; render(); }); await sleep(2500);
 const day = d => z.evaluate(d => { const r = document.querySelector('tr[data-npcd="' + d + '"]'); return r ? r.cells[5].innerText.trim() : ''; }, d);
 const D = [await day('2026-12-04'), await day('2026-12-05'), await day('2026-12-08')]; ok(/^-250/.test(D[0]) && /^✓/.test(D[1]) && /^\+410/.test(D[2].replace(/\s/g, '')), 'дні сходяться за ТТН (−250 — помилковий підбір, який виправить 9119)', D);
 await z.click('tr[data-npcd="2026-12-08"]'); const dl = await z.textContent('#dlg'); ok(dl.includes(T(9)) && /немає в замовленнях 9119/.test(dl), 'ТТН без замовлення показано', dl.slice(0, 300)); await z.click('#dCancel');
 await z.click('tr[data-npcd="2026-12-05"]'); const d5 = await z.textContent('#dlg'); ok(/у замовленні 820/.test(d5.replace(/\s/g, ' ')) && /№ 2103, 2104|№ 2104, 2103/.test(d5), 'реєстр показує свої замовлення', d5.slice(0, 500)); await z.click('#dCancel');
 const ip = (await z.textContent('#npiBox')).replace(/\s+/g, ' '); ok(/на ПриватБанк \(6\)/.test(ip) && /Сума інша/.test(ip) && /Розетка Пей/.test(ip), 'таблиця Привату', ip); await z.screenshot({ path:'/tmp/w/npreg.png', fullPage:true });
 ok(/690,00\s*№ 900100904\s*✓ знайдено за платником і сумою; у призначенні платежу вказано № 900100903/.test(ip), 'номер не той: знайдено за платником', ip);
 const out = await z.evaluate(() => npcRegs9119()); ok(!/Тест|товар/i.test(JSON.stringify(out)), 'у 9119 йдуть лише числа', out);
 /* інші вигляди файлу: cp1251 з табуляцією, без № реєстру (лише дата), розділи «Реєстр № … від …», xlsx з числовими ТТН */
 const P = await z.evaluate(async ([a, b]) => { const inc = npcIncome('f1'), R = {}; R.date = npcRegParse([['Дата', 'ЕН', 'Сума переказу', 'Комісія'], ['03.12.2026', a, 700, 14], ['03.12.2026', b, 500, 10]], inc);
   R.sec = npcRegParse([['Реєстр № 1000002 від 05.12.2026'], ['ТТН', 'Сума'], [a, '400,00'], [b, '500,00'], ['Разом', '900,00']], inc); R.num = npcRegParse([['ТТН', 'Сума'], [Number(a), 1200]], inc);
   const enc = s => Uint8Array.from([...s].map(ch => { const k = ch.charCodeAt(0); return k < 128 ? k : ch === 'і' ? 0xb3 : k >= 0x410 && k <= 0x44f ? k - 0x410 + 0xc0 : 0x3f; })); R.cp = npcCsv(enc('Дата\tСума\n1\t"2\t3"'));
   R.ttnonly = npcRegParse([['щось'], ['ні']], inc); R.bad = npcRegParse([['ТТН', 'Сума', 'Дата'], [a, 701, '03.12.2026']], inc); return R; }, [T(1), T(2)]);
 ok(P.date.rows.length === 2 && P.date.rows[0].d === '2026-12-04' && P.date.rows[0].r === '1000001', 'файл без № реєстру', P.date); ok(P.sec.rows.length === 2 && P.sec.rows[0].r === '1000002', 'розділи за реєстрами', P.sec);
 ok(P.cp[0][1] === 'Сума' && P.cp[1][1] === '2\t3', 'windows-1251', P.cp); ok(P.ttnonly.n === 0 && P.bad.n === 1 && P.bad.rows.length === 0 && P.num.rows.length === 0, 'непідтверджене не береться', [P.ttnonly, P.bad, P.num]);
 await z.setInputFiles('#npcFileI', { name:'чужий.csv', mimeType:'text/csv', buffer:Buffer.from('a;b\n1;2') }); await sleep(600); ok(/Не вдалося звірити.*чужий/.test(await z.textContent('#npcFileMsg')), 'чужий файл: зрозуміла відповідь');
 await sleep(3500); const p = await open('9119.html'); await sleep(2000);
 const st = () => p.evaluate(() => Object.fromEntries(S.data.n9orders.map(o => [o.id, o.payDate]))); const s = await st();
 ok(s.n1 === '2026-12-04' && s.n2 === '2026-12-04' && s.n3 === '2026-12-05', 'дата оплати за ТТН', s); ok(s.n4 === '2026-12-09' && s.n6 === '', 'вписане й стерте людиною не змінено', s); ok(s.n5 === '', 'помилковий підбір прибрано', s);
 ok(s.b1 === '2026-12-11' && s.b2 === '' && s.b3 === '2026-12-12' && s.b4 === '2026-12-12' && s.m1 === '2026-12-12' && s.y === '', 'оплати на ПриватБанк за номером і сумою', s);
 ok(s.k2 === '2026-12-12' && s.k1 === '2026-12-11' && s.k3 === '' && s.k4 === '', 'за платником: лише однозначне', s);
 await sleep(2500); await z.evaluate(() => ZV_CLOUD.bank.np(true).then(v => { S.npz = { t:Date.now(), v }; render(); })); ok(/^✓/.test(await day('2026-12-04')), 'після 9119 день зійшовся', await day('2026-12-04'));
 await p.evaluate(() => { const o = S.data.n9orders.find(x => x.id === 'b1'); o.payDate = ''; save(); }); await sleep(3000); await p.reload(); await p.waitForFunction(() => ZV_CLOUD.ready); await sleep(4000); ok((await st()).b1 === '', 'стерту дату вдруге не ставить', await st());
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
