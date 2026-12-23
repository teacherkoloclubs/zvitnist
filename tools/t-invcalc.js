// Вирази в полі «З них витрати точки, грн» (build 437) і в полях поділу між точками (build 438) вікна накладної: + − * / дужки, × х : ÷; вираз з помилкою не зберігається мовчки
// node tools/mock.js <сайт> 8787; node tools/t-invcalc.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КАІ', tax:'2', code:'1234567890'}], points:[{id:'ps', name:'Sloyka', fopId:'f1'}, {id:'pp', name:'Pan', fopId:'f1'}]}), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const c = await br.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 }); const p = await c.newPage();
 let bad = 0; const ok = (cond, msg) => { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if(!cond) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; }); p.on('dialog', d => { console.log('dialog', d.message()); d.accept(); });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }); await sleep(1500);
 await p.evaluate(() => { S.data.suppliers = [{id:'s1', name:'ТОВ Тест', code:'32049199'}]; S.month = '2026-12'; S.tab = 'supply'; render(); });
 await p.keyboard.press('Alt+1'); await p.waitForSelector('#invExp', { timeout: 5000 });
 await p.evaluate(() => { const s = document.getElementById('invSup'); s.value = 's1'; s.dispatchEvent(new Event('change', {bubbles:true})); });
 await p.fill('[name=sumIn]', '1961.7'); await p.fill('[name=no]', '2179');
 const hint = async v => { await p.fill('#invExp', v); return (await p.innerText('#invTv')).replace(/\s+/g, ' '); };
 for(const [e, r] of [['85+40,5','125,50'], ['200-35','165,00'], ['3*42,5','127,50'], ['510/4','127,50'], ['(85+40)*2-10','240,00'], ['3×42,5','127,50'], ['3 х 42,5','127,50'], ['510:4','127,50'], ['510÷4','127,50'], ['200−35','165,00'], ['85','85,00']]){ const h = await hint(e); ok(h.includes('Витрати ' + r), e + ' → ' + h); }
 for(const [e, r] of [['10-50','менше нуля'], ['5/0','Не вдалося'], ['3*','Не вдалося']]){ const h = await hint(e); ok(h.includes(r), e + ' → ' + h); await p.click('#dSave'); await sleep(200); ok(await p.isVisible('#invExp') && await p.evaluate(() => !(S.data.invoices||[]).length), e + ': не збережено, вікно відкрите'); }
 await hint('3*85-40,5'); if(process.argv[2]) await p.screenshot({ path: process.argv[2] });
 await p.click('#dSave'); await sleep(600);
 const r = await p.evaluate(() => { const i = S.data.invoices[0]; return i && {sp:S.data.obig.split[i.id], ex:invExpPart(i)}; });
 ok(r && r.ex === 214.5 && r.sp.expr === '3*85-40,5', 'збережено 214,50 і сам вираз: ' + JSON.stringify(r));
 // поділ «сумами» між точками: товар 1747,20
 await p.evaluate(() => invDialog(S.data.invoices[0])); await p.waitForSelector('#invPtsOn'); await p.check('#invPtsOn'); await p.selectOption('#invPtsM', 'sum');
 const row = async (n, v) => { await p.locator('#invPtsL [data-iv]').nth(n).fill(v); return p.evaluate(() => [...document.querySelectorAll('#invPtsL tr')].map(t => t.querySelector('[data-is]').textContent.replace(/\s/g, ' ')).join(' | ')); };
 for(const [e, r] of [['1000+40,5','= 1 040,50 | = 706,70'], ['1000-40,5','= 959,50 | = 787,70'], ['3*85-40,5','= 214,50 | = 1 532,70'], ['510/4','= 127,50 | = 1 619,70'], ['(85+40)×2','= 250,00 | = 1 497,20'], ['','= 873,60 | = 873,60']]){ const h = await row(0, e); ok(h === r, 'поділ ' + e + ' → ' + h); }
 for(const [e, r] of [['3*','помилка у виразі'], ['10-50','-40,00'], ['1000*2','2 000,00']]){ const h = await row(0, e); ok(h.replace('−','-').includes(r), 'поділ ' + e + ' → ' + h + ' / ' + await p.innerText('#invPtsH')); await p.click('#dSave'); await sleep(200); ok(await p.isVisible('#invPtsH') && await p.evaluate(() => !S.data.invoices[0].ptS), e + ': не збережено'); }
 await row(0, ''); if(process.argv[2]) await p.screenshot({ path: process.argv[2].replace('.png', '-0.png') }); await row(0, '3*85-40,5'); if(process.argv[2]) await p.screenshot({ path: process.argv[2] });
 await p.click('#dSave'); await sleep(600);
 const q = await p.evaluate(() => { const i = S.data.invoices[0]; return {v:i.ptS && i.ptS.l[0].v, s:invParts(i).filter(x=>x.share).map(x=>x.sum)}; });
 ok(q.v === '3*85-40,5' && q.s.join() === '214.5,1532.7', 'поділ збережено: ' + JSON.stringify(q));
 await br.close(); console.log(bad ? `ПОМИЛОК: ${bad}` : 'усе OK'); process.exit(bad ? 1 : 0); })().catch(e => { console.log(e.message); process.exit(1); });
