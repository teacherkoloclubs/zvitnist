// 9119 build 131: видаткова накладна від постачальника за надходженням. Запуск: node tools/mock.js <сайт> 8787, потім цей файл.
const { chromium } = require('playwright'); const assert = require('assert'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.env.OUT || '';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const sup = [ {id:'s1', no:'411', date:'2026-12-24', supplierId:'v1', items:[it('Картридж 10 мкм','A1',2,61.5), it('Картридж 20 мкм','A2',1,220)]},
   {id:'s2', no:'77', date:'2026-12-20', supplierId:'v2', net:true, items:[it('Сифон','A3',3,100)]},
   {id:'s3', no:'5', date:'2026-12-19', supplierId:'v1', corr:true, auto:true, items:[it('Картридж 10 мкм','A1',1,60)]} ];
 const put = (key, o, h) => ({owner:A, app:'z9119', key, body:JSON.stringify(o), hash:h});
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([ put('Замовлення 9119/замовлення-9119.json', {n9orders:[], n9cret:[], n9supplies:sup, n9returns:[], n9wo:[], seller9:{name:'ФОП Тестовий Покупець', tin:'1234567890'}}, 'u2'),
   put('Постачання/надходження-і-повернення.json', {suppliers:[{id:'v1', name:'ФОП Приклад Іван (Склад)', vat:true},{id:'v2', name:'ТОВ "Зразок"', code:'12345678', vat:true}], supplies:[{id:'p1', no:'9', date:'2026-12-10', supplierId:'v2', items:[it('Сифон','A3',1,120)]}]}, 'u5'),
   put('Товари/товари.json', {products:[]}, 'u3') ]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: OUT ? 2 : 1 }); const p = await ctx.newPage(); const errs = [];
 p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { errs.push('dialog: ' + d.message()); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1200);
 const doc = () => p.frameLocator('#pfFrame').locator('body').innerText(); const has = (t, ...a) => a.forEach(x => assert(t.replace(/\s+/g,' ').includes(x), `немає «${x}» у:\n${t}`));
 await p.evaluate(() => { S.tab = 'n9supplies'; render(); }); await sleep(400);
 assert.equal(await p.locator('tr[data-id="s3"] [data-sprn]').count(), 0); // корекція — без накладної
 // build 151: «Друк» лише для відмічених постачальників; блок згорнутий, стан запам’ятовується
 const vis = id => p.locator(`tr[data-id="${id}"] [data-sprn]`).isVisible();
 assert(!(await vis('s1')) && !(await vis('s2'))); assert(!(await p.locator('.sup-prn-l').isVisible()));
 await p.evaluate(() => supplyDialog(S.data.n9supplies.find(s=>s.id==='s1'))); assert(!(await p.locator('#sPr').isVisible())); await p.click('#sC');
 await p.click('#sPrn summary'); await p.check('.sup-prn-l input[value="v1"]'); assert((await vis('s1')) && !(await vis('s2'))); assert.equal(await p.textContent('#sPrnN'), '1');
 await p.evaluate(() => render()); assert((await vis('s1')) && await p.locator('.sup-prn-l').isVisible());
 if(OUT) await p.screenshot({path: OUT + 'list.png'});
 await p.check('.sup-prn-l input[value="v2"]'); await p.uncheck('.sup-prn-l input[value="v1"]'); assert(!(await vis('s1')) && await vis('s2')); await p.check('.sup-prn-l input[value="v1"]');
 await p.click('#sPrn summary'); await sleep(100); await p.evaluate(() => render()); assert(!(await p.locator('.sup-prn-l').isVisible()));
 await p.click('tr[data-id="s1"] [data-sprn]'); await sleep(300);
 assert.equal(await p.inputValue('#rqN'), 'ФОП Приклад Іван'); // приписка в дужках не друкується
 await p.fill('#rqE', '3012345678'); await p.fill('#rqA', 'м. Чернігів, вул. Прикладна, 1'); await p.fill('#rqI', 'ua12 345'); await p.uncheck('#rqV');
 if(OUT) await p.screenshot({path: OUT + 'req.png'});
 await p.click('#rqS'); await sleep(600);
 let t = await doc(); has(t, 'Видаткова накладна № 411 від 24 грудня 2026 р.', 'ФОП Приклад Іван', 'РНОКПП 3012345678', 'П/р UA12345', 'ФОП Тестовий Покупець', '343,00', 'без ПДВ', 'Від постачальника: ____'); assert(!/Склад|Бланк підготовлено/.test(t)); assert(!/у т\.ч\. ПДВ/.test(t));
 if(OUT) await p.screenshot({path: OUT + 'doc.png'});
 if(process.env.H2P){ const d = p.waitForEvent('download', {timeout: 60000}); await p.evaluate(() => { window.showSaveFilePicker = undefined; }); await p.click('#pfPdf'); await (await d).saveAs(OUT + 'doc.pdf'); }
 await p.click('#pfEx0'); await sleep(300); assert.equal(await p.inputValue('#rqE'), '3012345678'); await p.click('#rqX'); await sleep(200);
 // ціни без ПДВ → ПДВ зверху; кнопка у вікні надходження
 await p.click('tr[data-id="s2"] td.s-su'); await sleep(300); if(OUT) await p.screenshot({path: OUT + 'dlg.png'}); await p.click('#sPr'); await sleep(300); await p.click('#rqS'); await sleep(500);
 t = await doc(); has(t, '№ 77', '300,00', '60,00', '360,00', 'Разом без ПДВ', 'ЄДРПОУ 12345678'); await p.click('#pfClose');
 // розділ «Продажі з ПДВ»: ціни з ПДВ, реквізити вже перевірено
 await p.evaluate(() => { S.tab = 'supplies'; render(); }); await sleep(300); await p.click('tr[data-id="p1"] [data-sprn]'); await sleep(500);
 t = await doc(); has(t, '№ 9 ', '120,00', 'у т.ч. ПДВ: 20,00'); await p.click('#pfClose');
 // нове надходження й корекція: де є кнопка «Зберегти і друкувати»
 await p.evaluate(() => supplyDialog(S.data.n9supplies.find(s=>s.id==='s3'))); assert.equal(await p.locator('#sPr').count(), 0); await p.click('#sC');
 await p.evaluate(() => supplierDialog(supBy('v1'))); assert.equal(await p.inputValue('#sF'), 'ФОП Приклад Іван'); await p.click('#sSv'); await sleep(200);
 assert.equal(await p.evaluate(() => supBy('v1').iban), 'UA12345'); assert.equal(await p.evaluate(() => supBy('v1').prn), true);
 await p.evaluate(() => supplierDialog(supBy('v1'))); await p.uncheck('#sPn'); await p.click('#sSv'); assert.equal(await p.evaluate(() => supPrn('v1')), false);
 assert.deepEqual(errs, []); console.log('t-supdoc: усе гаразд'); await br.close();
})().catch(e => { console.error('ПОМИЛКА', e.message); process.exit(1); });
