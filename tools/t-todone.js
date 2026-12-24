// 9119 build 128: галочка «Виконано» у «Справах» — зникає всюди, повертається після нового повідомлення, оплати (node tools/mock.js <сайт> 8787; node tools/t-todone.js [тека для знімків])
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp'; let bad = 0;
const eq = (n, a, e) => { const ok = JSON.stringify(a) === JSON.stringify(e); if(!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : JSON.stringify(a) + ' ≠ ' + JSON.stringify(e)); };
(async () => {
 const d = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), O = (id, no, x) => Object.assign({ id, no, date: d(3), customerId: 'c1', platform: 'Prom', items: [{ name: 'Кабель', art: 'A1', unit: 'шт', qty: 1, price: 100 + no }], invDate: '', payDate: '', shipDate: '', cancel: false }, x);
 const n9 = [O('o1', 1, { payDate: d(2) }), O('o2', 2), O('o3', 3, { ttn: '20450000000003', cb: { st: 'err', err: 'немає зміни', rid: 'r1' } }), O('o4', 4, { ttn: '20450000000004' })];
 const seed = rows => fetch(BASE + '__seed', { method: 'POST', body: JSON.stringify(rows.map(r => Object.assign({ owner: A }, r))) });
 const msgs = { '101': { r: 'x_buyer', b: 'Коли відправите?', d: d(0) + 'T09:00', u: d(0) + 'T07:00:00', s: 'n', nm: 'Іван Петренко' } };
 const chat = ts => ({ app: 'z9119-chat', key: 'Prom/чати', body: JSON.stringify({ type: 'z9119-chat', src: 'prom', ts, at: d(0) + 'T09:01:00', err: null, rooms: { x_buyer: { rid: 'a-1', n: 'Іван Петренко', uid: '5' } }, msgs }), hash: 'p' + ts });
 await seed([{ app: 'z9119', key: 'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({ n9orders: n9, n9cret: [], n9supplies: [], n9returns: [], n9wo: [] }), hash: 's2' },
   { app: 'z9119', key: 'Покупці/покупці.json', body: JSON.stringify({ customers: [{ id: 'c1', name: 'Петренко Іван', phone: '+38 050 111 2233', city: 'Київ', fop: 'kai' }] }), hash: 's4' }, chat(1)]);
 const br = await chromium.launch({ args: ['--no-proxy-server'] });
 const open = async (o) => { const p = await (await br.newContext(o || { viewport: { width: 1300, height: 900 }, deviceScaleFactor: 2 })).newPage(); p.on('pageerror', e => { bad++; console.log('PAGEERROR', e.message); });
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500); return p; };
 const list = p => p.evaluate(() => { if(!T9.open) t9Toggle(true); else t9Draw(); return [...document.querySelectorAll('#t9Box ul:not(.td-off) .td-t')].map(x => x.innerText.trim()); });
 const nums = p => p.evaluate(() => ({ red: document.querySelector('#t9Btn .td-n').textContent, chat: chatUnread(), out: todo9Out().items.map(x => x.k + x.n) }));
 const tick = async (p, t) => { await p.locator('#t9Box .td-i', { hasText: t }).first().locator('.td-ck').click(); await sleep(400); };
 const p = await open(), q = await open(); const L0 = await list(p); console.log(L0);
 eq('до: чат у справах', L0.some(x => x.startsWith('Іван')), true); console.log(await nums(p)); await p.screenshot({ path: OUT + '/done-1.png' });
 await tick(p, 'Іван Петренко'); eq('чат зник', (await list(p)).some(x => x.startsWith('Іван')), false); let n = await nums(p); eq('лічильник чатів 0', n.chat, 0); eq('власнику чат не рахується', n.out.some(x => x.startsWith('chat')), false);
 await tick(p, '№ 1 '); await tick(p, '№ 2 '); await tick(p, '№ 3 '); n = await nums(p); eq('власнику нічого про ТТН і чек', n.out.filter(x => /nottn|cberr/.test(x)), []);
 eq('список порожній', await list(p), []);
 await p.click('[data-g="_did"]'); await sleep(300); console.log((await p.textContent('.td-off')).replace(/\s+/g, ' ')); await p.screenshot({ path: OUT + '/done-2.png' });
 await sleep(4000); await q.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(23000); eq('на другому пристрої теж порожньо', await list(q), []);
 await p.locator('.td-off .td-i', { hasText: '№ 3' }).locator('.td-back').click(); await sleep(400); eq('повернули № 3', await list(p), ['№ 3 · Prom']);
 await p.evaluate(() => { S.data.n9orders.find(o => o.id === 'o3').cb.st = 'done'; S.data.n9orders.find(o => o.id === 'o2').payDate = todayS(); save(); }); eq('№ 2 оплатили — знову у справах', await list(p), ['№ 2 · Prom']);
 msgs['102'] = { r: 'x_buyer', b: 'То коли?', d: d(0) + 'T10:00', u: d(0) + 'T08:00:00', s: 'n', nm: 'Іван Петренко' }; await seed([chat(2)]); await sleep(25000); eq('нове повідомлення — чат знову', (await list(p)).some(x => x.startsWith('Іван')), true);
 eq('посилка: ключ за етапом', await p.evaluate(() => { const o = { id: 'z', ttn: '2045' }; return [{ bad: 0, left: 5 }, { bad: 0, left: 1 }, { bad: 1, left: null }].map(u => t9K.npu(o, u)); }), ['npu:z:2045:w', 'npu:z:2045:s', 'npu:z:2045:b']);
 const h = await p.reload().then(() => p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 })).then(() => sleep(2500)).then(() => list(p)); eq('після перезавантаження позначки є', h.includes('№ 1 · Prom'), false);
 const m = await open({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 }); await list(m); await m.screenshot({ path: OUT + '/done-3.png' });
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'УСЕ ДОБРЕ'); process.exit(bad ? 1 : 0); })().catch(e => { console.error('FAIL', e); process.exit(1); });
