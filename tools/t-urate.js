// build 498: нова ставка неофіційного працівника з місяця (e.uPer), минулі місяці — за старою; лише вигадані дані
// node tools/t-urate.js <zvitnist.html> [знімок.png]
const { chromium } = require('playwright'); const path = require('path');
(async()=>{ const b = await chromium.launch({ args:['--no-proxy-server'] }); const p = await b.newPage({ viewport:{ width:1200, height:1000 }, deviceScaleFactor:2, timezoneId:'Europe/Kyiv' }); let bad = 0;
 const ok = (c, m, x) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m + (c ? '' : ' → ' + JSON.stringify(x))); if(!c) bad++; };
 p.on('pageerror', e=>{ console.log('PAGEERROR', e.message); bad++; });
 await p.clock.install({ time:new Date('2026-12-30T16:00:00+02:00') }); await p.goto('file://' + path.resolve(process.argv[2])); await p.waitForTimeout(500);
 await p.evaluate(()=>{ window.save = ()=>{}; S.data = Object.assign(emptyData(), { fops:[{id:'f1', name:'ФОП Тест', short:'Т1', tax:'2', pay:{}}], points:[{id:'z', name:'Інтернет-магазин 9119', ownerFopId:'f1', hours:8}],
   employees:[{id:'d', last:'Альфа', first:'Анна', unoff:true, uPay:'day', uRate:500, fopId:'f1', pointId:'z', hire:'2018-01-01', cycleStart:'2026-10-26', cycleOn:5, cycleOff:2, shiftHours:8, capToNorm:false},
    {id:'m', last:'Бета', first:'Борис', unoff:true, uPay:'adv', uRate:20000, uAdv:8000, fopId:'f1', pointId:'z', hire:'2018-01-01', cycleOn:5, cycleOff:2, shiftHours:8}], motiv:{set:{}, m:{}} }); S.month = '2026-12'; S.tab = 'employees'; render(); });
 const get = ()=>p.evaluate(()=>{ const r = {}; ['2026-11','2026-12','2027-01','2027-02','2027-03'].forEach(k=>{ MV_MEMO.clear(); const M = mvMonth(ptById('z'), k); r[k] = {}; M.rows.forEach(x=>{ const u = unoffPay(x.e, k); r[k][x.e.id] = {rate:x.c.dayRate ?? x.c.uMonth, adv:x.c.adv, un:u.sum, days:u.days, mr:x.c.monthRate, ud:x.c.uDays}; }); }); return r; });
 const r0 = await get(); ok(r0['2027-01'].d.rate===500 && r0['2026-12'].m.adv===8000, 'без періодів — як раніше', r0);
 const open = id => p.click(`tr[data-id="${id}"]`);
 await open('d'); await p.click('#uPerAdd'); ok(await p.inputValue('.up-k')==='2027-01', 'типовий місяць — наступний, січень 2027', await p.inputValue('.up-k'));
 await p.click('#dSave'); ok(await p.locator('#dlg[open]').count()===1 && /Впишіть нову ставку/.test(await p.textContent('#uPerE')), 'порожня ставка не зберігається мовчки');
 await p.fill('.up-r', '600'); ok(!(await p.locator('.up-a').isVisible()), 'для ставки за день авансу немає');
 ok((await p.locator('[name=uRate]').evaluate(x=>x.closest('label').textContent)).includes('(до 12.2026)'), 'стара ставка підписана «до 12.2026»');
 if(process.argv[3]) await p.locator('#dlg').screenshot({ path:process.argv[3] });
 await p.click('#dSave'); let r = await get();
 ok(JSON.stringify([r['2026-11'],r['2026-12']])===JSON.stringify([r0['2026-11'],r0['2026-12']]), 'листопад і грудень не змінилися', r);
 ok(r['2027-01'].d.rate===600 && r['2027-02'].d.rate===600 && r['2027-01'].d.mr===600*r['2027-01'].d.ud && r['2027-01'].d.un===600*r['2027-01'].d.days, 'з січня — 600', r['2027-01']);
 ok(await p.evaluate(()=>{ const e = S.data.employees[0]; return e.uRate===500 && JSON.stringify(e.uPer)==='{"2027-01":{"uRate":600,"uAdv":""}}' && !Object.keys(e).some(k=>/^up-/.test(k)); }), 'у даних: 500 і період 2027-01');
 ok((await p.locator('tr[data-id=d] .badge').first().getAttribute('title')).includes('з 01.2027 — 600,00'), 'майбутню ставку видно в підказці списку');
 await open('d'); await p.click('#uPerAdd'); ok(await p.locator('.up-k').nth(1).inputValue()==='2027-02', 'друга ставка — наступний місяць');
 await p.locator('.up-k').nth(1).evaluate(x=>{ x.value = '2027-01'; }); await p.locator('.up-r').nth(1).fill('700'); await p.click('#dSave'); ok(/двічі/.test(await p.textContent('#uPerE')), 'повтор місяця — помилка');
 await p.locator('.up-k').nth(1).evaluate(x=>{ x.value = '2027-03'; x.dispatchEvent(new Event('input', {bubbles:true})); }); await p.click('#dSave'); r = await get(); ok(r['2027-02'].d.rate===600 && r['2027-03'].d.rate===700, 'кілька періодів', r);
 await open('m'); await p.click('#uPerAdd'); await p.fill('.up-r', '24000'); ok(await p.locator('.up-a').isVisible(), 'для зарплати за місяць є аванс'); await p.click('#dSave'); r = await get();
 ok(r['2026-12'].m.rate===20000 && r['2026-12'].m.adv===8000 && r['2027-01'].m.rate===24000 && r['2027-01'].m.adv===12000 && r['2027-01'].m.un===24000, 'місячна: грудень 20 000/8 000, січень 24 000/12 000', r);
 await open('m'); await p.click('.up-x'); await p.click('#dSave'); ok(await p.evaluate(()=>!('uPer' in S.data.employees[1])), '× прибирає ставку');
 await p.setViewportSize({ width:390, height:800 }); await open('d'); ok(await p.locator('#dlg').evaluate(d=>d.scrollWidth <= d.clientWidth+1), 'на телефоні без прокрутки вбік');
 await b.close(); console.log(bad ? 'ПОМИЛОК: '+bad : 'усе OK'); process.exit(bad?1:0); })();
