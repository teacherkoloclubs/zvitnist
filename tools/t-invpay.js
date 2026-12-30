// «Оплатити» в «Накладних» (build 494): node tools/t-invpay.js zvitnist.html [папка для знімків]
const { chromium } = require('playwright'); const path = require('path'); const [app, shots] = process.argv.slice(2);
(async()=>{
 const b = await chromium.launch({ args: ['--no-proxy-server'] }); const p = await b.newPage({ timezoneId: 'Europe/Kyiv', viewport: { width: 1700, height: 900 }, deviceScaleFactor: 2 });
 let bad = 0; const eq = (a, e, m) => { const g = JSON.stringify(a) === JSON.stringify(e); console.log((g ? 'OK  ' : 'FAIL') + ' ' + m + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(e))); if(!g) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.clock.install({ time: new Date('2026-12-30T14:03:05+02:00') }); await p.goto('file://' + path.resolve(app)); await p.waitForTimeout(500);
 await p.evaluate(() => { window.save = () => {}; window.payrollData = () => ({ rows: [] });
  const ib = (m, a) => { for(let i = 0; i < 100; i++){ const v = 'UA' + String(i).padStart(2,'0') + m + a.padStart(19,'0'); if(!ibanError(v)) return v; } }; window.IB = { me: ib('300335','26001234567'), s: ib('305299','26007233566') };
  const inv = (id, s, sum, no, o) => Object.assign({ id, fopId: 'a', kind: 'накладна', date: '2026-12-28', entryDate: '2026-12-28', no, supplierId: s, sumIn: sum > 0 ? sum : 0, sumOut: sum < 0 ? -sum : 0, payable: true, paid: false }, o);
  const sup = (id, name) => ({ id, name, code: '31316718', iban: IB.s, fops: ['a'] });
  S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'КАІ', name: 'ФОП Тест', tax: '2', code: '1234567899' }], suppliers: [sup('s1','ТОВ "Один"'), sup('s2','ТОВ "Кілька"'), sup('s3','ТОВ "Покрито"')],
   invoices: [inv('i1','s1',3650.28,'101'), inv('g1','s2',1446.96,'1619'), inv('g2','s2',500,'1620'), inv('g3','s2',-114.24,'709'), inv('h1','s3',100,'5'), inv('h2','s3',-300,'6'), inv('d1','s1',50,'100',{paid:true, paidDate:'2026-12-28', payBank:'П'})],
   bankDb: { a: [{ id: 'x', bank: 'Р', iban: IB.me, d: '2026-12-01', s: 1, t: '' }] } }); S.month = '2026-12'; S.tab = 'invoices'; render(); });
 const btn = id => p.locator(`[data-ipay="${id}"]`), txt = id => btn(id).textContent(), go = async s => { const [d] = await Promise.all([p.waitForEvent('download'), p.click('#rfGo')]); await p.click('#dCancel'); return d; };
 eq(await p.locator('[data-ipay]').evaluateAll(l => l.map(x => x.dataset.ipay).sort()), ['g1','g2','i1'], 'кнопка лише в неоплачених з сумою до сплати');
 // без Привату й без групи — одразу вікно Райффайзену
 await btn('i1').click(); eq([await p.locator('#rfGo').isVisible(), await p.locator('.ip-menu').count()], [true, 0], 'один банк — одразу вікно, картка накладної не відкривається'); await p.click('#dCancel');
 // Приват підключено
 await p.evaluate(() => { window.PAID = []; window.ZV_CLOUD = { ready: true, isOwner: () => true, bank: { pay: async (f, id, q) => { PAID.push([id, q.sum, q.purpose]); return { st: 'ok', no: '77' }; }, data: () => ({ st: { a: { bal: { UA643052990000026001234567890: { b: 1 } } } } }) } }; render(); });
 await btn('g1').click(); eq(await p.locator('.ip-menu .bk-h b').evaluateAll(l => l.map(x => x.textContent.replace(/\s/g, ''))), ['1832,72грн','1446,96грн'], 'меню: разом мінус повернення або лише ця'); eq(await p.locator('.ip-menu [data-ip]').count(), 4, 'два банки на кожен варіант');
 if(shots) await p.screenshot({ path: path.join(shots, 'inv-pay-menu.png') });
 await p.keyboard.press('Escape'); eq(await p.locator('.ip-menu').count(), 0, 'Esc закриває меню');
 // лише одна накладна з групи
 await btn('g1').click(); await p.click('.ip-menu [data-ip="1"][data-b="П"]'); eq(/1619/.test(await p.inputValue('#bpPur')) && !/1620/.test(await p.inputValue('#bpPur')), true, 'призначення — лише ця накладна'); await p.click('#bpGo'); await p.waitForTimeout(200);
 eq(await p.evaluate(() => PAID.map(x => x[1])), [1446.96], 'у Приват24 пішла сума накладної'); await p.click('#dCancel');
 eq([await txt('g1'), await txt('g2')], ['✓ Приват24', 'Оплатити'], 'позначено лише її');
 await p.evaluate(() => { S.tab = 'payplan'; render(); }); eq(await p.locator('table.pp-t tr', { hasText: 'Кілька' }).evaluateAll(l => l.map(r => [r.classList.contains('pp-sent'), r.querySelector('.pp-sum').textContent.replace(/[^\d,]/g, '')])), [[true, '144696'], [false, '38576']].map(x => [x[0], x[1].slice(0,-2) + ',' + x[1].slice(-2)]), 'у «Плані оплат» — окремий рядок, решта 385,76 окремо');
 if(shots) await p.screenshot({ path: path.join(shots, 'inv-pay-plan.png'), fullPage: true });
 // зняти з резерву → знову разом; потім уся група файлом
 await p.evaluate(() => { S.tab = 'invoices'; render(); }); await btn('g1').click(); await p.click('#bpUnres'); eq(await txt('g1'), 'Оплатити', '«Зняти з резерву»');
 await btn('g2').click(); await p.click('.ip-menu [data-ip="0"][data-b="Р"]'); eq(await p.locator('[data-rfo]').count(), 1, 'інші платежі дня — без цієї ж групи'); await go();
 eq([await txt('g1'), await txt('g2'), await txt('i1')], ['✓ Райф', '✓ Райф', 'Оплатити'], 'вся група позначена');
 if(shots) await p.screenshot({ path: path.join(shots, 'inv-pay.png') });
 eq(await p.evaluate(() => { const c = [...document.querySelectorAll('.ip-td')]; return c.every(t => !t.lastElementChild || t.lastElementChild.getBoundingClientRect().right <= t.getBoundingClientRect().right + 1); }), true, 'кнопка не виходить за колонку');
 await p.evaluate(() => { S.sort.inv = { c: 10, d: 'asc' }; render(); }); eq(await p.evaluate(() => [...document.querySelectorAll('tr[data-inv]')].pop().dataset.inv), 'd1', 'сортування «План»: без дати — в кінці');
 await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(300); eq(await p.evaluate(() => [...document.querySelectorAll('.inv-pay')].every(t => t.getBoundingClientRect().right <= t.parentNode.getBoundingClientRect().right + 1)), true, 'вузьке вікно: кнопка в межах колонки'); await p.waitForTimeout(300); if(shots) await p.screenshot({ path: path.join(shots, 'inv-pay-1280.png') });
 await p.evaluate(() => { ZV_CLOUD.isOwner = () => false; render(); }); eq(await p.locator('[data-ipay]').count(), 0, 'не власник — без кнопки');
 // build 495: нова накладна після створення платежу не скидає позначку
 const st = () => p.evaluate(() => { const R = invPayRows(), o = {}; Object.keys(R.by).sort().forEach(k => o[k] = [bankPayBk(R.by[k]), R.by[k].sum]); return o; });
 await p.evaluate(() => { ZV_CLOUD.isOwner = () => true; Object.values(bankPays()).forEach(w => delete w.refs); render(); S.data.invoices.push(Object.assign({}, S.data.invoices.find(i => i.id === 'g2'), { id: 'g4', no: '1700', sumIn: 200 })); render(); });
 eq(await st(), { g1: ['Р', 1832.72], g2: ['Р', 1832.72], g3: ['Р', 1832.72], g4: ['', 200], i1: ['', 3650.28] }, 'додано накладну: платіж лишився відправленим, нова — окремо (і для старого запису)');
 eq([await txt('g1'), await txt('g4')], ['✓ Райф', 'Оплатити'], 'кнопки в «Накладних»');
 eq(await p.evaluate(() => tdPays([], todayS(), [], true).flatMap(r => r.pays || []).filter(x => /Кілька/.test(x.name)).map(x => x.sum)), [200], '«Помічник» нагадує лише про нову');
 await p.evaluate(() => { S.tab = 'payplan'; render(); }); eq(await p.evaluate(() => S._ppRes['a|Р'].sum), 1832.72, 'резерв не змінився'); if(shots) await p.screenshot({ path: path.join(shots, 'inv-pay-add.png'), fullPage: true });
 await p.evaluate(() => { const i = S.data.invoices.find(x => x.id === 'g1'); i.paid = true; i.paidDate = '2026-12-30'; render(); });
 { const s = await st(); eq([s.g1, s.g2, s.g4], [undefined, ['Р', 385.76], ['', 200]], 'частину відмічено «Оплачено» — решта відправлена'); }
 await p.evaluate(() => { S.data.invoices.find(x => x.id === 'g1').paid = false; S.data.invoices.find(x => x.id === 'g2').sumIn = 501; render(); }); eq((await st()).g1[0], '', 'сума накладної змінилась — позначки немає');
 await p.evaluate(() => { S.data.invoices.find(x => x.id === 'g2').sumIn = 500; render(); ppMoveApply(invPayRows().by.g1, '2027-01-11', 500); render(); }); eq((await st()).g1[0], '', 'платіж розділено — позначки немає');
 await b.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'усе гаразд'); process.exit(bad ? 1 : 0);
})();
