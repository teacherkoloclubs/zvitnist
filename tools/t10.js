// 9119 сам оновлює звіт; «Звітність» → кнопка «Отримати з 9119»
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
(async()=>{ const br = await chromium.launch();
 const open = async page => { const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage(); p.on('pageerror', e => console.log(page, 'PAGEERROR', e.message)); p.on('dialog', d => { console.log('dialog', d.message()); d.accept(); });
   await p.goto(BASE + page); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500); return p; };
 const Z = await open('index.html');
 await Z.evaluate(() => { S.tab = 'kvvonline'; render(); }); await sleep(800);
 console.log('button:', await Z.$eval('#zcKonPull', b => b.textContent + ' | ' + b.title), '| file input:', !!(await Z.$('#konFile')));
 console.log('hint:', (await Z.evaluate(() => document.querySelector('main .hint').textContent)).slice(0, 200));
 const N = await open('9119.html');
 const st = await (await fetch(BASE + '__state')).json(); console.log('out rows:', st.rows.filter(r => r.app === 'z9119-out').map(r => r.key));
 // змінюємо оплату замовлення в 9119 → звіт сам оновлюється
 const info = await N.evaluate(() => { const o = S.data.orders.filter(o => !o.cancel && o.payDate).sort((a, b) => b.payDate.localeCompare(a.payDate))[0]; o.items[0].price = (Number(o.items[0].price) || 0) + 100; save(); return o.payDate.slice(0, 7); });
 await sleep(4000);
 await Z.click('#zcKonPull'); await sleep(2500);
 console.log('banner:', (await Z.textContent('#fileBanner')).slice(0, 160));
 console.log('stats:', (await Z.evaluate(() => document.querySelector('main').innerText)).slice(0, 300).replace(/\n/g, ' '));
 await Z.click('#zcKonPull'); await sleep(1500); console.log('info:', await Z.textContent('#zcKonInfo'));
 await Z.screenshot({ path: 'kon.png' });
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
