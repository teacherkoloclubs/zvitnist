// 9119 build 164: повернення від покупця — ТТН, скани (лише сховище, на вимогу), заява покупця, скани в ZIP і відновлення.
// node tools/mock.js <сайт> 8787; node tools/t-cretdocs.js   (OUT=папка/ — знімки)
const { chromium } = require('playwright'); const assert = require('assert'); const fs = require('fs'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.env.OUT || '';
(async()=>{
 const put = (app, key, o, h) => ({owner:A, app, key, body:JSON.stringify(o), hash:h}); const it = [{name:'Змішувач для кухні', art:'A1', unit:'шт', qty:2, price:500}, {name:'Сифон', art:'A2', unit:'шт', qty:1, price:120}];
 const RT = '20451234567890';
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([ put('zv', 'ФОП і точки/фоп-і-точки.json', {fops:[{id:'f1', name:'ФОП Перший', short:'КАІ', tax:'2', code:'1111111111'}], points:[]}, 'z1'),
  put('z9119', 'Замовлення 9119/замовлення-9119.json', {n9orders:[{id:'o1', no:51, date:'2026-12-10', shipDate:'2026-12-11', customerId:'c1', phone:'0501112233', ttn:'20450000000001', items:it}, {id:'o2', no:52, date:'2026-12-12', shipDate:'2026-12-12', customerId:'c1', items:it.slice(1)}], n9cret:[{id:'r0', no:1, date:'2026-12-15', orderId:'o2', customerId:'c1', refundDate:'', note:'', items:it.slice(1)}], n9supplies:[], n9returns:[], n9wo:[], seller9:{name:'ФОП Тестовий Продавець', short:'Тестовий П.', tin:'1234567890'}}, 'u2'),
  put('z9119', 'Покупці/покупці.json', {customers:[{id:'c1', name:'Приклад Олена'}]}, 'u3'), put('z9119', 'Товари/товари.json', {products:[{id:'p1', art:'A1', name:'Змішувач для кухні', unit:'шт'}]}, 'u4') ]) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const ctx = await br.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: OUT ? 2 : 1, acceptDownloads:true }); const errs = [], dlgs = [];
 const open = async page => { const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { dlgs.push(d.message()); d.accept(); }); await p.goto(BASE + page); await sleep(1200);
  if(await p.locator('#zcEmail').count()){ await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); }
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500); return p; };
 let p = await open('9119.html'); const pdf = (n, t) => ({ name:n, mimeType:'application/pdf', buffer: Buffer.from('%PDF-1.4 ' + t) }); const F = () => p.evaluate(() => S.data.n9cret.map(r => [r.id==='r0' ? 'r0' : 'new', r.ttn || '', (r.files || []).map(f => f.kind)]));
 const stored = n => p.evaluate(n => ZV_CLOUD.scan.get(n).then(b => b.text(), () => null), n);
 // старе повернення без нових полів: список і картка
 await p.evaluate(() => { S.tab = 'n9cret'; render(); }); assert(/ТТН немає/.test(await p.innerText('tr[data-id=r0]'))); await p.click('tr[data-id=r0] td:first-child');
 assert.equal(await p.locator('#crTr').isVisible(), false); await p.fill('#crTtn', '2045 1111-222233'); assert(await p.locator('#crTr').isVisible());
 await p.setInputFiles('#crFi', [pdf('заява.pdf', 'one'), {name:'x.html', mimeType:'text/html', buffer:Buffer.from('<script>')}]); await sleep(600); assert(/x\.html/.test(await p.textContent('#crFm')));
 assert.deepEqual((await F())[0], ['r0', '', ['Заява покупця']]); // скан записано одразу, без «Зберегти»
 await p.click('#crS'); assert.deepEqual((await F())[0], ['r0', '20451111222233', ['Заява покупця']]); assert(/20451111222233[\s\S]*скани: 1/.test(await p.innerText('tr[data-id=r0]')));
 // заява з нового повернення без збереження; зворотна ТТН з Нової пошти
 await p.evaluate(RT => { const d = ZV_CLOUD.np.data; ZV_CLOUD.np.data = () => ({items:{'20450000000001':{c:102, s:'Відмова', rt:RT}}}); cretDialog(null, S.data.n9orders.find(o => o.id==='o1')); }, RT);
 assert.equal(await p.inputValue('#crTtn'), RT); await p.fill('#crNote', 'не підійшов <розмір>'); await p.setInputFiles('#crFi', pdf('чернетка.pdf', 'draft')); await sleep(500);
 const draft = await p.evaluate(() => document.querySelector('#crFl [data-f]').dataset.f + '.pdf'); assert.equal(await stored(draft), '%PDF-1.4 draft');
 if(OUT) await p.screenshot({path: OUT + 'card.png'});
 await p.click('#crCl'); await sleep(400); const t = (await p.frameLocator('#pfFrame').locator('body').innerText()).replace(/\s+/g, ' ');
 ['ФОП Тестовий Продавець', 'Приклад Олена', '№ 51 від 10.12.2026', 'Змішувач', '1 120,00', 'не підійшов <розмір>', RT, 'IBAN'].forEach(x => assert(t.replace(/\u00a0/g, ' ').includes(x), x + ' у: ' + t));
 if(OUT){ await p.frameLocator('#pfFrame').locator('.sheet').screenshot({path: OUT + 'claim.png'}); }
 await p.click('#pfClose'); await p.click('#crC'); await sleep(500); assert.equal((await F()).length, 1); assert.equal(await stored(draft), null); // закрито без збереження — чернетку прибрано
 // нове повернення: зміна замовлення міняє підставлену ТТН, скан зберігається із «Зберегти»
 await p.evaluate(() => cretDialog(null, S.data.n9orders.find(o => o.id==='o1'))); await p.selectOption('#crOrd', 'o2'); assert.equal(await p.inputValue('#crTtn'), ''); await p.selectOption('#crOrd', 'o1'); assert.equal(await p.inputValue('#crTtn'), RT);
 await p.selectOption('#crFk', 'ТТН / квитанція НП'); await p.setInputFiles('#crFi', pdf('ттн.pdf', 'two')); await sleep(500); await p.click('#crP'); await sleep(300);
 assert((await p.frameLocator('#pfFrame').locator('body').innerText()).includes('ТТН повернення ' + RT)); await p.click('#pfClose'); assert.deepEqual((await F())[1], ['new', RT, ['ТТН / квитанція НП']]);
 if(OUT) await p.screenshot({path: OUT + 'list.png'});
 // після перезавантаження: перелік є, відкриття у новій вкладці, видалення двома натисками
 await sleep(4000); await p.close(); p = await open('9119.html'); assert.equal((await F()).length, 2); assert.equal(await p.evaluate(() => JSON.stringify(S.data).includes('base64')), false);
 await p.evaluate(() => { S.tab = 'n9cret'; render(); cretDialog(S.data.n9cret[0]); }); const names = await p.evaluate(() => S.data.n9cret.map(r => r.files[0].file)); assert.equal(await stored(names[0]), '%PDF-1.4 one');
 const [w] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-fo]')]); await sleep(700); if(!w.isClosed()) await w.close();
 await p.click('#crC');
 // ZIP «Звітності» містить скани 9119; відновлення повертає файл у сховище
 const q = await open('index.html'); const [d] = await Promise.all([q.waitForEvent('download', {timeout:30000}), q.click('#zcDayZip')]); const zp = '/tmp/cret.zip'; await d.saveAs(zp); const zb = fs.readFileSync(zp); names.forEach(n => assert(zb.includes(Buffer.from('data-9119/Скани/' + n)), 'у ZIP немає ' + n)); await q.close();
 await p.evaluate(() => cretDialog(S.data.n9cret[0])); await p.click('[data-fd]'); await p.click('[data-fd]'); await sleep(500); assert.deepEqual((await F())[0][2], []); assert.equal(await stored(names[0]), null); await p.click('#crC'); await sleep(3000);
 await p.evaluate(() => { S.tab = 'data'; render(); }); await p.setInputFiles('#zcRest', zp); await p.waitForFunction(() => (S.data.n9cret[0].files || []).length, null, {timeout:15000}).catch(() => {}); await sleep(800); console.log(dlgs); assert.deepEqual((await F())[0][2], ['Заява покупця']); assert.equal(await stored(names[0]), '%PDF-1.4 one');
 assert.deepEqual(errs, []); console.log('dialogs:', dlgs); await br.close(); console.log('Усе гаразд'); })().catch(e => { console.error(e); process.exit(1); });
