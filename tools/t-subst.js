// Заміна товару в замовленні (9119 build 60) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const n9 = [ {id:'o1', no:1, date:'2026-12-01', time:'10:00', customerId:'c1', platform:'телефон', city:'Київ', courier:'Нова Пошта', items:[it('Кабель','A1',2,100), it('Зарядка','B2',1,300)], invDate:'2026-12-01', payDate:'2026-12-02', shipDate:'2026-12-02', cancel:false} ];
 const sup = [ {id:'s1', no:'П1', date:'2026-11-01', supplierId:'', items:[it('Кабель','A1',10,50), it('Зарядка','B2',5,150), it('Зарядка швидка','B3',5,180)]} ];
 const prods = [{id:'p1',art:'A1',name:'Кабель',unit:'шт'},{id:'p2',art:'B2',name:'Зарядка',unit:'шт'},{id:'p3',art:'B3',name:'Зарядка швидка',unit:'шт'}];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:prods}), hash:'s3'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', city:'Київ', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD), 'products', await p.evaluate(() => S.data.products.length));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(600);
 await p.click('tr[data-id="o1"] td:nth-child(4)'); await sleep(500);
 await p.click('#oSubBtn'); await sleep(300);
 await p.fill('#oSubRows tr[data-i="1"] [data-sn]', 'Зарядка швидка'); await p.dispatchEvent('#oSubRows tr[data-i="1"] [data-sn]', 'change');
 await p.fill('#oSubRows tr[data-i="1"] [data-sp]', '320'); await p.dispatchEvent('#oSubRows tr[data-i="1"] [data-sp]', 'input');
 await p.fill('#oSubWhy', 'немає в наявності, погоджено'); await sleep(200);
 console.log('msg', await p.evaluate(() => $('oSubMsg').textContent + ' | ' + $('oSubRows').querySelector('[data-ss]') ));
 await p.screenshot({ path: OUT + '/sub-panel.png' });
 await p.click('#oSubOk'); await sleep(300);
 console.log('rows', JSON.stringify(await p.evaluate(() => readItems($('oItems')))));
 await p.click('#oSave'); await sleep(400);
 const o = await p.evaluate(() => { const o = S.data.n9orders[0]; return {items:o.items, ordered:o.ordered, subs:o.subs, subNote:o.subNote}; });
 console.log('saved', JSON.stringify(o));
 console.log('stock', JSON.stringify(await p.evaluate(() => { S.tab='n9orders'; return stockRows().map(r=>[r.art, r.bal]); })));
 console.log('badge', await p.evaluate(() => !!document.querySelector('tr[data-id="o1"]').textContent.includes('заміна')));
 await p.click('tr[data-id="o1"] td:nth-child(4)'); await sleep(500);
 console.log('info', await p.evaluate(() => $('oSubInfo') && $('oSubInfo').textContent.slice(0,200)));
 await p.screenshot({ path: OUT + '/sub-card.png' });
 await p.click('#dlgForm [data-d="nak"]'); await sleep(800);
 let nak = await p.evaluate(() => document.querySelector('#pfDlg').textContent); for(const f of p.frames()) if(f!==p.mainFrame()) nak += await f.evaluate(() => document.body ? document.body.textContent : '').catch(()=>'');
 console.log('nak has B3', nak.includes('Зарядка швидка'), 'note', /замість замовленого/.test(nak), 'total 520', nak.includes('520,00'));
 await p.screenshot({ path: OUT + '/sub-nak.png' });
 await p.evaluate(() => { $('pfDlg').close(); }); await sleep(300);
 // undo
 await p.click('tr[data-id="o1"] td:nth-child(4)'); await sleep(500); await p.click('#oSubUndo'); await sleep(200); await p.click('#oSave'); await sleep(300);
 console.log('undo', JSON.stringify(await p.evaluate(() => { const o = S.data.n9orders[0]; return {items:o.items.map(i=>i.art+'x'+i.qty+'@'+i.price), ordered:!!o.ordered, subs:!!o.subs}; })));
 await br.close(); })();
