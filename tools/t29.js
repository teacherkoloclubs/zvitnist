// build 342: напис «Є нова версія» — version.json новіший за відкриту сторінку → напис і «Оновити» (дозбереження, ?v=, прибирання параметра).
// node tools/mock.js <копія сайту> 8789 &  ;  SITE=<копія сайту> BASE=http://localhost:8789/ node tools/t29.js [index.html|9119.html]
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const PAGE = process.argv[2] || 'index.html', BASE = process.env.BASE || 'http://localhost:8789/', SITE = process.env.SITE;
const APP = PAGE === 'index.html' ? 'zv' : 'z9119';
const sleep = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if(!c) bad++; };
(async () => {
  const vf = path.join(SITE, 'version.json'), orig = fs.readFileSync(vf, 'utf8');
  const br = await chromium.launch(); const p = await (await br.newContext({ viewport: { width: 1300, height: 850 } })).newPage();
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto(BASE + PAGE + '?v=abc');
  await p.waitForSelector('#zcEmail', { timeout: 15000 }); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready, null, { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  ok(!/v=/.test(await p.evaluate(() => location.search)), 'параметр ?v= прибрано з адреси');
  await p.evaluate(() => ZV_CLOUD.verCheck(true)); await sleep(800);
  ok(!(await p.$('#zcNewVer')), 'та сама версія — напису немає');
  const V = JSON.parse(orig); const old = V[APP]; V[APP] = { v: 'newer000000', t: old.t - 100, build: old.build + 1 }; fs.writeFileSync(vf, JSON.stringify(V));
  await p.evaluate(() => ZV_CLOUD.verCheck(true)); await sleep(800);
  ok(!(await p.$('#zcNewVer')), 'старіша version.json (кеш) — напису немає');
  V[APP] = { v: 'newer000000', t: old.t + 100, build: old.build + 1 }; fs.writeFileSync(vf, JSON.stringify(V));
  await p.evaluate(() => ZV_CLOUD.verCheck(true)); await sleep(800);
  const txt = await p.textContent('#zcNewVer').catch(() => ''); ok(/Є нова версія програми \(build \d+\)/.test(txt), 'напис: ' + txt.trim().slice(0, 90));
  await p.screenshot({ path: '/tmp/t29-' + APP + '.png' });
  await p.click('#zcNewVerX'); ok(!(await p.$('#zcNewVer')), '× ховає напис');
  await p.evaluate(() => ZV_CLOUD.verCheck(true)); await sleep(800); ok(!(await p.$('#zcNewVer')), 'після × та сама нова версія не показується знову');
  V[APP] = { v: 'newer111111', t: old.t + 200, build: old.build + 2 }; fs.writeFileSync(vf, JSON.stringify(V));
  await p.evaluate(() => ZV_CLOUD.verCheck(true)); await sleep(800); ok(!!(await p.$('#zcNewVer')), 'ще новіша версія — напис знову');
  // незбережена зміна: «Оновити» спершу зберігає в хмару
  await p.evaluate(() => { S.data.zzT29 = Date.now(); S.data._ts = Date.now(); });
  const nav = p.waitForNavigation({ timeout: 20000 }).catch(() => null);
  await p.click('#zcNewVerGo'); await nav;
  console.log('     перехід на нову версію: ' + p.url());
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready, null, { timeout: 30000 }).catch(() => {}); await sleep(1500);
  ok(!/v=/.test(await p.evaluate(() => location.search)), 'після оновлення адреса без ?v=');
  ok(await p.evaluate(() => (Number(S.data._savedTs) || 0) >= (Number(S.data._ts) || 0)), 'після оновлення немає незбережених змін');
  fs.writeFileSync(vf, orig); await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'УСЕ OK'); process.exit(bad ? 1 : 0);
})();
