// 9119 build 72: додаткова інформація покупця, «Без відправлення», без строку дії рахунку (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const n9 = [ {id:'o1', no:1, date:'2026-12-01', customerId:'c1', platform:'телефон', courier:'Нова Пошта', branch:'5', phone:'+38 095 097 3806', items:[it('Кабель','A1',2,100)], cancel:false} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'БО Мережа', city:'Чернігів', fop:'kai'},{id:'c2', name:'Новенький', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage(); await p.route('**/html2pdf.bundle.min.js', r => r.fulfill({path: process.env.H2P || '/tmp/h2p/package/dist/html2pdf.bundle.min.js', contentType:'text/javascript'}));
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(600);
 await p.click('tr[data-id="o1"] td:nth-child(3)'); await sleep(600);
 await p.fill('#fBInfo', 'Контактна особа: Іваненко\nДоговір № 12'); await p.check('#fNoShip'); await sleep(100);
 console.log('disabled', await p.evaluate(() => [$('fCour').disabled, $('fBr').disabled, !document.querySelector('.np-bar') || document.querySelector('.np-bar').hidden]));
 await p.screenshot({ path: OUT + '/buyinfo-card.png', clip:{x:0,y:0,width:1400,height:520} });
 await p.click('#oSave'); await sleep(400);
 const r = await p.evaluate(() => { const o = S.data.n9orders[0], c = custBy('c1'); const h = invoiceHtml(o), n = nakladnaHtml(o);
   return {noShip:o.noShip, bInfo:o.bInfo, cu:[c.info, c.noShip], np:npIsNp(o), invNP:/Нова Пошта/.test(h), invInfo:/Іваненко/.test(h) && /Договір № 12/.test(h), nakInfo:/Іваненко/.test(n), valid:/дійсний/.test(h)}; });
 console.log(JSON.stringify(r));
 // нове замовлення цього покупця: галочка і текст з картки покупця
 await p.evaluate(() => orderDialog(null, {customerId:'c1', items:[{}]})); await sleep(400);
 console.log('new', await p.evaluate(() => [$('fNoShip').checked, $('fBInfo').value]));
 await p.evaluate(() => { const s = $('fCu'); s.value = 'c2'; s.dispatchEvent(new Event('change')); }); await sleep(200);
 console.log('c2', await p.evaluate(() => [$('fNoShip').checked, $('fBInfo').value, $('fCour').disabled]));
 await p.evaluate(() => closeDlg());
 await p.evaluate(() => openDoc({title:'Рахунок № 1', build:()=>invoiceHtml(S.data.n9orders[0])})); await sleep(800);
 await p.screenshot({ path: OUT + '/buyinfo-inv.png', clip:{x:0,y:0,width:1400,height:600} });
 // PDF через «Зберегти як»
 await p.evaluate(() => { window.__w = null; window.showSaveFilePicker = async o => { window.__opts = o; return {name:o.suggestedName, createWritable: async()=>({write: async b=>{ window.__w = b.size; }, close: async()=>{}})}; }; });
 await p.click('#pfPdf'); await p.waitForFunction(() => window.__w, null, {timeout:60000}).catch(()=>{});
 console.log('pdf', await p.evaluate(() => [window.__opts && window.__opts.suggestedName, window.__w]));
 await p.evaluate(() => { window.__w = 0; window.showSaveFilePicker = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; }; });
 await p.click('#pfPdf'); await sleep(500); console.log('abort btn', await p.evaluate(() => $('pfPdf').textContent));
 await br.close(); })();
