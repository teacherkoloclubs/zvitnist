// «Невикуплені посилки» (9119 build 57): список, лічильник у меню, дзвінок, «Опрацьовано» (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
(async()=>{
 const mk = (id, no, ttn, extra) => Object.assign({id, no, date: day(-8), customerId:'c1', ttn, phone:'0505558052', platform:'Prom', items:[{name:'Товар', art:'A1', qty:1, price:500}], invDate:'', payDate:'', shipDate: day(-7), cancel:false}, extra||{});
 const n9 = [ mk('n1', 1, '59000000000001'), mk('n2', 2, '59000000000002'), mk('n3', 3, '59000000000003'), mk('n4', 4, '59000000000004'), mk('n5', 5, '59000000000005', {cancel:true}), mk('n6', 6, '59000000000006') ];
 const items = { '59000000000001': {c:7, s:'Прибув у відділення', ad: day(-6) + ' 09:00:00', cod: 500, city:'Львів', wh:'Відділення №5'},
   '59000000000002': {c:7, s:'Прибув у відділення', ad: day(-1) + ' 09:00:00', dfs: day(6), city:'Київ', wh:'Відділення №1'},
   '59000000000003': {c:103, s:'Відмова одержувача', ur:'Відмова від отримання', rt:'59000000009999', city:'Одеса', wh:'Відділення №2'},
   '59000000000004': {c:9, s:'Відправлення отримано'},
   '59000000000005': {c:7, s:'Прибув у відділення', ad: day(-3)},
   '59000000000006': {c:8, s:'Прибув у поштомат', ad: day(-5) + ' 09:00:00', dfs: day(-1), sa: '20'} };
 const rows = [ {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Іваненко Петро', phone:'0505558052', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Товар', unit:'шт'}]}), hash:'s3'},
   {owner:A, app:'z9119-np', key:'НП/статуси', body: JSON.stringify({type:'z9119-np', ts: Date.now(), at: new Date().toISOString().slice(0,19), err:null, items}), hash:'np1', ts: Date.now()} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch(); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('console', m => { if(m.type()==='error') console.log('CONSOLE', m.text().slice(0,200)); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 console.log('build', await p.evaluate(() => APP_BUILD), 'np items', await p.evaluate(() => Object.keys((npData()||{}).items||{}).length));
 console.log('menu:', await p.evaluate(() => { const b = document.querySelector('button[data-tab="n9np"]'); return b ? b.textContent : 'НЕМАЄ'; }));
 await p.evaluate(() => { S.tab = 'n9np'; render(); }); await sleep(500);
 const rowsTxt = () => p.evaluate(() => [...document.querySelectorAll('table.npu tbody tr')].map(tr => (tr.classList.contains('npu-hot')?'[!] ':'') + tr.innerText.replace(/\s+/g,' ').trim()));
 console.log((await rowsTxt()).join('\n'));
 console.log('chips:', await p.evaluate(() => [...document.querySelectorAll('.chip[data-st]')].map(x=>x.textContent).join(' | ')));
 await p.screenshot({ path: '/tmp/s/npu.png', fullPage: true });
 // дзвінок
 await p.click('tr[data-id="n1"] [data-call]'); await sleep(300); await p.click('[data-q="Заберуть завтра"]'); await p.click('#npuSave'); await sleep(500);
 console.log('after call n1:', (await rowsTxt()).find(r => r.includes('№') || r.startsWith('1 ') || r.includes(' 1 ')) );
 console.log('calls:', await p.evaluate(() => JSON.stringify(orderBy('n1').npCalls)));
 // опрацьовано
 await p.click('tr[data-id="n3"] [data-done]'); await sleep(400);
 console.log('after done:', (await rowsTxt()).length, 'npDone', await p.evaluate(() => orderBy('n3').npDone));
 console.log('menu badge:', await p.evaluate(() => document.querySelector('button[data-tab="n9np"]').textContent));
 await p.click('.chip[data-st="done"]'); await sleep(300); console.log('done list:', (await rowsTxt()).join(' / '));
 // картка замовлення
 await p.click('.chip[data-st="open"]'); await sleep(300); await p.click('tr[data-id="n2"] td:first-child'); await sleep(500);
 console.log('dialog np:', (await p.textContent('.np-box')).replace(/\s+/g,' ').trim());
 await p.screenshot({ path: '/tmp/s/npu-dlg.png' });
 await p.keyboard.press('Escape'); await sleep(300);
 await p.click('tr[data-id="n1"] [data-call]'); await sleep(300); await p.screenshot({ path: '/tmp/s/npu-call.png' }); await p.keyboard.press('Escape');
 // мобільний
 await p.setViewportSize({ width: 390, height: 844 }); await sleep(600); await p.screenshot({ path: '/tmp/s/npu-m.png' });
 await sleep(3000); const st = await (await fetch(BASE + '__state')).json(); console.log('saved rows:', st.rows.map(r => r.app + ':' + r.key).join(', '));
 await br.close(); process.exit(0);
})();
