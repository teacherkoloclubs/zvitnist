// t24.js
// Шаблони відповідей у «Чатах» (9119 build 56): кнопки, підстановки, нагадування про відсутні, редагування власником (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111', OUT = process.argv[2] || '/tmp';
(async()=>{
 const n9 = [ {id:'prom-444512013', no:7, date:'2026-12-06', customerId:'c1', platform:'Prom', phone:'+38 050 111 2233', items:[{name:'Кабель', art:'A1', unit:'шт', qty:3, price:415.5}], invDate:'', payDate:'', shipDate:'', cancel:false, promId:'444512013', src:'prom', ttn:'20451234567890', dl:'np'} ];
 const prom = { type:'z9119-chat', src:'prom', ts:1, at:'2026-12-06T15:20:00', err:null,
   rooms:{ '555_9_buyer':{rid:'aaaa-1', n:'Іван Петренко', ph:'+380501112233', uid:'555'}, '666_9_buyer':{rid:'bbbb-2', n:'Олена', uid:'666'} },
   msgs:{ '101':{r:'555_9_buyer', b:'Коли відправите?', d:'2026-12-06T12:00', u:'2026-12-06T10:00:05', s:'n', nm:'Іван Петренко'},
          '104':{r:'666_9_buyer', b:'Є в наявності?', d:'2026-12-06T14:10', u:'2026-12-06T12:10:00', s:'n', nm:'Олена'} } };
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([{owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[]}), hash:'s2'},
   {owner:A, app:'z9119', key:'Покупці/покупці.json', body: JSON.stringify({customers:[{id:'c1', name:'Петренко Іван', phone:'+38 050 111 2233', city:'Київ', fop:'kai'}]}), hash:'s4'},
   {owner:A, app:'z9119-chat', key:'Prom/чати', body: JSON.stringify(prom), hash:'p1'}]) });
 const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 1400, height: 900 } }); const p = await ctx.newPage();
 p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('console', m => { if(m.type() === 'error') console.log('CONSOLE', m.text()); });
 await p.goto(BASE + '9119.html'); await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo');
 await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); await sleep(2500);
 console.log('build', await p.evaluate(() => APP_BUILD));
 await p.evaluate(() => { S.tab = 'chats'; render(); }); await sleep(800);
 await p.click('.chat-r[data-room="prom|555_9_buyer"]'); await sleep(1200);
 console.log('chips:', await p.$$eval('.chat-tpl .btn', a => a.map(x => x.textContent).join(' | ')));
 await p.click('[data-tpl="tpl-ok"]'); await sleep(200); console.log('ok →', await p.inputValue('#chTxt'));
 await p.click('[data-tpl="tpl-ttn"]'); await sleep(200); console.log('+ttn →', await p.inputValue('#chTxt'));
 await p.screenshot({ path: OUT + '/tpl-room.png' });
 await p.fill('#chTxt', ''); await p.click('.chat-r[data-room="prom|666_9_buyer"]'); await sleep(800);
 await p.click('[data-tpl="tpl-ttn"]'); await sleep(300); console.log('no order →', await p.inputValue('#chTxt'), '| toast:', await p.evaluate(() => { const t = document.querySelector('.toast, #toast'); return t ? t.textContent : '-'; }));
 await p.click('#chTplEd'); await sleep(400); console.log('dlg rows', await p.$$eval('#tplList .tpl-ed', a => a.length));
 await p.screenshot({ path: OUT + '/tpl-dlg.png' });
 await p.click('#tplAdd'); await p.fill('#tplList .tpl-ed:last-child input', 'Адреса'); await p.click('#tplList .tpl-ed:last-child textarea'); await p.click('.tpl-ph code[data-ph="{ім\'я}"]');
 await p.type('#tplList .tpl-ed:last-child textarea', ', наш магазин: Київ.');
 await p.click('#tplList .tpl-ed:first-child [data-del]'); await p.click('#tplSv'); await sleep(500);
 console.log('saved:', await p.evaluate(() => JSON.stringify(S.data.chatTpl.map(x => x.n + '=' + x.t).slice(-2))), 'count', await p.evaluate(() => S.data.chatTpl.length));
 console.log('chips now:', await p.$$eval('.chat-tpl .btn', a => a.map(x => x.textContent).join(' | ')));
 await sleep(3000); const st = await (await fetch(BASE + '__state')).json(); console.log('cloud row:', st.rows.filter(r => r.key.includes('налаштування')).map(r => r.key + ' ' + r.len));
 await br.close(); process.exit(0);
})();
