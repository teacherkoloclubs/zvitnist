// Підказки плиток «Головні цифри» (build 471): складові, зміни, місяці, екранування, показ і приховування
// node tools/t-kpitip.js <zvitnist.html> [знімок.png]
const { chromium } = require('playwright'); const path = require('path');
(async () => { const b = await chromium.launch({ args: ['--no-proxy-server'] }); const p = await b.newPage({ viewport: { width: 1300, height: 900 } });
  let bad = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if(!c) bad++; };
  p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; }); await p.clock.install({ time: new Date('2026-12-25T10:00:00+02:00') });
  await p.goto('file://' + path.resolve(process.argv[2])); await p.waitForTimeout(500);
  await p.evaluate(() => { window.save = () => {}; const inv = (id, s, date, sum) => ({ id, supplierId: s, fopId: 'a', pointId: 'p', no: id, date, entryDate: date, sumIn: sum, kind: 'накладна' });
    S.data = Object.assign(emptyData(), { fops: [{ id: 'a', short: 'ФА', tax: '2' }], points: [{ id: 'p', name: 'Точка', ownerFopId: 'a', fopId: 'a' }], suppliers: [{ id: 's1', name: 'Дім <i>&' }, { id: 's2', name: 'Щит' }],
      invoices: [inv('1', 's1', '2026-11-05', 100), inv('2', 's1', '2026-12-05', 250), inv('3', 's2', '2026-12-06', 40)], prof: undefined });
    prData().m['p|2026-11'] = { rev: 1000 }; prData().m['p|2026-12'] = { rev: 900 }; S.month = '2026-12'; S.obPt = 'p'; S.tab = 'obig'; render(); });
  const tip = async n => { await p.mouse.move(2, 890); await p.locator('.kp-t').nth(n).hover(); await p.clock.runFor(400); return p.evaluate(() => { const t = document.getElementById('kpTip'); return t && !t.hidden ? t.innerText.replace(/[\u00a0\u202f]/g, ' ') : ''; }); };
  const all = await p.evaluate(() => [document.querySelectorAll('.kp-t').length, document.querySelectorAll('.kp-t.kp-has .kp-tip').length]); ok(all[0] === 5 && all[1] === 5, 'підказка є на кожній плитці: ' + all);
  const g = await tip(2); if(process.argv[3]) await p.screenshot({ path: process.argv[3] });
  ok(/Дім <i>&\s+250,00/.test(g) && /Щит\s+40,00/.test(g), 'товар за постачальниками, назву екрановано'); ok(/Дім <i>&\s+\+150,00/.test(g), 'зміна до листопада'); ok(/Листопад\s+100,00\s+Грудень\s+290,00/.test(g), 'суми за місяцями'); ok(/Грудень ще триває/.test(g), 'попередження про неповний місяць');
  const z = await tip(0); ok(/= Залишок на кінець\s+1 510,00/.test(z), 'залишок по кроках');
  await p.keyboard.press('Escape'); ok(await p.evaluate(() => document.getElementById('kpTip').hidden), 'Esc ховає');
  await tip(1); await p.mouse.move(2, 890); ok(await p.evaluate(() => document.getElementById('kpTip').hidden), 'поза плиткою ховається');
  await b.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.log(e); process.exit(1); });
