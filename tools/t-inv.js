// «Переоблік» Pan BEERhoff (build 496): перелік за складами без залишків, «Тара», 5+3, два користувачі, завершення (node tools/mock.js <сайт> 8787; node tools/t-inv.js)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
(async()=>{
 const A = '11111111-1111-1111-1111-111111111111';
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f2', name:'ФОП Два', short:'КВВ', tax:'g', code:'2234567890'}], points:[{id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}]}), hash:'k1'}]) });
 await fetch(BASE + '__po', { method:'POST', body: JSON.stringify({ key:'111:8888abc', toks:{ '':'111:8888abc' }, keg: true, inv: true }) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); let bad = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if(!c) bad++; };
 const ready = p => p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout:60000 });
 const p = await (await br.newContext({ viewport:{ width:1300, height:950 } })).newPage(); p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 await p.addInitScript(() => localStorage.setItem('grafik-poster', JSON.stringify({ token:'111:8888abc', accs:[{ id:'', tok:'111:8888abc', name:'Pan Beerhoff' }] })));
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await ready(p); await sleep(1500);
 const open = q => q.evaluate(() => { S.tab = 'pan'; S.panSec = 'inv'; render(); }); await open(p); await p.waitForFunction(() => !S.kegBusy && !S.invBusy, null, { timeout:90000 });
 if(await p.locator('#invLoad').count()) await p.click('#invLoad'); await p.waitForFunction(() => !S.invBusy && (S.invMsg||{}).h, null, { timeout:60000 });
 const R = n => p.locator(`[data-inv]:has-text("${n}")`);
 ok(await p.locator('[data-inv]').count() === 5, 'у списку 5 товарів, нульового «Чіпси» немає'); ok(!/300|45|1[,.]5/.test(await p.locator('.inv-g').allInnerTexts().then(x => x.join(' '))) && !/"(q|left)"/.test(await p.evaluate(() => JSON.stringify(S.data.panWork.inv.L))), 'залишків немає ні на екрані, ні в даних');
 ok(await p.locator('[data-tr]').count() === 2 && await R('Розливне').locator('[data-ta]').count() === 1 && await R('Каберне').locator('[data-ta]').count() === 1, '«Тара» — у пива й вина на розлив, не в сиру');
 const kg = R('Розливне'); await kg.locator('[data-iw]').fill('31,4'); ok(/тари/.test(await kg.locator('.inv-o').innerText()), 'без тари — підказка'); let al = ''; p.once('dialog', d => { al = d.message(); d.accept(); }); await p.click('#invEnd'); ok(/виправте/.test(al), 'завершити з неповним рядком не можна');
 
 await kg.locator('[data-ta]').fill('10,2'); await kg.locator('[data-ta]').press('Tab'); ok(/21,2 л/.test(await kg.locator('.inv-o').innerText()), '31,4 − 10,2 = 21,2 л');
 await kg.locator('[data-ladd]').click(); await kg.locator('[data-iw]').nth(1).fill('30'); await kg.locator('[data-ta]').nth(1).fill('0'); await kg.locator('[data-ta]').nth(1).press('Tab'); ok(/51,2 л/.test(await kg.locator('.inv-o').innerText()), 'друга КЕГ: разом 51,2 л');
 await R('Круасан').locator('[data-v]').fill('5'); await R('Круасан').locator('[data-plus]').click(); await p.keyboard.type('3'); await p.keyboard.press('Enter'); ok(/8 шт/.test(await R('Круасан').locator('.inv-o').innerText()), '5+3 = 8');
 await p.fill('#panQ', 'чіпс'); await sleep(500); ok(await p.locator('[data-inv]').count() === 1, 'нульовий товар знаходиться пошуком'); await p.locator('[data-inv] [data-v]').fill('2'); await p.locator('[data-inv] [data-v]').press('Tab'); await p.fill('#panQ', ''); await sleep(500);
 ok(/3 з 6/.test(await p.locator('#invCnt').innerText()), 'лічильник: ' + await p.locator('#invCnt').innerText()); await p.screenshot({ path:'/tmp/w/inv.png', fullPage:true });
 // працівник за посиланням, телефон
 await p.evaluate(() => { S.panSec = 'drinks'; render(); }); await p.click('#panLinkB'); await sleep(500); await p.click('#panLinkNew'); await sleep(900); const url = await p.inputValue('#panLinkU'); await sleep(2500);
 const e = await (await br.newContext({ viewport:{ width:390, height:800 }, deviceScaleFactor:2, isMobile:true, hasTouch:true })).newPage(); e.on('pageerror', x => { console.log('PAGEERROR link', x.message); bad++; }); await e.goto(url); await ready(e); await sleep(1000); await open(e);
 ok(await e.locator('[data-inv]').count() === 6 && !await e.locator('#invLoad, #invEd').count(), 'працівник бачить перелік без кнопок власника'); ok(/51,2 л/.test(await e.locator('[data-inv]:has-text("Розливне") .inv-o').innerText()), 'і вже пораховане власником');
 ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'на телефоні немає прокрутки вбік'); await e.screenshot({ path:'/tmp/w/inv-m.png', fullPage:true });
 await open(p); await p.locator('[data-inv]:has-text("Каберне") [data-iw]').fill('9');
 const c = e.locator('[data-inv]:has-text("косичка") [data-v]'); await c.fill('1,25'); await c.press('Tab'); await sleep(2500);
 await p.evaluate(() => ZV_CLOUD.sync ? ZV_CLOUD.sync() : window.dispatchEvent(new Event('focus'))); await p.waitForFunction(() => Object.values(invOpen().c).some(x => /косичка/.test(x.n)), null, { timeout:30000 });
 ok(await p.evaluate(() => { const a = document.activeElement; return a.hasAttribute('data-iw') && a.value === '9'; }), 'чужі зміни прийшли, а поле, яке заповнюю, не збилося'); await p.keyboard.press('Tab'); await p.keyboard.type('1'); await p.keyboard.press('Tab');
 await p.click('#invEnd'); ok(/Не пораховано: 1/.test(await p.locator('dialog[open]').innerText()), 'перед завершенням сказано, що стакани не пораховано'); await p.click('#dlgForm #dSave'); await sleep(400);
 const T = await p.locator('[data-invst]').allInnerTexts(); console.log(T.join('\n')); ok(T.length === 3 && T.some(t => /В\.В\./.test(t) && /51,2/.test(t) && /Каберне[\s\S]*8/.test(t)) && T.some(t => /А\.І\./.test(t) && /1,25/.test(t)), 'підсумок за складами');
 await p.locator('[data-invx] input').first().click(); ok(/внесено 1 з 2/.test(await p.locator('[data-invst]').allInnerTexts().then(x => x.join())), 'галочка «внесено»'); await p.screenshot({ path:'/tmp/w/inv-done.png', fullPage:true });
 await sleep(2500); await p.reload(); await ready(p); await sleep(1000); await open(p); ok(await p.evaluate(() => invR().ses.length === 1 && !!invR().ses[0].end && !invOpen()), 'після перезавантаження переоблік збережено'); 
 await p.click('[data-invv]'); await p.click('#invRe'); ok(/4|5/.test(await p.locator('#invCnt').innerText()) && await p.evaluate(() => !!invOpen()), '«Повернути до підрахунку»');
 await p.click('#invEd'); await R('Стакан').locator('[data-eh]').click(); await p.click('#invEd'); ok(await R('Стакан').count() === 0, 'власник прибрав стакани');
 await br.close(); console.log(bad ? 'ПОМИЛОК: ' + bad : 'УСЕ ГАРАЗД'); process.exit(bad ? 1 : 0); })();
