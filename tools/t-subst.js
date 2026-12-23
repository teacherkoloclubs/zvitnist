// 9119 build 116/125: заміна товару порожнім рядком, найвища ціна продажу, різниця +/−, «Рахунок + видаткова 2 шт», статус «Отправлен» у Prom
// node tools/mock.js <сайт> 8787; node tools/t-subst.js [папка для знімків]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp'; let bad = 0;
const ok = (n, c, x) => { if(!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : JSON.stringify(x)); };
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p}), day = k => new Date(Date.now() - k*864e5).toISOString().slice(0,10);
 const base = {customerId:'c1', platform:'телефон', city:'Київ', courier:'Нова Пошта', cancel:false, time:'10:00'};
 const n9 = [ {...base, id:'o1', no:1, date:day(3), items:[it('Кабель','A1',2,100), it('Зарядка','B2',1,300)], payDate:day(2), shipDate:day(2)},
   {...base, id:'o2', no:2, date:day(3), items:[it('Кабель','A1',1,100)]},
   {...base, id:'o3', no:3, date:day(20), items:[it('Зарядка швидка','B3',1,320)]}, {...base, id:'o7', no:7, date:day(40), items:[it('Зарядка','B2',1,300)]}, {...base, id:'o4', no:4, date:day(5), items:[it('Зарядка швидка','B3',1,280)]},
   {...base, id:'o5', no:5, date:day(4), cancel:true, items:[it('Зарядка швидка','B3',1,900)]},
   {...base, id:'o6', no:6, date:day(1), items:[it('Зарядка швидка','B3',3,992.85)], ordered:[it('Кабель','A1',1,2978.55)], subs:[{from:it('Кабель','A1',1,2978.55), to:it('Зарядка швидка','B3',3,992.85), at:'2026-12-22', why:''}]} ];
 const pdv = [{...base, id:'v1', no:1, date:day(9), items:[it('Кабель','A1',1,130)]}];
 const sup = [ {id:'s1', no:'П1', date:day(30), supplierId:'', items:[it('Кабель','A1',10,50), it('Зарядка','B2',5,150), it('Зарядка швидка','B3',5,180)]} ];
 const prods = [{id:'p1',art:'A1',name:'Кабель',unit:'шт'},{id:'p2',art:'B2',name:'Зарядка',unit:'шт'},{id:'p3',art:'B3',name:'Зарядка швидка',unit:'шт'},{id:'p4',art:'C4',name:'Новинка',unit:'шт'}];
 const P = (id, st, stn, x) => ({id:String(id), d:day(2)+'T10:00', st, stn, ln:'П'+id, fn:'І', ph:'05011122'+id%100, adr:'Київ, №5', pv:'nova_poshta', p:[{s:'A1', n:'Кабель', q:1, pr:100}], ...x});
 const items = {701:P(701,'custom-77','Отправлен',{ttn:'20450000000701'}), 702:P(702,'received','Прийнято'), 703:P(703,'custom-12','Обробляється'), 704:P(704,'custom-13','Возврат'), 705:P(705,'pending','Новий'), 706:P(706,'received','Прийнято')};
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Замовлення/замовлення.json', body: JSON.stringify({orders:pdv}), hash:'s1'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:prods}), hash:'s3'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', city:'Київ', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119-prom', key:'Prom/замовлення', body: JSON.stringify({items, at:day(0)+'T14:00:00', start:day(20)}), hash:'pr1'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => { bad++; console.log('PAGEERROR', e.message); }); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(3000);
 const open = async id => { await p.evaluate(id => { S.tab = 'n9orders'; S.f9.st = 'all'; render(); orderDialog(S.data.n9orders.find(o=>o.id===id)); }, id); await sleep(400); };
 const cell = (n, k) => `#oSubRows tr:nth-child(${n}) [data-k="${k}"]`;
 const put = async (n, k, v) => { await p.fill(cell(n,k), v); await p.dispatchEvent(cell(n,k), 'change'); await sleep(80); };
 const ord = id => p.evaluate(id => JSON.parse(JSON.stringify(S.data.n9orders.find(o=>o.id===id))), id);
 // 1. заміна: порожній рядок, найвища ціна з продажів (без скасованих і без розкиданих цін build 116–124), різниця
 const txt = s => p.evaluate(s => (document.querySelector(s)||{textContent:''}).textContent.replace(/\s+/g,' ').trim(), s), df = '#oSubDiff .sub-df';
 await open('o1'); await p.click('#oSubBtn'); await sleep(300);
 ok('порожній рядок', await p.evaluate(() => readItems($('oSubRows')).length===0 && $('oSubRows').children.length===1 && !$('oSubSum')));
 await put(1,'name','B3'); ok('найвища ціна 320, видно звідки', await p.inputValue(cell(1,'price'))==='320,00' && /320,00 \(замовлення № 3/.test(await txt('#oSubRows [data-subp]')), await txt('#oSubRows [data-subp]'));
 await put(1,'qty','3'); ok('ціна не залежить від к-сті; доплата +460', await p.inputValue(cell(1,'price'))==='320,00' && /^\+460,00 покупець має доплатити/.test(await txt(df)), await txt(df));
 await p.screenshot({ path: OUT + '/sub-panel.png' });
 await put(1,'qty','1'); ok('повернути −180', /^−180,00 повернути покупцю/.test(await txt(df)), await txt(df));
 await put(2,'name','Кабель'); ok('найвища і з «Продажі з ПДВ»', await p.inputValue(cell(2,'price'))==='130,00', await p.inputValue(cell(2,'price'))); await put(2,'qty','2');
 await p.fill(cell(2,'price'),'90'); await put(1,'qty','1'); ok('ручна ціна лишається, без різниці', await p.inputValue(cell(2,'price'))==='90,00' || await p.inputValue(cell(2,'price'))==='90' , await p.inputValue(cell(2,'price'))); ok('500 = без різниці', /без різниці/.test(await txt('#oSubDiff')), await txt('#oSubDiff'));
 await put(2,'price',''); await sleep(50); ok('стерта ціна → знову найвища', await p.inputValue(cell(2,'price'))==='130,00');
 await put(2,'name','Новинка'); await sleep(50); ok('товар без продажів', await p.inputValue(cell(2,'price'))==='' && /ще не продавали/.test(await txt('#oSubRows tr:nth-child(2) [data-subp]')));
 await p.click('#oSubOk'); ok('без ціни не застосовується', /Немає ціни: Новинка/.test(await txt('#oSubMsg')), await txt('#oSubMsg'));
 await p.click('#oSubX'); ok('галочки прибрано', await p.locator('.sub-tk').count()===0);
 // лише одна позиція, різниця зберігається
 await p.click('#oSubBtn'); await sleep(200); await p.click('#oSubNone'); await p.click('#oItems tr:nth-child(2) [data-subk]');
 await put(1,'name','Зарядка швидка'); await put(1,'qty','1'); await p.fill('#oSubWhy','немає в наявності'); await p.click('#oSubOk'); await sleep(200);
 ok('різниця біля «Разом» до збереження', /\+20,00/.test(await txt('#oTot')), await txt('#oTot')); await p.click('#oSave'); await sleep(300); let o = await ord('o1');
 ok('збережено з різницею', JSON.stringify(o.items.map(i=>[i.art,i.qty,i.price]))==='[["A1",2,100],["B3",1,320]]' && o.subWas===500 && o.subs[0].from.art==='B2' && o.ordered.length===2, o);
 ok('різниця в списку', /520,00\s*\+20,00/.test(await txt('tr[data-id="o1"] td.n')), await txt('tr[data-id="o1"] td.n')); await p.screenshot({ path: OUT + '/sub-list.png' });
 ok('сортування за сумою бачить число', await p.evaluate(() => tfCell(document.querySelector('tr[data-id="o1"] td[data-num]')).n)===520);
 // друга заміна: різниця від початкової суми
 await open('o1'); ok('різниця в картці', /\+20,00/.test(await txt('#oTot'))); await p.screenshot({ path: OUT + '/sub-card.png' });
 await p.click('#oSubBtn'); await sleep(200); await put(1,'name','Зарядка'); await put(1,'qty','1'); ok('друга заміна: від 500', /^−200,00/.test(await txt(df)), await txt(df));
 await p.click('#oSubOk'); await p.click('#oSave'); await sleep(300); o = await ord('o1'); ok('дві позиції → одна, −200', o.items.length===1 && o.subWas===500 && o.subs[1].fromL.length===2 && /−200,00/.test(await txt('tr[data-id="o1"] td.n')), o);
 await open('o1'); await p.click('#oSubUndo'); ok('після повернення різниці немає', !/повернути|доплат/.test(await txt('#oTot'))); await p.click('#oSave'); await sleep(200); o = await ord('o1'); ok('повернуто замовлене', o.items.length===2 && o.items[1].art==='B2' && !o.subs && !o.ordered && o.subWas==null, o);
 await open('o2'); await p.click('#oSubBtn'); await sleep(200); ok('одна позиція — без галочок', await p.evaluate(() => $('oSubPick').hidden && !document.querySelector('.sub-tk').offsetParent));
 await p.evaluate(() => closeDlg());
 // 2. друк
 await p.evaluate(() => render()); await p.click('tr[data-id="o1"] [data-docm]'); await sleep(200); await p.screenshot({ path: OUT + '/set-menu.png' });
 await p.click('.dmenu [data-k="set"]'); await sleep(700);
 const fr = p.frames().find(f=>f!==p.mainFrame()); const h = await fr.evaluate(() => [...document.querySelectorAll('.pg h1')].map(x=>x.textContent.split(' №')[0]));
 ok('рахунок + 2 видаткові', JSON.stringify(h)==='["Рахунок на оплату","Видаткова накладна","Видаткова накладна"]', h);
 const html = await fr.content(); const q = await ctx.newPage(); await q.setContent(html); const pdf = await q.pdf({preferCSSPageSize:true}); await q.close();
 ok('3 аркуші', (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length===3); require('fs').writeFileSync(OUT + '/set.pdf', pdf);
 await p.evaluate(() => $('pfDlg').close());
 // 3. Prom
 const need = (id, ch) => p.evaluate(([id, ch]) => { const o = S.data.n9orders.find(o=>o.promId===id), c = Object.assign(JSON.parse(JSON.stringify(o)), ch); return promNeed(c); }, [String(id), ch||{}]);
 const T = {ttn:'20450000000999'};
 ok('статус знайдено', await p.evaluate(() => promShipSt().st)==='custom-77');
 ok('без ТТН нічого', await need(702)==='' && await need(705)==='');
 ok('ТТН → Отправлен', await need(702,T)==='custom-77' && await need(703,T)==='custom-77' && await need(705,T)==='custom-77');
 ok('Возврат не чіпаємо', await need(704,T)===''); ok('уже Отправлен', await need(701)==='');
 ok('вдруге на ту саму ТТН не ставимо', await need(703,{...T, mkShip:T.ttn})==='');
 ok('оплачено й відвантажено, але в дорозі — не «Виконано»', await need(702,{...T, payDate:day(1), shipDate:day(1)})==='custom-77');
 ok('отримано → Виконано', await need(701,{rcvDate:day(0)})==='delivered'); ok('самовивіз оплачено → Виконано', await need(702,{payDate:day(1), shipDate:day(1)})==='delivered');
 await p.evaluate(async d => { await ZV_CLOUD.prom.saveKey('tok', d); }, day(20));
 await p.evaluate(async t => { S.data.n9orders.find(o=>o.promId==='702').ttn = t; await z9MkSync(); }, T.ttn); await sleep(500);
 o = await ord('prom-702'); ok('передано, назва статусу є', o.mkSt.st==='custom-77' && o.mkSt.t==='Отправлен' && o.mkPush.st==='done' && o.mkShip===T.ttn, [o.mkSt, o.mkPush]);
 // старий SQL: повідомлення і «Прийнято», як раніше
 await p.route('**/rpc/zv_prom_status', (rt, rq) => /custom-/.test(rq.postData()) ? rt.fulfill({status:400, contentType:'application/json', body:'{"message":"bad args"}'}) : rt.continue());
 await p.evaluate(async t => { S.data.n9orders.find(o=>o.promId==='705').ttn = t; await z9MkSync(); await z9MkSync(); }, '20450000000998'); o = await ord('prom-705');
 ok('старий SQL → «Прийнято»', o.mkSt.st==='received' && o.mkPush.st==='done', [o.mkSt, o.mkPush]);
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1200); await p.evaluate(() => $('promSet').scrollIntoView()); await p.screenshot({ path: OUT + '/prom-set.png' });
 console.log(bad ? 'ПОМИЛОК: ' + bad : 'усе добре'); await br.close(); process.exit(bad ? 1 : 0); })();
