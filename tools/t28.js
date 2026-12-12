// Безпека даних хмари (build 321–325, аудит 12.12.2026): застарілий кеш, давно відкрита вкладка, масове видалення, переповнена пам'ять браузера.
// Запуск: node tools/mock.js <папка сайту> 8787, потім t1.js <zip> (міграція), потім node tools/t28.js
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
let bad = 0; const ok = (nm, c, x) => { if(!c) bad++; console.log(c ? '✓' : '✗', nm, c ? '' : JSON.stringify(x === undefined ? '' : x).slice(0, 300)); };
(async () => { const br = await chromium.launch();
  const open = async (c, n) => { const p = await c.newPage(); p.on('pageerror', e => console.log(n, 'PAGEERROR', e.message)); p.on('dialog', d => d.accept());
    await p.goto(BASE); if(await p.waitForSelector('#zcEmail', { timeout: 8000 }).catch(() => null)){ await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); }
    await p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(1500); return p; };
  const idle = p => p.waitForFunction(() => /Збережено в хмарі/.test(document.getElementById('saveState').textContent), null, { timeout: 30000 }).catch(() => null);
  const cloudSups = async () => { const c = await br.newContext(); const p = await open(c, 'C'); const ids = await p.evaluate(() => (S.data.suppliers || []).map(x => x.id)); await c.close(); return ids; };
  const add = (p, ids, tag) => p.evaluate(([ids, tag]) => { ids.forEach(id => S.data.suppliers.push({ id, name: 'Тест ' + tag + ' ' + id })); save(); }, [ids, tag]);

  // 1) давно відкрита вкладка: B додає записи, A (не перезавантажена) змінює інший запис того самого розділу — записи B лишаються
  const cA = await br.newContext(), cB = await br.newContext();
  let A = await open(cA, 'A'); const B = await open(cB, 'B');
  await add(B, ['t28b1', 't28b2', 't28b3'], 'B'); await idle(B); await sleep(500);
  await A.evaluate(() => { S.data.suppliers[0].note = 'A ' + Date.now(); save(); }); await idle(A); await sleep(1500);
  let ids = await cloudSups(); ok('стара вкладка не стирає нових записів іншого пристрою', ['t28b1', 't28b2', 't28b3'].every(i => ids.includes(i)), ids.slice(-5));
  ok('стара вкладка отримала записи B', await A.evaluate(() => ['t28b1', 't28b2', 't28b3'].every(i => S.data.suppliers.some(x => x.id === i))));

  // 2) застарілий кеш: A закрито, B додає ще, A відкривається з кешу IndexedDB — нові записи не зникають
  await A.close(); await add(B, ['t28c1', 't28c2'], 'B'); await idle(B); await sleep(500);
  A = await open(cA, 'A'); await sleep(2500);
  ok('після перезапуску з кешу видно нові записи', await A.evaluate(() => ['t28c1', 't28c2'].every(i => S.data.suppliers.some(x => x.id === i))));
  ids = await cloudSups(); ok('у хмарі нові записи на місці', ['t28c1', 't28c2'].every(i => ids.includes(i)), ids.slice(-5));

  // 3) масове видалення: питає, «Ні» повертає записи, хмара не змінюється
  await A.evaluate(() => { S.data.suppliers = S.data.suppliers.filter(x => !/^t28[bc]/.test(x.id)); save(); }); await sleep(3000);
  ok('видалення 5 записів — вікно «Видалити N записів?»', await A.evaluate(() => !!document.getElementById('zcDel')));
  ids = await cloudSups(); ok('поки не підтверджено — у хмарі записи є', ids.filter(i => /^t28[bc]/.test(i)).length === 5, ids.slice(-6));
  await A.click('#zcDelNo'); await sleep(2500);
  ok('«Ні» повертає записи на пристрій', await A.evaluate(() => S.data.suppliers.filter(x => /^t28[bc]/.test(x.id)).length === 5));
  // «Так» — видаляє
  await A.evaluate(() => { S.data.suppliers = S.data.suppliers.filter(x => !/^t28[bc]/.test(x.id)); save(); }); await sleep(3000);
  if(await A.evaluate(() => !!document.getElementById('zcDelYes'))) await A.click('#zcDelYes'); await idle(A); await sleep(2000);
  ids = await cloudSups(); ok('«Так» видаляє в хмарі', !ids.some(i => /^t28[bc]/.test(i)), ids.slice(-6));
  const st = await (await fetch(BASE + '__state')).json(); ok('копія «перед видаленням» є', st.objs.some(x => /!D0!BF!D0!B5!D1!80!D0!B5!D0!B4|перед/.test(x)), st.objs.slice(-3));

  // 4) переповнена пам'ять браузера (localStorage кидає помилку): зміни доходять до хмари, після перезапуску нічого не зникає
  await A.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if(String(v).length > 2000) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); };
    S.data.suppliers.push({ id: 't28d1', name: 'Тест повна пам’ять' }); save(); }); await idle(A); await sleep(1500);
  ids = await cloudSups(); ok('при переповненій пам’яті зміна в хмарі', ids.includes('t28d1'));
  await add(B, ['t28e1', 't28e2'], 'B'); await idle(B); await A.close(); A = await open(cA, 'A'); await sleep(2500);
  ok('після перезапуску все на місці', await A.evaluate(() => ['t28d1', 't28e1', 't28e2'].every(i => S.data.suppliers.some(x => x.id === i))));
  // прибрати тестові записи (з підтвердженням)
  await A.evaluate(() => { S.data.suppliers = S.data.suppliers.filter(x => !/^t28/.test(x.id)); save(); }); await sleep(3000);
  if(await A.evaluate(() => !!document.getElementById('zcDelYes'))) await A.click('#zcDelYes'); await idle(A);
  console.log(bad ? `ПОМИЛОК: ${bad}` : 'Усе гаразд'); await br.close(); process.exit(bad ? 1 : 0); })();
