const { chromium } = require('playwright');
const ZIP = process.argv[2], PAGE = process.argv[3] || 'index.html', BASE = 'http://localhost:8787/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const state = async () => (await fetch(BASE + '__state')).json();
(async () => {
  const br = await chromium.launch();
  const mk = async (name) => { const ctx = await br.newContext({ viewport: { width: 1300, height: 850 } }); const p = await ctx.newPage();
    p.on('console', m => { if(m.type() === 'error' || m.type() === 'warning') console.log(name, 'console', m.type(), m.text().slice(0, 200)); });
    p.on('pageerror', e => console.log(name, 'PAGEERROR', e.message)); p.on('dialog', d => { console.log(name, 'dialog:', d.message().slice(0, 150)); d.accept(); });
    await p.goto(BASE + PAGE); return p; };
  const login = async (p) => { await p.waitForSelector('#zcEmail', { timeout: 15000 }); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); };
  const A = await mk('A');
  await A.screenshot({ path: 'a0-login.png' });
  await login(A);
  await A.waitForSelector('#zcZip', { state: 'attached', timeout: 15000 });
  await A.screenshot({ path: 'a1-migrate.png' });
  await A.setInputFiles('#zcZip', ZIP);
  await A.waitForFunction(() => !document.getElementById('zcOv'), null, { timeout: 120000 });
  await sleep(1500);
  console.log('A status:', await A.textContent('#saveState'));
  console.log('A banner:', (await A.textContent('#fileBanner')).slice(0, 200));
  let s = await state(); console.log('rows', s.rows.length, s.rows.map(r => r.key + ':' + r.len).join(' | ')); console.log('objs', s.objs.length, s.objs.filter(x => /backup/.test(x)));
  const sumA = await A.evaluate(() => JSON.stringify({ e: (S.data.employees||[]).length, f: (S.data.fops||[]).length, files: (S.data.files||[]).length, docs: (S.data.documents||[]).length, orders: (S.data.orders||[]).length }));
  console.log('A data', sumA);
  await A.screenshot({ path: 'a2-after.png' });
  // зміна на A
  await A.evaluate(() => { S.data.zcTest = 'A1'; if(S.data.employees && S.data.employees[0]) S.data.employees[0].phone = '+380001112233'; save(); });
  await sleep(3000); console.log('A after edit:', await A.textContent('#saveState'));
  // пристрій B
  const B = await mk('B'); await login(B);
  await B.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 });
  await sleep(4000);
  const sumB = await B.evaluate(() => JSON.stringify({ e: (S.data.employees||[]).length, f: (S.data.fops||[]).length, files: (S.data.files||[]).length, withData: (S.data.files||[]).filter(f=>f.data).length, docs: (S.data.documents||[]).length, orders: (S.data.orders||[]).length, t: S.data.zcTest, ph: S.data.employees && S.data.employees[0] && S.data.employees[0].phone }));
  console.log('B data', sumB);
  const eq = await Promise.all([A, B].map(p => p.evaluate(() => { const x = dataToFiles(); delete x['info.json']; return JSON.stringify(Object.keys(x).filter(k=>!/^Скани\/(?!скани)/.test(k)).sort().map(k => [k, x[k].replace(/"_[a-zA-Z]+": [^\n]*\n/g,'')])); })));
  console.log('A==B sections', eq[0] === eq[1]);
  // B змінює, A підтягує
  await B.evaluate(() => { S.data.zcTest = 'B2'; save(); }); await sleep(2500);
  await A.evaluate(() => ZV_CLOUD.pull()); await sleep(500);
  console.log('A sees', await A.evaluate(() => S.data.zcTest), 'A status', await A.textContent('#saveState'));
  // збій мережі під час запису
  await fetch(BASE + '__fail?n=3'); await A.evaluate(() => { S.data.zcTest = 'A3'; save(); }); await sleep(2500);
  console.log('A during fail:', await A.textContent('#saveState'));
  await sleep(12000); console.log('A after retry:', await A.textContent('#saveState'));
  await B.evaluate(() => ZV_CLOUD.pull()); console.log('B sees', await B.evaluate(() => S.data.zcTest));
  // одночасна зміна: B офлайн-подібно (без push), A змінює той самий розділ
  // вкладка Дані
  await B.evaluate(() => { S.tab = 'data'; render(); }); await sleep(2000); await B.screenshot({ path: 'b-data.png', fullPage: false });
  console.log('B data tab:', (await B.textContent('#view')).slice(0, 400));
  await B.evaluate(() => { S.tab = 'help'; render(); }); await sleep(800);
  console.log('help has cloud:', await B.evaluate(() => document.getElementById('view').textContent.includes('Збереження даних у хмарі')));
  // телефон
  const ph = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); const P = await ph.newPage(); P.on('pageerror', e => console.log('P PAGEERROR', e.message));
  await P.goto(BASE + PAGE); await P.screenshot({ path: 'p-login.png' }); await login(P);
  await P.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000); await P.screenshot({ path: 'p-main.png' });
  s = await state(); console.log('final rows', s.rows.length, 'objs', s.objs.length);
  await br.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
