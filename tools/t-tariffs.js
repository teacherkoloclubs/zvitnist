// 9119 build 138: комісії Prom і Rozetka, кроки «Прайсів» (node tools/mock.js <сайт> 8787; node tools/t-tariffs.js [тека для знімків]). Дані вигадані. Потрібен чистий mock.
const { chromium } = require('playwright'), assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:8787/', A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '', sleep = ms => new Promise(r => setTimeout(r, ms));
const put = (app, key, o, h) => ({ owner: A, app, key, body: JSON.stringify(o), hash: h || 'h' + Math.random() }), seed = L => fetch(BASE + '__seed', { method: 'POST', body: JSON.stringify(L) });
const PR = ["70805\tкомп'ютерні миші\t6.94%\t13.88%\t17.35%\t20.82%", '702\tноутбуки\t2.50%\t5.00%\t6.25%\t7.50%', '71003\tтонер та чорнила для друку\t7.69%\t15.38%\t19.23%\t23.07%', '777\tсадові гойдалки\t5.00%\t10.00%\t12.50%\t15.00%', '25\tтехніка, загальне\t12.50%\t25.00%\t31.25%\t37.50%'].join('\n');
(async () => {
  await seed([put('z9119', 'Товари/товари.json', { products: [] })]);
  const br = await chromium.launch(), ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 }), p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { errs.push('dialog ' + d.message()); d.accept(); });
  const ev = (f, a) => p.evaluate(f, a), tab = t => ev(t => { S.tab = t; render(); }, t), shot = n => OUT ? p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true }) : null;
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(800);
  await tab('prsup'); assert.match(await p.textContent('#prGd .now'), /Прайс постачальника/); await shot('g-empty');
  await ev(() => { const D = prD(); D.prSup.push({ id: 's1', name: 'Тест', hist: [], com: '', rule: { src: 'rrp', up: 0, d1: 0, d2: '' }, sel: { m: 10, g: '', skip: '' }, at: todayS() }); D.prGrp.s1 = ['Мишки', 'Ноутбуки', 'Садові гойдалки', 'Щось незнайоме'];
    const r = (code, name, buy, rrp, g) => ({ code, name, buy, rrp, stock: 1, g }); prPut('s1', [r('M1', 'Мишка', 84, 100, 0), r('N1', 'Ноутбук', 18000, 20000, 1), r('G1', 'Гойдалка', 50, 100, 2), r('X1', 'Тонер чорний для друку', 50, 100, 3)]); save(); });
  const com = c => ev(c => { const r = prRows('s1').find(x => x.code === c), s = prD().prSup[0], k = prCalc(s, r); return [k.com, k.comH]; }, c); assert.deepEqual(await com('M1'), [18, 'загальна']);
  // підготовка сервера й отримання ставок
  await tab('prcats'); await p.waitForSelector('#trSql'); assert.match(await p.textContent('#trSet .now'), /Підготувати сервер/); await shot('tr-sql'); await seed([put('z9119-tariff', 'Комісії/prom', { at: '2026-12-25', rows: PR }, 'p1'), put('z9119-tariff', 'Комісії/rozetka', { at: '2026-12-25', rows: 'N1\tO1\t80\tНоутбуки\t9' }, 'r1')]);
  await p.click('#trRe'); await p.waitForFunction(() => prTarOn(), null, { timeout: 40000 }); await p.waitForSelector('[data-tg]', { timeout: 20000 });
  assert.deepEqual(await com('M1'), [13.88, "Prom: комп'ютерні миші"]); assert.deepEqual(await com('N1'), [3.5, 'Prom: ноутбуки']); /* 10 000 × 5% + 10 000 × 2% */ assert.equal((await com('G1'))[0], 10); assert.equal((await com('X1'))[0], 18);
  assert.equal(await ev(() => prComX(prD().prSup[0], null, 'rz', 'Ноутбуки', 'n1').c), 9);
  // режим і вибір категорії людиною
  await p.waitForSelector('#trM'); await p.selectOption('#trM', 'e'); await sleep(500); assert.equal((await com('M1'))[0], 6.94); await p.waitForSelector('#trM'); await p.selectOption('#trM', 'u'); await sleep(500);
  assert.match(await p.textContent('[data-tf1="no"]'), /Не підібрано 1/); await shot('tr-groups0'); await p.click('[data-tf1="no"]'); assert.equal(await p.locator('#tgT tr').count(), 1); assert.equal(await p.locator('[data-pk="71003"]').count(), 1); await p.click('[data-pk="-"]'); assert.match(await p.textContent('#tgT'), /Для всіх груп/); await p.click('[data-tf1="hand"]'); await p.click('[data-au]'); await p.click('[data-tf1="all"]'); await p.click('#tgN'); assert.equal(await ev(() => document.activeElement.dataset.tg), 's1|Щось незнайоме');
  await p.fill('[data-tg="s1|Щось незнайоме"]', 'тонер та чорнила для друку [71003]'); await p.dispatchEvent('[data-tg="s1|Щось незнайоме"]', 'change'); await sleep(500); assert.equal((await com('X1'))[0], 15.38); await p.waitForSelector('#trOk'); await shot('tr-groups'); await p.click('#trOk'); await sleep(300); await p.fill('#trQ', 'миш'); assert.equal(await p.locator('#tgT tr').count(), 1); await p.click('[data-go]'); assert.deepEqual(await ev(() => [S.tab, S.prcG]), ['prnew', 'Мишки']); await ev(() => { S.prcG = ''; S.prcS = ''; S.trQ = ''; }); await tab('prcats'); await sleep(300); assert.equal(await p.locator('#trSet .now').count(), 0);
  // відбір бере ставку групи: миша 100 − 13,88 − 84 = 2,12 не проходить 10%, ноутбук 20 000 × 0,965 − 18 000 — теж, гойдалка проходить
  assert.deepEqual(await ev(() => prSelect(prD().prSup[0], prRows('s1'), prD().prGrp.s1).rows.map(r => r.code)), ['G1', 'X1']);
  // найменший заробіток вище 10 000: зменшена ставка врахована точно
  assert.deepEqual(await ev(() => { const s = prD().prSup[0]; s.rule.floor = 3000; const c = prCalc(s, prRows('s1')[1]); delete s.rule.floor; return [c.price, c.prof >= 3000 && c.prof < 3002]; }), [21735, true]);
  // ручна комісія категорії головніша; ставка за підрозділом товару на Prom
  assert.deepEqual(await ev(() => { const D = prD(), s = D.prSup[0]; D.prPl.prom = { at: todayS(), rows: '', cats: { k1: { n: 'Г', s: '702', k: 1 } } }; const a = prComX(s, 'k1', 'prom', 'Мишки').c; D.prCat.k1 = { cp: 7 }; const b = prComX(s, 'k1', 'prom', 'Мишки').c; delete D.prCat.k1; return [a, b]; }), [5, 7]);
  await tab('pritems'); await p.click('tr[data-id="m1"]'); assert.match(await p.textContent('#piR'), /13,88% \(Prom: комп/); await p.click('#piX'); assert.match(await p.textContent('#prGd .now'), /Вибір нових товарів/); await shot('g-items'); await p.click('#prGd [data-gd="prnew"]'); assert.equal(await ev(() => S.tab), 'prnew'); await p.click('#prGdT'); assert.equal(await p.locator('#prGd .pr-st').count(), 0);
  await tab('prexp'); await p.waitForSelector('#prGd');
  // після перезавантаження ставки беруться з комп’ютера
  await ev(() => ZV_CLOUD.push && ZV_CLOUD.push()); await sleep(1500); await p.reload(); await p.waitForFunction(() => ZV_CLOUD.ready && prD().prSup.length); await tab('pritems'); await p.waitForFunction(() => prTarOn(), null, { timeout: 15000 }); assert.equal((await com('M1'))[0], 13.88);
  assert.deepEqual(errs, []); await br.close(); console.log('t-tariffs: усе гаразд');
})().catch(e => { console.error(e); process.exit(1); });
