// Перелік файлів договору (build 507): розгортання, перегляд, завантаження окремо й архівом, сортування з розгорнутим рядком
// node tools/mock.js <сайт> 8787; node tools/t-ctrfiles.js [знімок.png]
const { chromium } = require('playwright'); const fs = require('fs'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', shot = process.argv[2];
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2'}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1'}]}), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'], env:{ ...process.env, LC_ALL:'C.UTF-8' } }); const c = await br.newContext({ viewport: { width: 1400, height: 700 }, deviceScaleFactor: 2, acceptDownloads: true }); const p = await c.newPage();
 let bad = 0; const eq = (a, b, msg) => { const g = JSON.stringify(a) === JSON.stringify(b); console.log((g ? 'OK  ' : 'FAIL') + ' ' + msg + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(b))); if(!g) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }); await sleep(1500);
 await p.evaluate(() => { const f = (id, c, name, mime, t) => ({id, kind:'Договір', payRefs:['ctr:'+c], name, date:'2026-12-30', at:1, mime, data:'data:'+mime+';base64,'+btoa(t), pages:1});
  const k = (id, party, no) => ({id, kind:'Договір охорони', no, date:'2026-03-27', fopId:'f1', party, subject:'Охорона', from:'', to:''});
  S.data.contracts = [k('c1','ТОВ "Бета"','1'), k('c2','ТОВ "Альфа"','2'), k('c3','ТОВ "Гама"','3')];
  S.data.files = [f('a1','c1','один.pdf','application/pdf','%PDF-one'), f('b1','c2','Договір.pdf','application/pdf','%PDF-b1'), f('b2','c2','Договір.pdf','application/pdf','%PDF-b2'), f('b3','c2','фото <додаток>.HEIC','image/jpeg','jpegdata')];
  S.tab = 'contracts'; render(); });
 const dl = async sel => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(sel)]); return { n: d.suggestedFilename(), b: fs.readFileSync(await d.path()) }; };
 const pop = async sel => { const [w] = await Promise.all([c.waitForEvent('page'), p.click(sel)]); await sleep(200); await w.close(); return true; };
 eq(await pop('[data-ctrv=c1]'), true, 'один файл відкривається одразу'); eq(await p.locator('.ctr-fr').count(), 0, 'перелік для одного файлу не розгортається');
 await p.click('[data-ctrv=c2]'); eq(await p.locator('.ctr-fi').count(), 3, 'перелік з трьох файлів'); eq(await p.locator('dialog[open]').count(), 0, 'картка договору не відкрилась');
 eq(await p.locator('.ctr-fn').allInnerTexts(), ['Договір.pdf', 'Договір.pdf', 'фото <додаток>.HEIC'], 'назви файлів');
 await p.evaluate(() => scrollTo(0, 0)); if(shot) await p.screenshot({ path: shot });
 eq(await pop('.ctr-fi:nth-child(3) .btn[data-ctrfv]'), true, 'перегляд файлу з переліку');
 let d = await dl('[data-ctrfd=b2]'); eq([d.n, d.b.toString()], ['Договір.pdf', '%PDF-b2'], 'завантаження одного файлу');
 d = await dl('[data-ctrfd=b3]'); eq(d.n.endsWith('.jpg'), true, 'фото HEIC, збережене як jpg, має розширення jpg');
 d = await dl('[data-ctrz=c2]'); console.log('     архів: ' + d.n); eq(/\.zip$/.test(d.n), true, 'архів ZIP');
 eq(await p.evaluate(async a => { const z = await readZip(new Uint8Array(a).buffer); return Object.entries(z).map(([n, b]) => [n, new TextDecoder().decode(b)]); }, [...d.b]), [['Договір.pdf', '%PDF-b1'], ['Договір (2).pdf', '%PDF-b2'], ['фото _додаток_.jpg', 'jpegdata']], 'вміст архіву, однакові назви не затирають одна одну');
 const ord = () => p.$$eval('table[data-sort=ctr] tbody tr', L => L.map(r => r.dataset.ctr || 'файли ' + r.dataset.ctrfr));
 await p.click('th:has-text("Контрагент")'); eq(await ord(), ['c2', 'файли c2', 'c1', 'c3'], 'сортування: перелік лишається під своїм договором');
 await p.click('th:has-text("Контрагент")'); eq(await ord(), ['c3', 'c1', 'c2', 'файли c2'], 'сортування у зворотному порядку');
 await p.evaluate(() => { S.data.files.forEach(f => { f._d = f.data; if(f.id === 'b1') delete f.data; }); render(); }); eq(await p.locator('[data-ctrfd=b1]').isDisabled(), true, 'файл ще не завантажено з хмари — кнопка неактивна');
 await p.click('[data-ctrv=c2]'); eq(await p.locator('.ctr-fr').count(), 0, 'повторне натискання згортає');
 await p.click('[data-ctrv=c2]'); await p.setViewportSize({ width: 390, height: 800 }); await p.evaluate(() => render()); await sleep(500); eq(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'телефон: сторінка не ширша за екран'); if(shot) await p.screenshot({ path: shot.replace('.png', '-tel.png') });
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'Усе гаразд'); process.exit(bad ? 1 : 0); })().catch(e => { console.log(e.message); process.exit(1); });
