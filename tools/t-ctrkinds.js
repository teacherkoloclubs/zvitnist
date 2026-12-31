// Види договорів у вікні договору (build 506): новий вид, перейменування, «додаток до договору», видалення, фільтр, звірка, збереження в хмарі
// node tools/mock.js <сайт> 8787; node tools/t-ctrkinds.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', shot = process.argv[2];
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2'}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1'}]}), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 }); const p = await c.newPage();
 let bad = 0; const eq = (a, b, msg) => { const g = JSON.stringify(a) === JSON.stringify(b); console.log((g ? 'OK  ' : 'FAIL') + ' ' + msg + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b))); if(!g) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 const login = () => p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }).then(() => sleep(1500));
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await login();
 await p.evaluate(() => { S.data.suppliers = [{id:'s1', name:'ТОВ Альфа', fops:['f1'], ctrNeed:{f1:'потрібен'}}]; save(); S.tab = 'contracts'; render(); });
 const K = '#dlgForm [name=kind]', cur = () => p.$eval(K, s => s.selectedOptions[0].text);
 await p.click('#ctrNew'); await p.fill('#dlgForm [name=party]', 'ТОВ Альфа'); await p.fill('#dlgForm [name=no]', '5');
 await p.click('#invKindEd'); await p.fill('#invKindNew', 'Специфікація'); await p.check('#invKindNewR'); await p.press('#invKindNew', 'Enter');
 eq(await cur(), 'Специфікація', 'новий вид додано й вибрано'); eq(await p.inputValue('#dlgForm [name=no]'), '5', 'введене в договорі лишилось'); eq(await p.isVisible('#dSave'), true, 'Enter не зберігає договір');
 await p.fill('#invKindNew', 'договір оренди'); await p.click('#invKindAdd'); eq((await p.innerText('#invKindMsg')).includes('вже є'), true, 'повтор назви не додається'); await p.fill('#invKindNew', '');
 await p.locator('[data-kk="Договір оренди"] .kN').fill('Договір оренди приміщення'); await p.locator('[data-kk="Договір оренди"] .kN').press('Enter'); await sleep(200);
 eq(await p.$$eval(K + ' option', L => L.map(o => o.text).slice(-2)), ['Специфікація', 'Інше'], '«Інше» лишається останнім'); if(shot) await p.screenshot({ path: shot });
 await p.click('#dSave'); await sleep(400);
 const st = () => p.evaluate(() => ctrPairs()[0].st);
 eq(await st(), 'miss', 'додаток сам по собі не є договором'); eq((await p.innerText('tr[data-ctr]')).includes('Специфікація'), true, 'назва в списку');
 eq(await p.evaluate(() => (S.data.chLog||[]).some(x => x.k === 'contracts' && x.n === 'Специфікація № 5 від ' + fmtD(todayS()) + ' · ТОВ Альфа')), true, 'назва в журналі змін');
 await p.click('#ctrNew'); await p.fill('#dlgForm [name=party]', 'ТОВ Альфа'); await p.click('#invKindEd'); await p.fill('#invKindNew', 'Договір доручення'); await p.click('#dSave'); await sleep(400);
 eq(await p.evaluate(() => ctrTitle(ctrList()[1]).startsWith('Договір доручення')), true, 'вписаний вид додано разом зі «Зберегти»'); eq(await st(), 'ok', 'свій вид договору рахується договором');
 await p.selectOption('[data-ctf=kind]', { label: 'Договір доручення' }); eq(await p.locator('tr[data-ctr]').count(), 1, 'фільтр за своїм видом'); if(shot) await p.screenshot({ path: shot.replace('.png', '-2.png') });
 await p.click('tr[data-ctr] td:first-child'); await p.click('#invKindEd'); const x = () => p.locator('.inv-kl .inv-kr:has(.kX)');
 await x().nth(1).locator('.kX').click(); eq((await p.innerText('#invKindMsg')).includes('використано'), true, 'використаний вид не видаляється');
 await x().nth(1).locator('.kN').fill('Договір комісії (новий)'); await x().nth(1).locator('.kN').press('Tab'); await sleep(200); eq(await cur(), 'Договір комісії (новий)', 'перейменування одразу у вікні');
 await p.fill('#invKindNew', 'Тимчасовий'); await p.click('#invKindAdd'); await x().nth(2).locator('.kX').click(); await x().nth(2).locator('.kX').click(); await sleep(200); eq(await p.evaluate(() => S.data.ctrKinds.length), 3, 'невикористаний вид видалено'); eq(await cur(), 'Договір комісії', 'після видалення вибрано звичайний вид');
 await p.click('#dCancel'); await sleep(5000); await p.reload(); await login();
 eq(await p.evaluate(() => ctrList().map(c => ctrKindName(c.kind)).concat(ctrKindName('Договір оренди'))), ['Специфікація', 'Договір комісії (новий)', 'Договір оренди приміщення'], 'після перезавантаження з хмари види на місці');
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'Усе гаразд'); process.exit(bad ? 1 : 0); })().catch(e => { console.log(e.message); process.exit(1); });
