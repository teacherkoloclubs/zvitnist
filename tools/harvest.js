// зібрати тексти всіх кнопок без підказки на всіх вкладках
const { chromium } = require('playwright'); const fs = require('fs'); const sleep = ms => new Promise(r => setTimeout(r, ms));
(async()=>{ const br = await chromium.launch(); const out = {};
 for(const page of ['index.html', '9119.html']){
  const c = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await c.newPage(); p.on('dialog', d => d.dismiss());
  await p.goto('http://localhost:8787/' + page); await p.waitForSelector('#zcEmail'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
  await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500);
  const tabs = await p.evaluate(() => [...document.querySelectorAll('[data-tab]')].map(b => b.dataset.tab));
  const res = {};
  for(const t of tabs){ await p.evaluate(t => { S.tab = t; render(); }, t); await sleep(t === 'data' ? 1500 : 300);
    const b = await p.evaluate(() => [...document.querySelectorAll('main button, main label.btn, main a.btn, header button, #fileBanner button')].filter(x => !x.title && x.offsetParent).map(x => (x.innerText || x.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
    res[t] = [...new Set(b)]; }
  out[page] = res; await c.close(); }
 fs.writeFileSync('rt-btns.json', JSON.stringify(out, null, 1)); await br.close(); })();
