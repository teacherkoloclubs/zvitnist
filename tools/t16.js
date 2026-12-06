// Чати Prom і Rozetka (9119 build 34): список, лічильник, прочитано, відповідь, замовлення з чату, помилка, телефон (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const n9 = [ {id:'prom-444512013', no:7, date:'2026-12-06', customerId:'c1', platform:'Prom', phone:'+38 050 111 2233', items:[{name:'Кабель', art:'A1', unit:'шт', qty:1, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'444512013', src:'prom'},
   {id:'rz-101615935', no:8, date:'2026-12-05', customerId:'', platform:'Rozetka', items:[{name:'Кабель', art:'A1', unit:'шт', qty:2, price:100}], invDate:'', payDate:'', shipDate:'', cancel:false, rzId:'101615935', src:'rozetka'} ];
 const prom = { type:'z9119-chat', src:'prom', ts:1, at:'2026-12-06T15:20:00', err:null,
   rooms:{ '555_9_buyer':{rid:'aaaa-1', n:'Іван Петренко', ph:'+380501112233', uid:'555'}, '666_9_buyer':{rid:'bbbb-2', n:'Олена', uid:'666'} },
   msgs:{ '101':{r:'555_9_buyer', b:'Добрий день, є в наявності?', d:'2026-12-06T12:00', u:'2026-12-06T10:00:05', nm:'Іван Петренко', ct:'product', cx:'4445'},
          '102':{r:'555_9_buyer', b:'Так, є', d:'2026-12-06T12:05', u:'2026-12-06T10:05:00', me:1, nm:'Магазин 9119'},
          '103':{r:'555_9_buyer', b:'Оформив замовлення', d:'2026-12-06T14:00', u:'2026-12-06T12:00:00', s:'n', nm:'Іван Петренко', ct:'order', cx:'444512013'},
          '104':{r:'666_9_buyer', d:'2026-12-06T14:10', u:'2026-12-06T12:10:00', s:'n', t:'attachment', nm:'Олена', a:[{n:'фото.jpg', t:'FILE', u:'http://example.com/f.pdf'}]} } };
 const rz = { type:'z9119-chat', src:'rozetka', ts:1, at:'2026-12-06T15:18:00', err:null,
   rooms:{ '205506':{rid:'205506', n:'Дмитро Іванов', uid:'36386171', ord:'101615935', subj:'Замовлення № 101615935', ty:'0'} },
   msgs:{ '2':{r:'205506', b:'Коли відправите?', d:'2026-12-06T14:30', u:'2026-12-06T14:30:00', s:'n', nm:'Дмитро Іванов', a:[{n:'a.png', t:'IMAGE'}]} } };
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', phone:'+38 050 111 2233', city:'Київ', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119-chat', key:'Prom/чати', body: JSON.stringify(prom), hash:'p1'}, {owner:A, app:'z9119-chat', key:'Rozetka/чати', body: JSON.stringify(rz), hash:'r1'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('console', m => { if(m.type() === 'error') console.log('CONSOLE', m.text()); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 console.log('build', await p.evaluate(() => APP_BUILD), 'chat data', await p.evaluate(() => ZV_CLOUD.chat.srcs().map(s => !!ZV_CLOUD.chat.data(s))));
 console.log('nav badge:', await p.evaluate(() => { const b = document.querySelector('[data-tab="chats"]'); return b ? b.textContent : 'NO TAB'; }));
 await p.evaluate(() => { S.tab = 'chats'; render(); }); await sleep(800);
 console.log('rooms:', await p.$$eval('.chat-r', a => a.map(x => x.innerText.replace(/\s+/g, ' ')).join(' || ')));
 await p.screenshot({ path: OUT + '/chat-list.png' });
 await p.click('.chat-r[data-room="prom|555_9_buyer"]'); await sleep(1500);
 console.log('header:', (await p.textContent('.chat-hd')).replace(/\s+/g, ' '));
 console.log('msgs:', await p.$$eval('.chat-m', a => a.map(x => (x.classList.contains('me') ? '>' : '<') + x.innerText.replace(/\s+/g, ' ')).join(' | ')));
 console.log('read calls', (await (await fetch(BASE + '__chat')).json()).read, 'badge now:', await p.evaluate(() => document.querySelector('[data-tab="chats"]').textContent));
 await p.fill('#chTxt', 'Дякуємо! Відправимо сьогодні.'); await p.keyboard.press('Control+Enter'); await sleep(300);
 console.log('pending:', await p.$$eval('.chat-m.pend', a => a.length));
 await sleep(4000); console.log('after send:', await p.$$eval('.chat-m', a => a.slice(-2).map(x => x.innerText.replace(/\s+/g, ' ')).join(' | ')), 'pend', await p.$$eval('.chat-m.pend', a => a.length));
 await p.screenshot({ path: OUT + '/chat-room.png' });
 await fetch(BASE + '__chat?fail=1'); await p.fill('#chTxt', 'Тест помилки'); await p.click('#chSend'); await sleep(4000);
 console.log('err:', await p.$$eval('.chat-m.err', a => a.map(x => x.innerText.replace(/\s+/g, ' ')).join(' | ')), 'draft back:', await p.inputValue('#chTxt')); await fetch(BASE + '__chat?fail=0');
 await p.click('.chat-r[data-room="rozetka|205506"]'); await sleep(1200);
 console.log('rz header:', (await p.textContent('.chat-hd')).replace(/\s+/g, ' ')); console.log('rz msgs:', await p.$$eval('.chat-m', a => a.map(x => x.innerText.replace(/\s+/g, ' ')).join(' | ')));
 await p.click('.chat-hd [data-ord="rz-101615935"]'); await sleep(600); console.log('order dlg open:', await p.evaluate(() => $('dlg').open), 'tab', await p.evaluate(() => S.tab)); await p.keyboard.press('Escape');
 await p.evaluate(() => { S.tab = 'settings'; render(); }); await sleep(1500); console.log('settings:', (await p.textContent('#chatSet')).replace(/\s+/g, ' ').slice(0, 400));
 await p.evaluate(() => { S.tab = 'help'; render(); }); console.log('help:', await p.evaluate(() => document.body.innerText.includes('Чати Prom і Rozetka: відповіді покупцям')));
 // телефон
 const m = await (await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage(); m.on('pageerror', e => console.log('PAGEERROR m', e.message));
 await m.goto(BASE + '9119.html'); await m.fill('#zcEmail', 'a@test.ua'); await m.fill('#zcPass', 'secret123'); await m.click('#zcGo');
 await m.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2000);
 await m.evaluate(() => { S.tab = 'chats'; S.chat = ''; render(); }); await sleep(600); await m.screenshot({ path: OUT + '/chat-phone-list.png' });
 await m.click('.chat-r[data-room="prom|555_9_buyer"]'); await sleep(800); await m.screenshot({ path: OUT + '/chat-phone-room.png' });
 console.log('phone list hidden:', await m.evaluate(() => getComputedStyle(document.querySelector('.chat-list')).display));
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
