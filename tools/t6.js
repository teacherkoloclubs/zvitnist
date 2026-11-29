// конфлікт: B без інтернету змінює розділ, A змінює той самий розділ, B повертається
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
(async()=>{ const br = await chromium.launch();
 const mk = async n => { const c = await br.newContext(); const p = await c.newPage(); p.on('pageerror', e=>console.log(n,'PAGEERROR', e.message)); p.on('dialog', d=>d.accept()); await p.goto(BASE); await p.waitForSelector('#zcEmail'); await p.fill('#zcEmail','a@test.ua'); await p.fill('#zcPass','secret123'); await p.click('#zcGo'); await p.waitForFunction(()=>window.ZV_CLOUD&&ZV_CLOUD.ready&&!document.getElementById('zcOv'),null,{timeout:60000}); await sleep(2000); return [p,c]; };
 const [A] = await mk('A'); const [B, cB] = await mk('B');
 await cB.setOffline(true);
 await B.evaluate(() => { S.data.employees[0].note = 'from B'; save(); }); await sleep(1500);
 console.log('B offline status:', await B.textContent('#saveState'));
 await sleep(1000);
 await A.evaluate(() => { S.data.employees[1].note = 'from A'; save(); }); await sleep(2500);
 console.log('A status:', await A.textContent('#saveState'));
 await cB.setOffline(false); await B.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(5000);
 console.log('B status:', await B.textContent('#saveState'), '| banner:', (await B.textContent('#fileBanner')).slice(0, 120));
 await A.evaluate(() => ZV_CLOUD.pull()); await sleep(500);
 console.log('A sees', await A.evaluate(() => [S.data.employees[0].note, S.data.employees[1].note]));
 console.log('B sees', await B.evaluate(() => [S.data.employees[0].note, S.data.employees[1].note]));
 const s = await (await fetch(BASE + '__state')).json(); console.log(s.objs.filter(x => /інший/.test(x)));
 await br.close(); })();
