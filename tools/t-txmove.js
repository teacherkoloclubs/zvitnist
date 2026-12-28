// Перенесення податків із зарплати в «Плані оплат» (build 487): вибрана дата не повертається на день виплати
// node tools/t-txmove.js zvitnist.html [знімок.png]
const { chromium } = require('playwright'); const path = require('path'); const [app, shot] = process.argv.slice(2);
(async()=>{
 const b = await chromium.launch({ args: ['--no-proxy-server'] }); const p = await b.newPage({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 2 });
 let bad = 0; const eq = (a, e, m) => { const g = JSON.stringify(a) === JSON.stringify(e); console.log((g ? 'OK  ' : 'FAIL') + ' ' + m + (g ? '' : ': ' + JSON.stringify(a) + ' ≠ ' + JSON.stringify(e))); if(!g) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.clock.install({ time: new Date('2026-12-28T10:00:00+02:00') }); await p.goto('file://' + path.resolve(app)); await p.waitForTimeout(500);
 await p.evaluate(() => { window.save = () => {}; window.payrollData = (f, k) => ({ rows: k === '2026-12' ? [1] : [], adv: '2026-12-15', pay: window.PD || '2026-12-31', T: { esv: 2000, esv1: 0, pdfo: 1600, pdfo1: 0, vz: window.VZ || 450, vz1: 0 } });
  const vz = (id, n) => ({ id, cat: 'tax', fopId: 'a', name: n, iban: 'UA1', monthly: false });
  S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'КВВ', name: 'ФОП Тест', tax: '3' }], expTypes: [vz('v26', 'Працівники (ВЗ - 01.07.26-31.12.26)'), vz('v27', 'Працівники (ВЗ - 01.01.27-30.06.27)')] }); S.tab = 'payplan'; render(); });
 const id = n => `tx-a-2026-12-${n}-2`, pay = n => p.evaluate(i => { const x = payList().find(q => q.id === i); return [x.planDate, x.sum, x.expTypeId]; }, id(n));
 const row = t => p.locator('table.pp-t tr', { hasText: t }).first();
 eq((await pay('ЄСВ')).slice(0, 2), ['2026-12-31', 2000], 'спочатку — день виплати');
 await row('ЄСВ').locator('[data-pmd]').click(); await p.fill('#pmvD', '2027-01-05'); await p.click('#pmvOk'); await p.evaluate(() => render());
 eq((await pay('ЄСВ'))[0], '2027-01-05', 'календарик: дата лишилась після перемальовування'); eq(/перенесено з 31\.12/.test(await row('ЄСВ').textContent()), true, 'позначка «перенесено»');
 await row('ПДФО').locator('[data-pm]').click(); await p.evaluate(() => render()); eq((await pay('ПДФО'))[0], '2027-01-04', '«→ 04.01» переносить');
 eq((await pay('ВЗ'))[2], 'v26', 'ВЗ на 31.12 — картка 2026 року'); await row('ВЗ').locator('[data-pm]').click();
 await p.evaluate(() => { VZ = 500; render(); }); eq(await pay('ВЗ'), ['2027-01-04', 500, 'v27'], 'ВЗ на 04.01: сума з відомості оновлюється, картка — з рахунком 2027 року');
 if(shot) await p.screenshot({ path: shot, fullPage: true });
 await p.evaluate(i => { payList().find(q => q.id === i).planDate = ''; render(); }, id('ЄСВ')); eq((await pay('ЄСВ'))[0], '2026-12-31', 'очищена дата — знову автоматично');
 await p.evaluate(() => { PD = '2026-12-30'; render(); }); eq([(await pay('ЄСВ'))[0], (await pay('ПДФО'))[0]], ['2026-12-30', '2027-01-04'], 'змінилась дата зарплати: автоматична йде за нею, вибрана вручну — ні');
 await p.evaluate(() => { S.tab = 'events'; render(); });
 await b.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'усе гаразд'); process.exit(bad ? 1 : 0);
})();
