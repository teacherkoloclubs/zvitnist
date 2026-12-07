// Створення ТТН Нової пошти з 9119, наклейка, номер у Prom (9119 build 50) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const n9 = [ {id:'prom-444512013', no:7, date:'2026-12-06', customerId:'c1', platform:'Prom', region:'Київська', city:'Київ', courier:'Нова Пошта', branch:'5', phone:'+38 050 111 2233', items:[{name:'Кабель', art:'A1', unit:'шт', qty:2, price:150}], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'444512013', src:'prom'},
   {id:'x1', no:9, date:'2026-12-05', customerId:'c1', platform:'телефон', city:'Львів', courier:'Укрпошта', items:[{name:'Кабель', art:'A1', unit:'шт', qty:1, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван Іванович', city:'Київ', fop:'kai'}]}), hash:'s4'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message));
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 // без відправника
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 await p.click('tr[data-id="prom-444512013"]'); await sleep(500);
 console.log('bar before key:', (await p.textContent('.np-bar')).trim());
 await p.click('#oTtn'); await sleep(1500); console.log('no key:', (await p.textContent('#dlgForm .warn')).trim()); await p.click('#tBack'); await sleep(300); await p.click('#oCancel');
 // ключ і відправник
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1200);
 await p.fill('#npKey', 'abc'); await p.click('#npSave'); await sleep(2500);
 console.log('snd panel:', (await p.textContent('#npSnd')).replace(/\s+/g, ' ').slice(0, 200));
 await p.click('#npsEdit'); await sleep(5000);
 console.log('snd form:', await p.evaluate(() => ['npsS', 'npsC', 'npsCity', 'npsWh'].map(id => { const s = document.getElementById(id); return s.options[s.selectedIndex] ? s.options[s.selectedIndex].text : '-'; }).join(' | ')));
 await p.fill('#npsWhQ', '1'); await sleep(2500);
 console.log('snd wh:', await p.evaluate(() => { const s = document.getElementById('npsWh'); return s.options[s.selectedIndex].text; }));
 await p.screenshot({ path: OUT + '/ttn-settings.png', fullPage: false });
 await p.click('#npsSave'); await sleep(1500);
 console.log('snd saved:', (await p.textContent('#npSnd')).replace(/\s+/g, ' ').slice(0, 260));
 // створити ТТН
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 await p.click('tr[data-id="prom-444512013"]'); await sleep(500); await p.click('#oTtn'); await sleep(6000);
 console.log('ttn form:', await p.evaluate(() => ['tLn', 'tFn', 'tMn', 'tPh', 'tSum', 'tCost'].map(id => document.getElementById(id).value).join(' | ')),
   await p.evaluate(() => ['tCity', 'tWh', 'tPay', 'tPayer'].map(id => { const s = document.getElementById(id); return s.options[s.selectedIndex] ? s.options[s.selectedIndex].text : '-'; }).join(' | ')));
 await p.screenshot({ path: OUT + '/ttn-dialog.png' });
 // латиниця → помилка НП
 await p.fill('#tLn', 'Petrenko'); await p.click('#tGo'); await sleep(2500); console.log('latin err:', (await p.textContent('#tRes')).trim());
 await p.fill('#tLn', 'Петренко'); await p.click('#tGo'); await sleep(4000);
 console.log('result:', (await p.textContent('#tRes')).replace(/\s+/g, ' ').trim());
 await p.screenshot({ path: OUT + '/ttn-done.png' });
 const log = await (await fetch(BASE + '__nplog')).json(); const sv = log.find(x => x.m === 'InternetDocument.save');
 console.log('save props:', JSON.stringify(sv.P), 'ref', sv.ref);
 console.log('order:', JSON.stringify(await p.evaluate(() => { const o = S.data.n9orders.find(x => x.id === 'prom-444512013'); return [o.ttn, o.npAuto, o.courier]; })));
 // друк
 const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('#tPrint')]); await sleep(2500);
 console.log('label window:', (await pop.content()).replace(/\s+/g, ' ').slice(0, 200)); await pop.close();
 // повторно: друге ТТН не створюється
 const dup = await p.evaluate(() => ZV_CLOUD.np.call('InternetDocument.save', {}, 'prom-444512013')); console.log('dup:', JSON.stringify(dup).slice(0, 80));
 await p.click('#tBack'); await sleep(2500);
 console.log('bar after:', (await p.textContent('.np-bar')).replace(/\s+/g, ' ').trim());
 await p.screenshot({ path: OUT + '/ttn-order.png' });
 // видалити ТТН
 await p.click('#oTtnDel'); await sleep(200); await p.click('#oTtnDel'); await sleep(2500);
 console.log('after delete:', JSON.stringify(await p.evaluate(() => S.data.n9orders.find(x => x.id === 'prom-444512013').ttn)), (await p.textContent('.np-bar')).trim());
 await p.click('#oCancel');
 // Укрпошта: кнопки немає
 await p.click('tr[data-id="x1"]'); await sleep(400); console.log('ukrposhta bar:', await p.$('.np-bar') ? 'є' : 'немає'); await p.click('#oCancel');
 // made з іншого пристрою ставить ТТН
 await p.evaluate(() => z9ApplyNpMade({x1: {ttn: '20451000000099', doc: 'd9'}}));
 console.log('made applied:', await p.evaluate(() => S.data.n9orders.find(x => x.id === 'x1').ttn));
 await p.evaluate(() => { S.tab = 'help'; render(); }); console.log('help:', await p.evaluate(() => document.body.innerText.includes('Нова пошта: створення ТТН і наклейка')));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
