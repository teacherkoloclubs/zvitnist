// 9119 build 148: «Прайси» — сторінка «Правила»: відбір і націнка, загальні та для постачальника (node tools/mock.js <сайт> 8787; node tools/t-rules.js [тека для знімків]). Дані вигадані. Потрібен чистий mock.
const { chromium } = require('playwright'), assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), XLSX = require('../lib/xlsx-0.20.3/xlsx.full.min.js');
const BASE = process.env.BASE || 'http://localhost:8787/', OUT = process.argv[2] || '', T = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-')), sleep = ms => new Promise(r => setTimeout(r, ms));
const file = (n, rows) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Артикул', 'Назва', 'Ваша ціна, грн', 'Залишок', 'Бренд', 'Група'], ...rows]), 'П'); const f = path.join(T, n); fs.writeFileSync(f, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })); return f; };
const F = pre => file(pre + '.xlsx', [[pre + '1', 'Пензель малий', 10, 5, 'Альфа', 'Пензлі'], [pre + '2', 'Пензель великий', 200, 1, 'Бета', 'Пензлі'], [pre + '3', 'Валик', 1000, 50, 'Альфа', 'Валики'], [pre + '4', 'Гарантія додаткова', 300, 9, 'Гама', 'Послуги'], [pre + '5', 'Щітка на Prom', 5, 2, 'Гама', 'Щітки']]);
(async () => {
  await fetch(BASE + '__seed', { method: 'POST', body: JSON.stringify([{ owner: '11111111-1111-1111-1111-111111111111', app: 'z9119', key: 'Товари/товари.json', body: '{"products":[]}', hash: 'h1' }]) });
  const br = await chromium.launch(), p = await (await br.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 })).newPage(), errs = [], dlg = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => { dlg.push(d.message()); d.accept(); });
  const ev = (f, a) => p.evaluate(f, a), tab = t => ev(t => { S.tab = t; render(); }, t), shot = n => OUT ? p.screenshot({ path: `${OUT}/${n}.png`, fullPage: true }) : null;
  const ex = re => p.waitForFunction(re => new RegExp(re).test(document.getElementById('prEx').textContent), re, { timeout: 8000 }), set = async (i, v) => { await p.fill(i, v); await p.dispatchEvent(i, 'change'); };
  const live = n => ev(n => prRows(prD().prSup.find(s => s.name === n).id).filter(prLive).map(r => r.code).sort().join(), n), price = (n, c) => ev(([n, c]) => { const s = prD().prSup.find(s => s.name === n); return prCalc(s, prRows(s.id).find(r => r.code === c)).price; }, [n, c]), saved = async () => { await p.click('#prOk'); await p.waitForFunction(() => !S.prRd || !S.prRd.dirty); await sleep(300); };
  await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 20000 }); await sleep(800); p.setDefaultTimeout(10000);
  const up = async (n, pre) => { await tab('prsup'); const [c] = await Promise.all([p.waitForEvent('filechooser'), p.click('#prNew')]); await c.setFiles(F(pre)); await p.waitForSelector('#puN'); await p.fill('#puN', n); await p.click('#puOk'); await p.waitForFunction(n => prD().prSup.some(s => s.name === n && prD().prRows[s.id]), n); };
  await up('Перший', 'P'); await up('Другий', 'D'); assert.equal(await live('Перший'), 'P1,P2,P3,P4,P5');
  await ev(() => { prD().prPl.prom = { at: todayS(), rows: 'P5\tЩітка\t1\t\t\t\t9' }; save(); });
  // загальний відбір: діє на обох; товар з Prom лишається; до збереження нічого не змінюється
  await tab('prrules'); await set('#prsB', '500'); await set('#prsA', '8'); await set('#prsW', 'гарантія'); await ex('Перший53'); assert.equal(await live('Перший'), 'P1,P2,P3,P4,P5'); await shot('rules-gen'); await saved();
  assert.equal(await live('Перший'), 'P1,P2,P5'); assert.equal(await live('Другий'), 'D1,D2');
  // власні: 0 знімає загальну верхню межу, решта успадковується; послабити можна без нового файлу
  await p.click('[data-rs]:has-text("Другий")'); assert.equal(await p.getAttribute('#prsB', 'placeholder'), 'загальне: 500'); await set('#prsB', '0'); await ex('буде 3'); await p.evaluate(() => scrollTo(0, 0)); await shot('rules-sup'); await saved();
  assert.equal(await live('Другий'), 'D1,D2,D3'); assert.equal(await live('Перший'), 'P1,P2,P5');
  // інші умови: лише групи, залишок, бренд; причини видно
  await set('#prsO', 'пензлі, валики'); await set('#prsT', '3'); await ex('не з вибраних груп: 2'); await ex('малий залишок: 1'); await saved(); assert.equal(await live('Другий'), 'D1,D3'); await set('#prsO', ''); await set('#prsT', ''); await saved(); assert.equal(await live('Другий'), 'D1,D2,D3');
  // загальна націнка: лише для тих, хто її вибрав
  const was = await price('Перший', 'P2'); await p.click('[data-rs=""]'); await p.selectOption('#prOn', '1'); await p.selectOption('#prSr', 'buy'); for(;;){ const n = await p.locator('#prTt [data-x]').count(); if(!n) break; await p.locator('#prTt [data-x]').first().click(); } await set('#prTt [data-m="0"]', '100'); await set('#prD1', '10'); await set('#prZb', '50'); await p.dispatchEvent('#prZb', 'input'); assert.match(await p.textContent('#prZo'), /ціна 100 грн → зі знижкою 90 грн → комісія 18% −16,20 грн → вам лишається 23,80 грн/); await set('#prD1', '20'); assert.match(await p.textContent('#prBe'), /знижки 20% .*від 52,5%/); await set('#prD1', '0'); await saved(); assert.equal(await price('Другий', 'D2'), was); assert.equal(await price('Перший', 'P2'), was);
  await p.click('[data-rs]:has-text("Другий")'); await p.selectOption('#prRg', '1'); assert.equal(await p.locator('#prOwn').isVisible(), false); await ex('Ціна зміниться в 3'); await saved(); assert.equal(await price('Другий', 'D2'), 400); assert.equal(await price('Перший', 'P2'), was);
  await p.click('[data-rs=""]'); await p.selectOption('#prOn', ''); await p.click('#prOk'); await sleep(200); assert.match(dlg.pop(), /користуються: Другий/); await p.click('#prX');
  // заокруглення й окрема ціна для бренду, у загальній націнці
  await p.selectOption('#prRn', '9'); await p.click('#prMo summary'); await p.click('#prXa'); await set('[data-xw="0"]', 'бета'); await set('[data-xp="0"]', '+10'); await saved(); assert.equal(await price('Другий', 'D2'), 449); assert.equal(await price('Другий', 'D1'), 29); await shot('rules-ex');
  // ручна ціна важливіша; відсутній збіг коду не змінює ціни
  await ev(() => { prD().prFix[prKey('D2')] = 333; }); assert.equal(await price('Другий', 'D2'), 333); await ev(() => { delete prD().prFix[prKey('D2')]; });
  // стара надбавка до множників входить у сходинки, ціна не змінюється
  assert.deepEqual(await ev(() => { const s = { id: 'x', name: 'x', rule: { src: 'buy', tiers: [[100, 1.5], [101, 1.3]], add: 0.05, d1: 10 } }, r = { code: 'q', name: 'q', buy: 90 }; prD().prSup.push(s); const a = prCalc(s, r).price, o = S.prRd; S.prRd = null; const d = prRuDraft('x'), b = prCalc({ id: 'x', rule: d.rule }, r).price; S.prRd = o; prD().prSup.pop(); return [a, b, d.rule.tiers[0][1], d.rule.add]; }), [126, 126, 1.55, 0]);
  // незбережене: питає перед переходом; фонове оновлення сторінки чернетку не губить
  await set('#prsA', '77'); await ev(() => render()); assert.equal(await p.inputValue('#prsA'), '77'); await p.click('[data-rs]:has-text("Перший")'); assert.match(dlg.pop(), /не збережено/); assert.equal(await ev(() => prD().prSet.sel.a), 8);
  // маржа за власною ціною, коли ціна рахується від закупівлі
  await set('#prsM', '99'); await ex('мала маржа: 2'); await p.click('#prX'); assert.equal(await live('Перший'), 'P1,P2,P5');
  // новий постачальник одразу бере загальні правила
  await up('Третій', 'T'); assert.equal(await live('Третій'), 'T1,T2'); assert.equal(await price('Третій', 'T2'), 449);
  // без збереженого повного переліку — попередження, товари не зникають
  await ev(async () => { const s = prD().prSup.find(s => s.name === 'Третій'); await idbSet('pr-raw-' + s.id, null); PRC.base = null; prRuGo(s.id); }); await ex('Повного прайсу на цьому комп’ютері немає'); await p.click('#prDl'); await p.click('#prDl'); assert.equal(await ev(() => prD().prSup.length), 2);
  assert.deepEqual([errs, dlg], [[], []], JSON.stringify([errs, dlg])); await br.close(); console.log('t-rules: усе гаразд');
})().catch(e => { console.error(e); process.exit(1); });
