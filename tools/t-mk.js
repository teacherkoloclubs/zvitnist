// Товари й статуси замовлень маркетплейсів, Епіцентр (9119 build 61) (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const it = (n,a,q,p)=>({name:n, art:a, unit:'шт', qty:q, price:p});
 const sup = [ {id:'s1', no:'П1', date:'2026-11-01', supplierId:'', items:[it('Кабель','A1',10,50), it('Зарядка','B2',5,150), it('Зарядка швидка','B3',5,180)]} ];
 const prods = [{id:'p1',art:'A1',name:'Кабель',unit:'шт'},{id:'p2',art:'B2',name:'Зарядка',unit:'шт'},{id:'p3',art:'B3',name:'Зарядка швидка',unit:'шт'}];
 const prom = {501:{id:'501', d:'2026-12-07T10:00', st:'pending', stn:'Новий', ln:'Петренко', fn:'Іван', ph:'0501112233', adr:'Київ, №5: вул. Хрещатик', pv:'nova_poshta', p:[{s:'A1', n:'Кабель', q:2, pr:100}]}};
 const rz = {601:{id:'601', d:'2026-12-07T11:00', st:'1', sg:'1', stn:'Новий', ln:'Іваненко', fn:'Олег', ph:'0672223344', city:'Львів', dsv:'Нова Пошта', br:'3', p:[{s:'B2', n:'Зарядка', q:1, pr:300}]}};
 const ep = {E701:{id:'1b9c0000-0000-4000-8000-000000000001', n:'E701', d:'2026-12-07T12:00', st:'new', ln:'Сидоренко', fn:'Марія', ph:'+380931234567', pv:'nova_poshta', pay:'pay_on_delivery', p:[{s:'A1', e:'EP-55', n:'Кабель USB', q:1, pr:110}]}};
 const row = (app, key, items) => ({owner:A, app, key, body: JSON.stringify({items, at:'2026-12-08T14:00:00', start:'2026-12-01'}), hash: app + Date.now()});
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:sup, n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:prods}), hash:'s3'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[]}), hash:'s4'},
   row('z9119-prom','Prom/замовлення',prom), row('z9119-rozetka','Rozetka/замовлення',rz), row('z9119-epicentr','Епіцентр/замовлення',ep)]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(3000);
 const ords = () => p.evaluate(() => S.data.n9orders.map(o=>({id:o.id, no:o.no, plat:o.platform, items:o.items.map(i=>i.art+'x'+i.qty+'@'+i.price).join(','), st:mkStageTxt(o), k:(mkStage(o)||{}).k, subs:(o.subs||[]).length, chg:(o.mkChg||[]).length, diff:o.mkDiff?o.mkDiff.why:'', lines:o.mkLines})));
 console.log('build', await p.evaluate(() => APP_BUILD)); console.log('created', JSON.stringify(await ords()));
 // 1) Prom: замінили кабель на швидку зарядку, власний статус «Обробляється»
 await p.evaluate(() => { const d = ZV_CLOUD.prom.data(); d.items['501'] = Object.assign({}, d.items['501'], {st:'custom-12', stn:'Обробляється', p:[{s:'B3', n:'Зарядка швидка', q:1, pr:350}]}); z9ApplyProm(d.items, d.start); });
 // 2) Rozetka: замовлення вже відвантажене, потім змінили кількість; статус «Передано в службу доставки»
 await p.evaluate(() => { const o = S.data.n9orders.find(o=>o.rzId==='601'); o.shipDate = '2026-12-08'; const d = ZV_CLOUD.rozetka.data(); d.items['601'] = Object.assign({}, d.items['601'], {st:'3', stn:'Передано в службу доставки', p:[{s:'B2', n:'Зарядка', q:2, pr:300}]}); z9ApplyRozetka(d.items, d.start); });
 // 3) Епіцентр: «Відправлено» з ТТН
 await p.evaluate(() => { const d = ZV_CLOUD.epicentr.data(); d.items['E701'] = Object.assign({}, d.items['E701'], {st:'sent', ttn:'20450000000001'}); z9ApplyEpicentr(d.items, d.start); });
 console.log('after', JSON.stringify(await ords()));
 console.log('promNeed', await p.evaluate(() => { const o = S.data.n9orders.find(o=>o.promId==='501'); o.ttn = '20450000000009'; const r = promNeed(o); o.ttn=''; return JSON.stringify(r); }));
 console.log('toast', await p.evaluate(() => [...document.querySelectorAll('.toast, #toast')].map(t=>t.textContent).join(' | ').slice(0,400)));
 await p.evaluate(() => { S.tab = 'n9orders'; S.f9.st = 'all'; render(); }); await sleep(600);
 console.log('cells', JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('tr[data-id] td.st-cell')].map(td=>td.textContent.replace(/\s+/g,' ').trim()))));
 await p.screenshot({ path: OUT + '/mk-list.png' });
 await p.selectOption('#oMkF', 'k:ship'); await sleep(400);
 console.log('filter ship', await p.evaluate(() => [...document.querySelectorAll('tr[data-id]')].map(t=>t.dataset.id).join(',')));
 await p.selectOption('#oMkF', ''); await sleep(300);
 // картка Rozetka: застосувати зміни вручну
 await p.click('tr[data-id="rz-601"] td:nth-child(4)'); await sleep(500);
 console.log('rz card', await p.evaluate(() => ($('oMkChg')||{}).textContent.replace(/\s+/g,' ').slice(0,300)), '| head', await p.evaluate(() => document.querySelector('#dlg h3').textContent.replace(/\s+/g,' ')));
 await p.screenshot({ path: OUT + '/mk-rzcard.png' });
 await p.click('#oMkApply'); await sleep(600);
 console.log('rz applied', JSON.stringify((await ords()).find(o=>o.id==='rz-601')));
 await p.evaluate(() => closeDlg()); await sleep(200);
 await p.click('tr[data-id="prom-501"] td:nth-child(4)'); await sleep(500);
 console.log('prom card', await p.evaluate(() => ($('oMkChg')||{}).textContent.replace(/\s+/g,' ').slice(0,300)), '| sub', await p.evaluate(() => ($('oSubInfo')||{}).textContent||'').then(s=>s.slice(0,120)));
 await p.screenshot({ path: OUT + '/mk-promcard.png' });
 await p.evaluate(() => closeDlg());
 console.log('stock', JSON.stringify(await p.evaluate(() => stockRows().map(r=>[r.art, r.bal]))));
 // повторне застосування тих самих даних нічого не змінює
 console.log('idempotent', await p.evaluate(() => { const a = JSON.stringify(S.data.n9orders); z9ApplyProm(ZV_CLOUD.prom.data().items, '2026-12-01'); z9ApplyRozetka(ZV_CLOUD.rozetka.data().items, '2026-12-01'); z9ApplyEpicentr(ZV_CLOUD.epicentr.data().items, '2026-12-01'); return a === JSON.stringify(S.data.n9orders); }));
 // замовлення до build 61 (без підпису), товар виправлено вручну: не переписується, лише позначка
 console.log('old order', await p.evaluate(() => { const o = S.data.n9orders.find(o=>o.promId==='501'); delete o.mkLines; o.items = [{art:'A1', name:'Кабель', unit:'шт', qty:1, price:350}]; z9ApplyProm(ZV_CLOUD.prom.data().items, '2026-12-01'); return JSON.stringify({items:o.items.map(i=>i.art), diff:o.mkDiff, badge:mkBadge(o).replace(/<[^>]+>/g,'')}); }));
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1500);
 console.log('epSet', await p.evaluate(() => ($('epSet')||{}).textContent.replace(/\s+/g,' ').slice(0,200)));
 await p.evaluate(() => $('epSet').scrollIntoView()); await p.screenshot({ path: OUT + '/mk-epset.png' });
 await br.close(); })();
