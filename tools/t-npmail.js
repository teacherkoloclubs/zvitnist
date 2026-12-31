// «Нова Пошта»: червоне нагадування з email для звіту (build 512): натискання, збереження, хмара після перезавантаження
// node tools/mock.js <сайт> 8787; node tools/t-npmail.js [знімок.png]
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = process.env.BASE || 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', shot = process.argv[2], M = 'zvit@example.com';
(async()=>{
 const rows = [ {owner:A, app:'zv', key:'ФОП і точки/фоп-і-точки.json', body: JSON.stringify({fops:[{id:'f1', name:'ФОП Тест', short:'КВВ', tax:'z'}], points:[]}), hash:'c1'} ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify(rows) });
 const br = await chromium.launch({ args:['--no-proxy-server'] }); const p = await (await br.newContext({ viewport: { width: 1900, height: 700 }, deviceScaleFactor: 2 })).newPage();
 let bad = 0; const ok = (c, msg) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + msg); if(!c) bad++; };
 p.on('pageerror', e => { console.log('PAGEERROR', e.message); bad++; });
 const ready = () => p.waitForFunction(() => window.ZV_CLOUD && ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 30000 }).then(() => sleep(1500));
 const open = () => p.evaluate(() => { S.tab = 'kvvnp'; render(); });
 await p.goto(BASE + 'index.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); await ready(); await open();
 ok((await p.innerText('#knpMail')).includes('(вкажіть адресу)'), 'без адреси — підказка');
 await p.click('#knpMail'); ok(await p.evaluate(() => document.activeElement.name) === 'mail', 'натискання відкриває поле email');
 await p.fill('#dlgForm [name=mail]', M); await p.click('#dSave'); await sleep(300);
 const want = `Звіт на email ${M} з 1 по 5 число кожного місяця`; ok(await p.innerText('#knpMail') === want, 'повний текст');
 ok(await p.$eval('#knpMail', e => getComputedStyle(e).color) === 'rgb(211, 47, 47)', 'червоний');
 if(shot) await p.screenshot({ path: shot });
 await p.setViewportSize({ width: 390, height: 800 }); await sleep(300); ok(await p.$eval('#knpMail', e => { const r = e.getBoundingClientRect(); return r.right <= innerWidth && r.width > 100; }), 'на телефоні вміщується');
 await sleep(4000); await p.reload(); await ready(); await open(); ok(await p.innerText('#knpMail') === want, 'після перезавантаження лишився');
 await br.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
