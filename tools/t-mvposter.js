// build 493: «Мотиваційна зарплата» — зміни й години з Poster самі (чеки, касові зміни, облік часу), лише вигадані дані
// node tools/t-mvposter.js <zvitnist.html> [знімок.png]
const { chromium } = require('playwright'); const path = require('path');
(async()=>{ const b = await chromium.launch({ args:['--no-proxy-server'] }); const p = await b.newPage({ viewport:{ width:1400, height:1500 }, timezoneId:'Europe/Kyiv' }); let bad = 0;
 const ok = (c, m, x) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m + (c ? '' : ' → ' + JSON.stringify(x))); if(!c) bad++; };
 p.on('pageerror', e=>{ console.log('PAGEERROR', e.message); bad++; });
 await p.clock.install({ time:new Date('2026-12-20T20:00:00+02:00') }); await p.goto('file://' + path.resolve(process.argv[2])); await p.waitForTimeout(500);
 await p.evaluate(()=>{ window.save = ()=>{}; window.__deny = true;
  S.data = Object.assign(emptyData(), { fops:[{id:'f1', name:'ФОП Тест', short:'Т1', tax:'2', pay:{}}, {id:'f2', name:'ФОП Бета', short:'Т2', tax:'g', pay:{}}], points:[{id:'ps', name:'Sloyka', ownerFopId:'f1', hours:12}, {id:'pp', name:'Pan BEERhoff', ownerFopId:'f2', hours:12}],
   employees:[{id:'a', last:'Альфа', first:'Анна', mid:'А', fopId:'f1', pointId:'ps', shiftHours:12}, {id:'b', last:'Бета', first:'Борис', mid:'Б', fopId:'f1', pointId:'ps', shiftHours:12}, {id:'c', last:'Гамма', first:'Галина', mid:'Г', fopId:'f2', pointId:'pp', shiftHours:12}, {id:'d', last:'Дельта', first:'Дарина', mid:'Д', fopId:'f2', pointId:'pp', shiftHours:12}],
   posterMap:{'1':'ps', 'p2:1':'pp'}, posterAcc:[{id:'', name:'Sloyka'}, {id:'p2', name:'Pan'}], saPosV:2, poSc:{saScale:100}, saPos:{'ps|2026-12':{at:new Date().toISOString(), n:1, s:1, g:{}, d:{}, w:{'Альфа Анна':[1, 1, ['2026-12-01']]}, spots:['1']}},
   motiv:{set:{pp:{alias:{'власник в.в.':'c'}}}, m:{}} });
  localStorage.setItem(POSTER_KEY, JSON.stringify({accs:[{id:'', tok:'111:aaa'}, {id:'p2', tok:'222:bbb'}]}));
  const ms = (d, t)=>String(new Date(`2026-12-${d}T${t}:00`).getTime()); let id = 0; const tr = (u, n, d, a, z, s=10000)=>({transaction_id:++id, spot_id:1, user_id:u, name:n, date_start:ms(d, a), date_close:ms(d, z), payed_cash:s, payed_card:0, products:[]});
  const T = {'111:aaa':[tr(1,'Альфа Анна','01','09:10','09:12'), tr(1,'Альфа Анна','01','20:00','20:05'), tr(1,'Альфа Анна','02','10:00','10:01'), tr(2,'Бета Борис','02','15:00','15:02'), tr(2,'Бета Борис','02','20:30','20:31'), tr(2,'Бета Борис','03','12:00','12:01'), tr(1,'Альфа Анна','03','13:00','13:01',0)],
   '222:bbb':[tr(3,'Гамма Г.Г.','01','10:00','21:00'), tr(9,'Власник В.В.','02','10:00','21:00'), tr(9,'Власник В.В.','03','10:00','21:00')]};
  const C = {'111:aaa':[['01','09:00','21:00'],['02','09:00','21:00'],['03','08:00',null]], '222:bbb':[['01','09:00','22:00'],['02','09:00','22:00'],['03','09:00','22:00']]};
  window.posterRaw = async (acc, tok, m)=>{ const t = tok; if(m==='access.getSpots') return [{spot_id:1, spot_name:t==='111:aaa'?'Sloyka':'Pan BEERhoff'}]; if(m==='dash.getTransactions') return {count:T[t].length, data:T[t]};
   if(m==='finance.getCashShifts') return C[t].map(([d,a,z])=>({spot_id:1, timestart:Number(ms(d,a)), timeend:z?Number(ms(d,z)):0})); if(m==='dash.getWaitersSales'){ if(window.__deny) throw new Error('method not allowed'); return t==='111:aaa' ? [{user_id:'1', worked_time:1470},{user_id:'2', worked_time:0}] : []; } return []; };
  S.month = '2026-12'; S.tab = 'motiv'; S.mvPt = 'ps'; render(); });
 await p.waitForFunction(()=>S.data.saPos['ps|2026-12'].h && !S.saBusy, null, { timeout:10000 });
 const get = ()=>p.evaluate(()=>{ MV_MEMO.clear(); const r = {}; ['ps','pp'].forEach(q=>mvMonth(ptById(q),'2026-12').rows.forEach(x=>{ r[x.e.id] = [x.c.shifts, x.o.hours, !!(x.o.po&&x.o.po.wt)]; })); r.lost = mvMonth(ptById('pp'),'2026-12').lost; return r; });
 let r = await get(); console.log(JSON.stringify(r));
 ok(r.a[0]===2 && Math.abs(r.a[1]-(12+1+1/60))<.01, 'Альфа: 2 зміни (чек на 0 не рахується), 12:00 + 1:01', r.a);
 ok(r.b[0]===2 && Math.abs(r.b[1]-(6+4+1/60))<.01, 'Бета: 2 дні: 15:00–21:00 і незакрита зміна 08:00–12:01', r.b);
 ok(r.c[0]===1 && r.c[1]===13, 'Гамма: лише власний запис, старий псевдонім не діє', r.c);
 ok(r.lost.join()==='Власник В.В.', 'програма питає, хто під «Власник В.В.»', r.lost);
 ok(await p.locator('text=Скопіювати SQL Poster').count()===0, 'без сервера підказки SQL немає');
 ok(await p.locator('input[data-f=hours].mv-need').count()===0 && (await p.locator('input[data-f=shifts][data-e=a]').getAttribute('placeholder'))==='2', 'поля заповнені сірим, без червоного');
 ok((await p.locator('#mvPoGo').textContent())==='Оновити з Poster', 'кнопка після завантаження знову активна');
 await p.click('#mvPoD summary'); if(process.argv[3]) await p.screenshot({ path:process.argv[3] });
 await p.evaluate(()=>{ S.mvPt = 'pp'; render(); }); await p.selectOption('.mvAl[data-n="Власник В.В."]', 'd'); r = await get();
 ok(r.d && r.d[0]===2 && r.d[1]===26 && !r.lost.length, 'вибраному працівникові — 2 зміни, 26 год', r);
 ok(await p.evaluate(()=>S.data.motiv.set.pp.alias['власник в.в.']==='c' && mvAl(mvSet(ptById('pp')),'2026-11',['Власник В.В.'])['власник в.в.']==='c'), 'листопад не змінився');
 await p.evaluate(()=>{ window.__deny = false; S.mvPt = 'ps'; render(); }); await p.click('#mvPoGo'); await p.waitForFunction(()=>(S.data.saPos['ps|2026-12'].wt||{})['Альфа Анна']); r = await get();
 ok(r.a[1]===24.5 && r.a[2] && !r.b[2] && r.b[1]>10, 'облік часу Poster важливіший, без нього — касові зміни', r);
 await p.fill('input[data-f=hours][data-e=a]', '20:30'); await p.keyboard.press('Tab'); r = await get(); ok(r.a[1]===20.5, 'вписане вручну важливіше', r.a);
 await b.close(); console.log(bad ? 'ПОМИЛОК: '+bad : 'усе OK'); process.exit(bad?1:0); })();
