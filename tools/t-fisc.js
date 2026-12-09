// Фіскальний чек, створений на платформі (Prom / Rozetka / Епіцентр), 9119 build 68 (node tools/mock.js <абсолютний шлях до сайту> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const prods = [{id:'p1',art:'A1',name:'Кабель',unit:'шт'},{id:'p2',art:'B2',name:'Зарядка',unit:'шт'}];
 const prom = {501:{id:'501', d:'2026-12-07T10:00', st:'received', stn:'Прийнято', ln:'Петренко', fn:'Іван', ph:'0501112233', pv:'nova_poshta', pt:'prosale', pst:'paid', p:[{s:'A1', n:'Кабель', q:2, pr:100}],
   fz:{'fiscal_receipt.url':'https://check.checkbox.ua/aaaa-bbbb', 'fiscal_receipt.fiscal_code':'TEST-FC-1'}},
   502:{id:'502', d:'2026-12-07T10:30', st:'pending', ln:'Коваль', fn:'Ольга', ph:'0503334455', p:[{s:'A1', n:'Кабель', q:1, pr:100}], fz:{'is_fiscal_receipt_required':'true'}}};
 const rz = {601:{id:'601', d:'2026-12-07T11:00', st:'1', sg:'1', stn:'Новий', ln:'Іваненко', fn:'Олег', ph:'0672223344', city:'Львів', p:[{s:'B2', n:'Зарядка', q:1, pr:300}], fz:{'is_fiscalized':'true'}}};
 const ep = {E701:{id:'1b9c0000-0000-4000-8000-000000000001', n:'E701', d:'2026-12-07T12:00', st:'new', ln:'Сидоренко', fn:'Марія', ph:'+380931234567', p:[{s:'A1', n:'Кабель', q:1, pr:110}], fz:{'receipt.status':'error'}}};
 const row = (app, key, items) => ({owner:A, app, key, body: JSON.stringify({items, at:'2026-12-08T14:00:00', start:'2026-12-01'}), hash: app + Date.now()});
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:[], n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:prods}), hash:'s3'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[]}), hash:'s4'},
   row('z9119-prom','Prom/замовлення',prom), row('z9119-rozetka','Rozetka/замовлення',rz), row('z9119-epicentr','Епіцентр/замовлення',ep)]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1500, height: 950 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('DIALOG', d.message()); d.dismiss(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(3000);
 const fc = () => p.evaluate(() => JSON.stringify(S.data.n9orders.map(o=>[o.id, o.mkFc ? [o.mkFc.src, o.mkFc.auto?'auto':'hand', o.mkFc.fc||'', o.mkFc.url||''] : null, o.mkFcNo||0])));
 console.log('build', await p.evaluate(() => APP_BUILD)); console.log('fc', await fc());
 await p.evaluate(() => { S.tab = 'n9orders'; S.f9.st = 'all'; render(); }); await sleep(600);
 console.log('cells', JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('tr[data-id] td.st-cell')].map(td=>td.closest('tr').dataset.id+': '+td.textContent.replace(/\s+/g,' ').trim()))));
 await p.screenshot({ path: OUT + '/fisc-list.png' });
 // картка Prom 501: галочка стоїть, інформація з посиланням; знімаємо — більше не повертається
 await p.click('tr[data-id="prom-501"] td:nth-child(4)'); await sleep(500);
 console.log('card501', await p.evaluate(() => [$('fFc') && $('fFc').checked, ($('fFc')||{}).parentElement && $('fFc').parentElement.textContent.trim(), [...document.querySelectorAll('#dlg .hint')].map(h=>h.textContent).filter(t=>/платформі|Prom:/.test(t) || /Фіскальний чек створено/.test(t)).join(' | ')].join(' || ')));
 await p.screenshot({ path: OUT + '/fisc-card.png' });
 await p.uncheck('#fFc'); await p.click('#oSave'); await sleep(300);
 await p.evaluate(() => { const d = ZV_CLOUD.prom.data(); z9ApplyProm(d.items, d.start); }); console.log('after uncheck+resync', await fc());
 // ручна галочка на Епіцентрі (там чек «error» — сам не ставиться)
 await p.click('tr[data-id="ep-E701"] td:nth-child(4)'); await sleep(500); await p.check('#fFc'); await p.click('#oSave'); await sleep(300);
 console.log('after hand ep', await fc());
 console.log('cbCanQuick rz', await p.evaluate(() => { const o = S.data.n9orders.find(o=>o.rzId==='601'); o.payDate = '2026-12-08'; return [!!o.mkFc, cbCanQuick(o)].join(','); }));
 await br.close();
})();
