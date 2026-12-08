// Checkbox: налаштування, чек продажу (з розбиттям рядка), позначки, чек повернення, закриття зміни (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const n9 = [ {id:'n1', no:1, date:'2026-12-03', customerId:'c1', ttn:'', phone:'0505558052', items:[{name:'Товар', art:'A1', unit:'шт', qty:3, price:333.34}, {name:'Інше', art:'B2', unit:'шт', qty:1, price:99.9}], invDate:'', payDate:'2026-12-03', shipDate:'2026-12-03', cancel:false} ];
 const rows = [ {owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Іван Петренко', email:'ivan@example.com', phone:'', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119', key:'Товари/товари.json', body: JSON.stringify({products:[{id:'p1', art:'A1', name:'Товар', unit:'шт'}, {id:'p2', art:'B2', name:'Інше', unit:'шт'}]}), hash:'s3'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch(); const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('dialog', d.message().slice(0,150)); d.accept(); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 console.log('build', await p.evaluate(() => APP_BUILD), 'n9', await p.evaluate(() => S.data.n9orders.length + ' cust ' + S.data.customers.length));
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1500);
 console.log('settings:', (await p.textContent('#cbSet')).replace(/\s+/g,' ').slice(0, 300));
 await p.fill('#cbLic', 'LICKEY'); await p.fill('#cbLogin', 'cashier1'); await p.fill('#cbPass', 'pw'); await p.click('#cbSave'); await sleep(1500);
 console.log('after save:', (await p.textContent('#cbSet')).replace(/\s+/g,' ').slice(300, 700));
 await p.screenshot({ path: '/tmp/cbw/cb-settings.png', fullPage: true });
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(500);
 await p.click('tr[data-id="n1"]'); await sleep(500); await p.click('#oCb'); await sleep(500); if(await p.$('#cbMore')){ console.log('quick:', (await p.textContent('#dlgForm')).replace(/\s+/g,' ').slice(0,160)); await p.click('#cbMore'); await sleep(400); }
 console.log('dlg:', (await p.textContent('#dlgForm')).replace(/\s+/g,' ').slice(0, 400));
 await p.screenshot({ path: '/tmp/cbw/cb-dlg.png' });
 await p.click('#cbGo'); await sleep(300); console.log('confirm text:', await p.textContent('#cbGo')); await p.click('#cbGo'); await sleep(9000);
 console.log('res:', (await p.textContent('#cbRes')).replace(/\s+/g,' '));
 console.log('order cb:', JSON.stringify(await p.evaluate(() => S.data.n9orders[0].cb)));
 await p.screenshot({ path: '/tmp/cbw/cb-done.png' });
 const log = await (await fetch(BASE + '__cblog')).json().catch(()=>null); if(log) console.log('payload:', JSON.stringify(log[0]));
 await p.click('#cbBack'); await sleep(500); await p.click('#oCancel'); await sleep(300);
 console.log('badge:', await p.$$eval('.np-b', a => a.map(x => x.textContent).join(' | ')), '| shift:', await p.textContent('#oCbSh'));
 await p.screenshot({ path: '/tmp/cbw/cb-list.png' });
 // повернення
 await p.click('tr[data-id="n1"]'); await sleep(400); await p.click('#oCr'); await sleep(400);
 await p.evaluate(() => { const tb = document.getElementById('crItems'); [...tb.querySelectorAll('tr')].slice(1).forEach(t => t.remove()); tb.querySelector('[data-k=qty]').value = '1'; });
 await p.click('#crS'); await sleep(400); await p.click('#view tr[data-id]'); await sleep(400); await p.click('#crCb'); await sleep(500);
 console.log('ret dlg:', (await p.textContent('#dlgForm')).replace(/\s+/g,' ').slice(0, 300));
 await p.click('#cbGo'); await p.click('#cbGo'); await sleep(8000);
 console.log('ret cb:', JSON.stringify(await p.evaluate(() => S.data.n9cret[0].cb)));
 if(log !== null){ const l2 = await (await fetch(BASE + '__cblog')).json(); console.log('ret payload:', JSON.stringify(l2[1])); }
 await p.click('#cbBack'); await sleep(300); await p.click('#crC'); await sleep(300);
 console.log('cret badge:', await p.$$eval('#view .np-b', a => a.map(x => x.textContent).join(' | ')));
 await p.evaluate(() => { S.tab = 'n9orders'; render(); }); await sleep(400); await p.click('#oCbClose'); await sleep(4000);
 console.log('toast:', await p.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ')), '| shift:', await p.textContent('#oCbSh'));
 await p.evaluate(() => { S.tab = 'help'; render(); }); console.log('help has CB:', await p.evaluate(() => document.body.innerText.includes('Checkbox: фіскальні чеки')));
 await sleep(2500); const st = await (await fetch(BASE + '__body?k=' + encodeURIComponent(A + '|z9119|Замовлення 9119/замовлення-9119.json'))).json(); console.log('cloud cb:', JSON.stringify(st.n9orders[0].cb && st.n9orders[0].cb.st), JSON.stringify(st.n9cret[0] && st.n9cret[0].cb && st.n9cret[0].cb.st));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
