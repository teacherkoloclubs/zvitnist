// Дати оплати в 9119 за реєстрами NovaPay зі «Звітності» (node tools/mock.js <сайт> 8787)
const { chromium } = require('playwright'); const sleep = ms => new Promise(r => setTimeout(r, ms)); const BASE = 'http://localhost:8787/';
const A = '11111111-1111-1111-1111-111111111111';
const day = n => { const d = new Date(Date.now() - n * 864e5); return d.toISOString().slice(0, 10); };
(async()=>{
 const O = (id, no, ttn, price, x) => Object.assign({ id, no, date: day(8), customerId:'', platform:'Prom', ttn, items:[{ name:'Товар', art:'A1', qty:1, price }], invDate:'', payDate:'', shipDate: day(6), rcvDate: day(4), cancel:false, payT:'cod' }, x);
 const n9 = [ O('n1', 1, '59000000000001', 333), O('n2', 2, '59000000000002', 250), O('n3', 3, '59000000000003', 350, { rcvDate: day(5) }), O('n4', 4, '59000000000004', 777),
   O('n5', 5, '59000000000005', 900, { payT:'bg' }), O('n6', 6, '59000000000001', 333), O('n7', 7, '59000000000007', 120, { rcvDate:'' }) ];
 await fetch(BASE + '__seed', { method:'POST', body: JSON.stringify([ { owner:A, app:'zv', key:'Працівники/працівники.json', body: JSON.stringify({ employees:[] }), hash:'s1', ts:1 }, { owner:A, app:'z9119', key:'Замовлення 9119/замовлення-9119.json', body: JSON.stringify({ n9orders:n9, n9cret:[], n9supplies:[], n9returns:[], n9wo:[] }), hash:'s2' } ]) });
 const br = await chromium.launch(); const c = await br.newContext({ viewport: { width: 1400, height: 900 } });
 const open = async url => { const p = await c.newPage(); p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('dialog', d.message().slice(0,150)); d.accept(); });
   await p.goto(BASE + url); if(await p.locator('#zcEmail').isVisible().catch(() => false) || await p.waitForSelector('#zcEmail', { timeout: 4000 }).catch(() => null)){ await p.fill('#zcEmail', 'a@test.ua'); await p.fill('#zcPass', 'secret123'); await p.click('#zcGo'); }
   await p.waitForFunction(() => ZV_CLOUD.ready && !document.getElementById('zcOv'), null, { timeout: 60000 }); return p; };
 const z = await open('index.html'); await sleep(1500);
 await z.evaluate(D => { S.data.fops = [{ id:'fk', short:'КВВ', name:'Тест КВВ' }, { id:'fa', short:'КАІ', name:'Тест КАІ' }];
   const op = (id, d, r, sum) => ({ id, fopId:'fa', date:d, bank:'Н', sum, net:sum, text:`Переказ коштів по платежам, прийнятим від населення за товари/послуги згідно реєстру № ${r} від ${d.split('-').reverse().join('.')} та`, src:'api' });
   S.data.incOps = [ op('a', D.d4, '101', 332.99), op('b', D.d4, '102', 600), op('c', D.d4, '103', 900) ]; save(); render(); }, { d4: day(4) });
 console.log('esvFree:', JSON.stringify(await z.evaluate(() => S.data.fops.map(f => [f.short, f.esvFree]))));
 console.log('regs:', JSON.stringify(await z.evaluate(() => npcRegs9119()))); await sleep(4000); await z.reload(); await z.waitForFunction(() => ZV_CLOUD.ready); await sleep(3000);
 const p = await open('9119.html'); await sleep(3000);
 const st = () => p.evaluate(() => S.data.n9orders.map(o => [o.no, o.payDate, o.npAuto && o.npAuto.nv && o.npAuto.nv.r].join('/')).join('  '));
 console.log('9119:', await st()); await p.evaluate(() => { S.tab = 'n9orders'; render(); });
 console.log('button:', await p.textContent('#oNv').catch(() => '(немає: НП не підключено)')); await p.evaluate(() => nvDialog()); console.log('dlg:', (await p.textContent('#dlgForm')).replace(/\s+/g, ' ').slice(0, 420)); await p.click('#nvClose');
 await p.evaluate(() => { const o = S.data.n9orders.find(x => x.no === 1); orderDialog(o); }); await p.fill('#fPay', ''); await p.click('#oSave').catch(e => console.log('no oSave')); await sleep(3000);
 await p.reload(); await p.waitForFunction(() => ZV_CLOUD.ready); await sleep(4000); console.log('after manual clear + reload:', await st());
 await br.close(); })().catch(e => { console.error('FAIL', e); process.exit(1); });
