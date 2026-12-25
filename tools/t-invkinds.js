// Види документів у вікні накладної (build 469): курсор не перестрибує в суму; новий вид, перейменування, «повернення», видалення
// node tools/mock.js <сайт> 8787; node tools/t-invkinds.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}], points:[{id:'ps', name:'Sloyka', fopId:'f1'}]}), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 }); const p = await c.newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; }); p.on('dialog', d => { console.log('dialog', d.message()); d.accept(); });
 const login = async () => { await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }); await sleep(1500); };
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await login();
 await p.evaluate(() => { S.data.suppliers = [{id:'s1', name:'ТОВ Тест', code:'32049199'}]; S.month = '2026-12'; S.tab = 'supply'; render(); });
 const open = async () => { await p.evaluate(() => invDialog()); await p.waitForSelector('#invKindEd'); await p.evaluate(() => { const s = document.getElementById('invSup'); s.value = 's1'; s.dispatchEvent(new Event('change', {bubbles:true})); }); };
 const foc = () => p.evaluate(() => document.activeElement.getAttribute('name')); const K = '[name=kind]';
 await open(); await p.fill('[name=sumIn]', '100');
 for(const k of ['повернення', 'акт']){ await p.focus(K); await p.selectOption(K, k); ok(await foc() === 'kind', 'після вибору «' + k + '» фокус лишився на виді: ' + await foc()); }
 ok(await p.inputValue('[name=sumIn]') === '100', 'сума повернулась у «Надходження»');
 await p.click('#invKindEd'); await p.fill('#invKindNew', 'коригування'); await p.check('#invKindNewR'); await p.click('#invKindAdd');
 ok(await p.$eval(K, s => s.selectedOptions[0].text) === 'коригування', 'новий вид додано й вибрано'); ok(await p.isVisible('[name=sumOut]') && await p.inputValue('[name=sumOut]') === '100', '«повернення»: сума у «Вибутті»');
 await p.fill('#invKindNew', 'Акт'); await p.click('#invKindAdd'); ok((await p.innerText('#invKindMsg')).includes('вже є'), 'повтор назви не додається'); await p.fill('#invKindNew', '');
 await p.locator('[data-kk="рахунок"] .kN').fill('рахунок-фактура'); await p.locator('[data-kk="рахунок"] .kN').press('Enter'); await sleep(200);
 ok(await p.isVisible('#dSave') && await p.evaluate(() => !(S.data.invoices||[]).length), 'Enter у назві не зберігає накладну'); ok((await p.innerText(K)).includes('рахунок-фактура'), 'вбудований вид перейменовано');
 if(process.argv[2]) await p.screenshot({ path: process.argv[2] });
 await p.fill('[name=no]', '7'); await p.click('#dSave'); await sleep(500);
 const r = await p.evaluate(() => { const i = S.data.invoices[0]; return {k:i.kind, out:i.sumOut, ret:invIsRet(i.kind), sub:payables().find(x=>x.t==='inv').sub, keys:Object.keys(i).filter(k=>/kind/i.test(k)).join()}; });
 ok(/^vd/.test(r.k) && r.out === 100 && r.ret && r.sub.startsWith('коригування № 7') && r.keys === 'kind', 'збережено: ' + JSON.stringify(r));
 await p.evaluate(() => invDialog(S.data.invoices[0])); await p.click('#invKindEd'); await p.locator('.inv-kl .kX').click(); ok((await p.innerText('#invKindMsg')).includes('використано'), 'використаний вид не видаляється');
 await p.locator('.inv-kl .inv-kr:has(.kX) .kN').fill('акт коригування'); await p.locator('.inv-kl .inv-kr:has(.kX) .kN').press('Tab'); await sleep(200);
 ok((await p.evaluate(() => payables()[0].sub)).startsWith('акт коригування'), 'нова назва діє у збереженій накладній'); await p.click('#dCancel');
 await open(); await p.click('#invKindEd'); await p.fill('#invKindNew', 'тимчасовий'); await p.fill('[name=sumIn]', '5'); await p.fill('[name=no]', '8'); await p.click('#dSave'); await sleep(500);
 ok(await p.evaluate(() => invKindName(S.data.invoices[1].kind)) === 'тимчасовий', 'вписаний вид додано разом зі «Зберегти»');
 await p.evaluate(() => { S.data.invoices[1].kind = 'акт'; invDialog(S.data.invoices[1]); }); await p.click('#invKindEd'); const x = p.locator('.inv-kl .kX').nth(1); await x.click(); await x.click(); await sleep(200);
 ok(await p.evaluate(() => S.data.invKinds.length) === 2, 'невикористаний вид видалено'); await p.click('#dCancel'); await sleep(5000);
 await p.reload(); await login(); ok(await p.evaluate(() => invKindName(S.data.invoices[0].kind) + '|' + invKindName('рахунок')) === 'акт коригування|рахунок-фактура', 'після перезавантаження з хмари види на місці');
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.log(e.message); process.exit(1); });
