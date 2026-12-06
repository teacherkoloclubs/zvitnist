// обійти всі вкладки й шукати застарілі згадки про папку
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms));
const RE = /Зберегти дані|папк[аиуоі]|backup|Chrome або Edge|Підключити|великий файл|файл з даними/i;
(async()=>{ const br = await chromium.launch();
 for(const page of ['index.html', '9119.html']){
  const c = await br.newContext({ viewport: { width: 1300, height: 900 } }); const p = await c.newPage(); p.on('pageerror', e => console.log(page, 'PAGEERROR', e.message)); p.on('dialog', d => d.dismiss());
  await p.goto('http://localhost:8787/' + page); await p.waitForSelector('#zcEmail'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
  const tabs = await p.evaluate(() => [...document.querySelectorAll('[data-tab]')].map(b => b.dataset.tab));
  for(const t of tabs){ await p.evaluate(t => { S.tab = t; render(); }, t); await sleep(t === 'data' ? 1500 : 250);
    const txt = await p.evaluate(() => document.body.innerText);
    const hits = txt.split('\n').filter(l => RE.test(l));
    if(hits.length) console.log(page, t, '→', hits.map(h => h.slice(0, 160)));
  }
  await c.close(); }
 await br.close(); })();
