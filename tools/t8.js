// доступ другого користувача до 9119 і передача звіту у «Звітність»
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
(async()=>{ const br = await chromium.launch();
 const open = async (who, page) => { const c = await br.newContext({ viewport: { width: 1300, height: 850 } }); const p = await c.newPage(); p.on('pageerror', e => console.log(who, 'PAGEERROR', e.message)); p.on('dialog', d => { console.log(who, 'dialog', d.message().slice(0, 120)); d.accept(); });
   await p.goto(BASE + page); await p.waitForSelector('#zcEmail'); await p.fill('#zcEmail', who); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await sleep(2500); return p; };
 const migrate = async (p, zip) => { if(await p.$('#zcZip')){ await p.setInputFiles('#zcZip', zip); await p.waitForFunction(() => !document.getElementById('zcOv'), null, { timeout: 120000 }); await sleep(1000); } };
 const A = await open('a@test.ua', 'index.html'); await migrate(A, 'zv.zip');
 const A9 = await open('a@test.ua', '9119.html'); await migrate(A9, 'z9.zip');
 console.log('A fops', await A.evaluate(() => S.data.fops.map(f => (f.short || f.name) + ':' + f.code)));
 // доступ
 await A.evaluate(() => { S.tab = 'data'; render(); }); await sleep(2000);
 console.log('panel:', (await A.textContent('#zcAcc')).slice(0, 100));
 await A.fill('#zcAccEmail', 'b@test.ua'); await A.click('#zcAccAdd'); await sleep(1500);
 console.log('res:', await A.textContent('#zcAccRes')); console.log('list:', await A.textContent('#zcAcc'));
 await A.screenshot({ path: 'acc.png' });
 // B у 9119
 const B9 = await open('b@test.ua', '9119.html'); await B9.waitForFunction(() => ZV_CLOUD.ready, null, { timeout: 30000 }); await sleep(1000);
 console.log('B9 orders', await B9.evaluate(() => S.data.orders.length), 'ov', !!(await B9.$('#zcOv')));
 const Bz = await open('b@test.ua', 'index.html'); console.log('Bz:', (await Bz.textContent('#zcOv')).slice(0, 140));
 // B змінює 9119 → A9 бачить
 await B9.evaluate(() => { S.data.seller.retPhone = 'B-' + Date.now(); save(); }); await sleep(2500); await A9.evaluate(() => ZV_CLOUD.pull()); console.log('A9 sees', await A9.evaluate(() => S.data.seller.retPhone));
 // передати звіт
 const m = await B9.evaluate(() => { const o = S.data.orders.filter(o => !o.cancel && o.payDate).sort((a, b) => b.payDate.localeCompare(a.payDate))[0]; return o.payDate.slice(0, 7); });
 await B9.evaluate(m => { S.month = m; S.tab = 'report'; render(); }, m); await sleep(800);
 await B9.screenshot({ path: 'rep.png' });
 await B9.click('#zcSend'); await sleep(2000); console.log('btn:', await B9.textContent('#zcSend'));
 await A.evaluate(() => ZV_CLOUD.state && 0); await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(3000);
 console.log('A kvvOnline', await A.evaluate(m => JSON.stringify(Object.entries(S.data.kvvOnline || {}).map(([f, o]) => [f, Object.keys(o), (o[m] || {}).rows && o[m].rows.length])), m));
 console.log('A banner', (await A.textContent('#fileBanner')).slice(0, 200));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
