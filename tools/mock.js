// Мінімальна імітація Supabase (auth, rest, storage) + статичний сайт для тестів.
const http = require('http'), fs = require('fs'), path = require('path'), url = require('url');
const SITE = process.argv[2], PORT = +process.argv[3] || 8787;
const USERS = { 'a@test.ua': { id: '11111111-1111-1111-1111-111111111111', pass: 'secret123' }, 'b@test.ua': { id: '22222222-2222-2222-2222-222222222222', pass: 'secret123' } };
const ACCESS = []; // {owner, member, app}
const can = (id, owner, app) => owner === id || ACCESS.some(a => a.owner === owner && a.member === id && a.app === String(app).split('-')[0]);
const rows = new Map(); // owner|app|key -> row
const objs = new Map(); // bucket/path -> {buf, type, at}
const tokens = new Map();
let failNext = 0, usageFn = true;
const CB = { cfg: null, shift: 'CLOSED', shiftAt: null, err: null, jobs: new Map(), log: [], n: 0 };
const PO = { nosql: false, key: '', toks: {}, n: 0, calls: new Map(), log: [], fake: {
  'access.getSpots': P => /9999/.test(P._tok) ? [{ spot_id: 1, spot_name: 'Sloyka' }] : /8888/.test(P._tok) ? [{ spot_id: 1, spot_name: 'Pan Beerhoff' }] : [{ spot_id: 1, spot_name: 'Pan Beerhoff' }, { spot_id: 2, spot_name: 'Sloyka' }],
  'access.getEmployees': [{ user_id: 5, name: 'Олена' }, { user_id: 6, name: 'Ігор' }],
  'menu.getProducts': [{ product_id: 10, product_name: 'Круасан', category_name: 'Випічка' }, { product_id: 11, product_name: 'Пиво світле', category_name: 'Пиво' }],
  'dash.getTransactions': P => { const all = []; let id = 1; const k = String(P.dateFrom || '20261201').slice(0, 6); const sps = /9999|8888/.test(P._tok) ? [1] : [1, 2], pid = sp => /9999/.test(P._tok) ? 10 : /8888/.test(P._tok) ? 11 : sp === 1 ? 11 : 10; for(let d = 1; d <= 5; d++) for(const sp of sps) for(let i = 0; i < 4; i++)
      all.push({ transaction_id: id++, spot_id: sp, user_id: i % 2 ? 5 : 6, date_close: `${k.slice(0, 4)}-${k.slice(4)}-0${d} 12:00:00`, payed_cash: 5000, payed_card: 5000, products: [{ product_id: pid(sp), num: 2, payed_sum: 10000, product_cost: 6000 }] });
    const pg = +(P.page || 1), pp = +(P.per_page || 1000); return { count: all.length, data: all.slice((pg - 1) * pp, pg * pp) }; },
  'finance.getCashShifts': [], 'storage.getStorages': [], 'storage.getWastes': [],
  // build 301: фінансові транзакції (господарські витрати); суми в копійках, витрати від’ємні
  'finance.getCategories': [{ category_id: 3, category_name: 'Господарські витрати' }, { category_id: 4, category_name: 'Постачання' }, { category_id: 5, category_name: 'Касові зміни' }, { category_id: 6, category_name: 'Перекази' }, { category_id: 7, category_name: 'Реклама' }],
  'finance.getTransactions': P => { const k = String(P.dateFrom || '20261201'), d = `${k.slice(0, 4)}-${k.slice(4, 6)}`; const sl = /9999/.test(P._tok);
    return [{ transaction_id: 1, category_id: 3, type: '0', amount: sl ? '-2000' : '-5000', date: d + '-10 12:00:00', comment: sl ? 'миючі' : 'лампочки' }, { transaction_id: 2, category_id: 4, type: '0', amount: '-259246', date: d + '-09 10:00:00', comment: 'Постачання №410' },
      { transaction_id: 3, category_id: 5, type: '1', amount: '191700', date: d + '-10 22:00:00', comment: 'Закриття готівкової каси' }, { transaction_id: 4, category_id: 6, type: '2', amount: '200000', date: d + '-10 22:05:00' },
      { transaction_id: 5, category_id: 7, type: '0', amount: '-30000', date: d + '-11 09:00:00', comment: 'листівки' }, { transaction_id: 6, category_id: 3, type: '0', amount: '-1000', date: d + '-12 09:00:00', delete: '1' }]; } } };
// build 446: PO.kegPr = {'0.5': 30, …} — ціни модифікаторів за об’ємом для пива «Старе»
// build 442: «Термін КЕГ» (PO.keg = true): дати постачань — від сьогодні; PO.kegOld = true — на сервері старий SQL без методів постачань
{ const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10) + ' 12:00:00', prod = PO.fake['menu.getProducts'];
  const K = [['1', 35, '21', 30], ['2', 25, '21', 30], ['3', 35, '22', 30], ['4', 20, '23', 10], ['5', 60, '21', 50], ['6', 3, '21', 30, '1'], ['7', 80, '22', 30], ['8', 5, '99', 7], ['9', 2, '24', 1], ['10', 4, '50', 500]];
  PO.fake['menu.getProducts'] = () => PO.keg ? [['1', '21', 'Пиво "Старе"'], ['2', '22', 'Сидр "Яблуко"'], ['3', '23', 'Вино "Каберне"']].map(x => ({ product_id: x[0], ingredient_id: x[1], product_name: x[2], type: '3', menu_category_id: x[0] === '3' ? '8' : '7', category_name: x[0] === '3' ? 'Вино' : 'Панська Книга пінних традицій' })).concat({ product_id: '4', ingredient_id: '0', product_name: 'Пиво "Розливне" (техкарта)', type: '2', menu_category_id: '7', category_name: 'Панська Книга пінних традицій', ingredients: [{ ingredient_id: '50', ingredient_name: 'Стакан', ingredient_unit: 'p' }], group_modifications: [{ modifications: [{ type: '10', ingredient_id: '24', name: '1 л' }] }] }).concat(PO.kegPr ? { product_id: '5', ingredient_id: '0', product_name: 'Пиво "Старе" (розлив)', type: '2', spots: [{ spot_id: '1', price: PO.kegBase || '0' }], menu_category_id: '7', category_name: 'Панська Книга пінних традицій', group_modifications: [{ name: 'Об’єм напою', modifications: Object.entries(PO.kegPr).map(([v, x]) => ({ dish_modification_id: 500 + v * 10, type: '10', ingredient_id: '21', name: v + 'л', brutto: v * 1000, price: x })) }] } : []).concat({ product_id: '9', ingredient_id: '99', product_name: 'Круасан', type: '3', menu_category_id: '1', category_name: 'Випічка' }) : prod;
  PO.fake['menu.getCategories'] = () => [{ category_id: '7', category_name: 'Панська Книга пінних традицій', parent_category: '0' }, { category_id: '8', category_name: 'Вино', parent_category: '7' }, { category_id: '1', category_name: 'Випічка', parent_category: '0' }];
  PO.fake['storage.getSupplies'] = () => K.map(x => ({ supply_id: x[0], date: day(x[1]), supply_sum: x[2] === '24' ? '235500' : '100', supplier_name: 'Постачальник', delete: x[4] || '0' }));
  PO.fake['storage.getSupply'] = P => { const x = K.find(y => y[0] === String(P.supply_id)); return { supply_id: x[0], ingredients: [{ ingredient_id: x[2], supply_ingredient_num: x[3] + '.0000000', ingredient_unit: x[2] === '50' ? 'p' : 'l', type: +x[2] >= 50 && x[2] !== '99' || x[2] === '24' ? 10 : 1, ...(x[2] === '24' ? { ingredient_name: 'Пиво "Розливне" (сировина)', supply_ingredient_sum: '2355.00' } : {}) }], ...(x[2] === '24' ? { supply_sum: '2355.00' } : {}) }; };
  PO.fake['storage.getStorageLeftovers'] = () => [['21', 40], ['22', 30], ['23', 10], ['99', 5], ['24', 45], ['50', 300]].map(x => ({ prime_cost: x[0] === '24' ? 4710 : 0, ingredient_id: x[0], ingredient_left: x[1] + '.00000', ingredient_unit: 'l' })); }
// build 496: «Переоблік» (PO.inv = true, разом з PO.keg): два склади, залишки за складом, нульові товари лише з zero_leftovers
{ const st0 = PO.fake['storage.getStorages'], lf0 = PO.fake['storage.getStorageLeftovers']; PO.fake['storage.getStorages'] = P => PO.inv ? [{ storage_id: '1', storage_name: 'акциз В.В.', delete: '0' }, { storage_id: '2', storage_name: 'А.І.', delete: '0' }, { storage_id: '9', storage_name: 'Старий', delete: '1' }] : typeof st0 === 'function' ? st0(P) : st0;
  const I = [['24', 'Пиво "Розливне" (сировина)', 'l', '1', 45], ['23', 'Вино "Каберне"', 'l', '1', 10], ['99', 'Круасан', 'p', '2', 5], ['50', 'Стакан', 'p', '2', 300], ['60', 'Сир косичка', 'kg', '2', 1.5], ['61', 'Чіпси', 'p', '', 0]];
  PO.fake['storage.getStorageLeftovers'] = P => !PO.inv ? lf0(P) : I.filter(x => P.storage_id ? x[3] === String(P.storage_id) : true).map(x => ({ ingredient_id: x[0], ingredient_name: x[1], ingredient_unit: x[2], ingredient_left: String(x[4] * 7), storage_ingredient_left: P.storage_id ? String(x[4]) : undefined, hidden: '0' })); }
const NP = { key: false, sent: null, n: 0, fake: [{ c: 11, s: 'Відправлення отримано. Грошовий переказ видано одержувачу', cod: 1200, gmd: '05.12.2026 15:10:00', rd: '04.12.2026 12:00:00' }, { c: 7, s: 'Прибув у відділення', ap: 530, sd: '07-12-2026 13:00:00' }, { c: 9, s: 'Відправлення отримано', rd: '03.12.2026 11:00:00' }, { c: 103, s: 'Відмова одержувача', ur: 'Відмова від отримання' }] };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(uid){ return b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: uid, exp: Math.floor(Date.now()/1000) + 3600, role: 'authenticated' }) + '.sig'; }
function session(u, email){ const t = jwt(u.id) + Math.random().toString(36).slice(2, 6); tokens.set(t, u.id); const r = 'r' + Math.random().toString(36).slice(2); tokens.set(r, u.id);
  return { access_token: t, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now()/1000) + 3600, refresh_token: r, user: { id: u.id, email, aud: 'authenticated', role: 'authenticated' } }; }
function body(req){ return new Promise(res => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => res(Buffer.concat(c))); }); }
function send(res, code, obj, type){ res.writeHead(code, { 'Content-Type': type || 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }); res.end(obj == null ? '' : Buffer.isBuffer(obj) ? obj : typeof obj === 'string' ? obj : JSON.stringify(obj)); }
function who(req){ const a = (req.headers.authorization || '').replace(/^Bearer /, ''); return tokens.get(a) || null; }
function parseIn(v){ const m = /^in\.\((.*)\)$/.exec(v); return m ? m[1].split(',').map(x => x.replace(/^"|"$/g, '')) : null; }
http.createServer(async (req, res) => {
  const u = url.parse(req.url, true), p = decodeURIComponent(u.pathname);
  if(req.method === 'OPTIONS') return send(res, 204, null);
  if(p === '/__state'){ return send(res, 200, { rows: [...rows.values()].map(r => ({ key: r.key, app: r.app, hash: r.hash, ts: r.ts, len: r.body.length })), objs: [...objs.keys()] }); }
  if(p === '/__body'){ const r = rows.get(u.query.k); return send(res, 200, r ? r.body : 'null'); }
  if(p === '/__cblog') return send(res, 200, CB.log);
  if(p === '/__nplog') return send(res, 200, NP.log || []);
  if(p === '/__prlog') return send(res, 200, (global.PR && PR.log) || []);
  if(p === '/__chat'){ global.CH = global.CH || { out: [], n: 900, fail: false, read: 0 }; if(u.query.fail != null) CH.fail = u.query.fail === '1'; return send(res, 200, CH); }
  if(p === '/__cbauto'){ const id = '4a1b2c3d-0000-4000-8000-' + String(Date.now()).slice(-12); CB.jobs.set(id, { id, kind: 'sell', ref: u.query.ref, auto: true, st: 'new', at: new Date().toISOString(), payload: { goods: [{ good: { code: 'A1', name: 'Товар', price: 10000 }, quantity: 1000 }], payments: [{ type: 'CASHLESS', value: 10000, label: 'Післяплата Нова пошта' }] } }); return send(res, 200, { id }); }
  if(p === '/__usage'){ usageFn = u.query.on !== '0'; return send(res, 200, { ok: 1 }); }
  if(p === '/__po' && req.method === 'POST'){ Object.assign(PO, JSON.parse(await body(req))); return send(res, 200, { ok: true, log: PO.log, kegBase: PO.kegBase || '0' }); }
  if(p === '/__promsync' && req.method === 'POST'){ global.PS = Object.assign(global.PS || { nosql: true, log: [] }, JSON.parse(await body(req))); return send(res, 200, { ok: 1, log: PS.log }); }
  if(p === '/__rzfile' && req.method === 'POST'){ global.RF = Object.assign(global.RF || { nosql: true, log: [] }, JSON.parse(await body(req))); return send(res, 200, { ok: 1, log: RF.log }); }
  if(p === '/__feed' && req.method === 'POST'){ global.FD = global.FD || { nosql: true, L: [], cards: {} }; Object.assign(FD.cards, JSON.parse(await body(req))); return send(res, 200, { ok: 1 }); }
  if(p === '/__seed' && req.method === 'POST'){ const arr = JSON.parse(await body(req)); arr.forEach(r => rows.set(r.owner + '|' + r.app + '|' + r.key, Object.assign({ ts: Date.now(), dev: 'seed' }, r))); return send(res, 200, { ok: arr.length }); }
  if(p === '/__fail'){ failNext = +u.query.n || 1; return send(res, 200, { ok: 1 }); }
  if(p.startsWith('/sb/')){
    const raw = await body(req);
    if((p.startsWith('/sb/rest') || p.startsWith('/sb/storage')) && failNext > 0){ failNext--; req.socket.destroy(); return; }
    if(p === '/sb/auth/v1/token'){ const j = JSON.parse(raw || '{}');
      if(u.query.grant_type === 'password'){ const x = USERS[j.email]; if(!x || x.pass !== j.password) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' }); return send(res, 200, session(x, j.email)); }
      if(u.query.grant_type === 'refresh_token'){ const id = tokens.get(j.refresh_token); if(!id) return send(res, 400, { error: 'invalid_grant' }); const em = Object.keys(USERS).find(k => USERS[k].id === id); return send(res, 200, session(USERS[em], em)); } }
    if(p === '/sb/auth/v1/user'){ const id = who(req); if(!id) return send(res, 401, { msg: 'invalid JWT' }); const em = Object.keys(USERS).find(k => USERS[k].id === id);
      if(req.method === 'PUT'){ const j = JSON.parse(raw || '{}'); if(j.password) USERS[em].pass = j.password; }
      return send(res, 200, { id, email: em, aud: 'authenticated', role: 'authenticated' }); }
    if(p === '/sb/auth/v1/logout') return send(res, 204, null);
    if(p === '/sb/auth/v1/recover') return send(res, 200, {});
    if(p === '/sb/rest/v1/zv_pan_link'){ const id = who(req); global.PANL = global.PANL || new Map(); const v = PANL.get(id); return send(res, 200, v ? [v] : []); }
    if(p === '/sb/rest/v1/zv_access'){ const id = who(req); const m = (u.query.member || '').replace(/^eq\./, ''); return send(res, 200, ACCESS.filter(a => (a.member === id || a.owner === id) && (!m || a.member === m)).map(a => ({ owner: a.owner, app: a.app }))); }
    if(p.startsWith('/sb/rest/v1/rpc/')){ const id = who(req); const fn = p.slice(16); const j = JSON.parse(raw || '{}');
      if(fn.startsWith('zv_pan_')){ // посилання «Pan BEERhoff» (tools/supabase-pan.sql, build 243)
        global.PANL = global.PANL || new Map(); const byTok = t => [...PANL.entries()].find(([, v]) => v.token === t && String(t).length >= 40);
        if(fn === 'zv_pan_make'){ if(!id) return send(res, 401, { message: 'not authenticated' }); const t = (require('crypto').randomUUID() + require('crypto').randomUUID()).replace(/-/g, ''); PANL.set(id, { token: t, created_at: new Date().toISOString() }); return send(res, 200, JSON.stringify(t), 'application/json'); }
        if(fn === 'zv_pan_off'){ PANL.delete(id); return send(res, 204, null); }
        const L = byTok(j.p_token);
        if(fn === 'zv_pan_rows'){ if(!L) return send(res, 400, { message: 'bad link' }); return send(res, 200, [...rows.values()].filter(r => r.owner === L[0] && r.app === 'pan' && (!j.p_keys || j.p_keys.includes(r.key))).map(r => ({ key: r.key, body: j.p_body ? r.body : null, hash: r.hash, ts: r.ts }))); }
        if(fn === 'zv_pan_put'){ if(!L) return send(res, 400, { message: 'bad link' }); if(j.p_key !== 'Pan BEERhoff/робоче.json') return send(res, 400, { message: 'read only' });
          rows.set(L[0] + '|pan|' + j.p_key, { owner: L[0], app: 'pan', key: j.p_key, body: j.p_body, hash: j.p_hash, ts: j.p_ts, dev: j.p_dev, updated_at: new Date().toISOString() }); return send(res, 204, null); }
      }
      if(fn === 'zv_grant'){ const em = Object.keys(USERS).find(k => k === j.p_email.toLowerCase()); if(!em) return send(res, 400, { message: 'user not found' }); if(!ACCESS.some(a => a.owner === id && a.member === USERS[em].id && a.app === j.p_app)) ACCESS.push({ owner: id, member: USERS[em].id, app: j.p_app }); return send(res, 204, null); }
      if(fn === 'zv_revoke'){ for(let i = ACCESS.length - 1; i >= 0; i--) if(ACCESS[i].owner === id && ACCESS[i].member === j.p_member && ACCESS[i].app === j.p_app) ACCESS.splice(i, 1); return send(res, 204, null); }
      if(fn === 'zv_usage'){ if(!usageFn) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.zv_usage without parameters in the schema cache' });
        if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'no access' });
        const mine = [...rows.values()].filter(r => r.owner === id).reduce((a, r) => a + Buffer.byteLength(r.body), 0), sz = pre => [...objs.entries()].filter(([k]) => k.startsWith('zvitnist/' + id + '/') && k.split('/')[3] && k.split('/')[3].startsWith(pre)).reduce((a, [, v]) => a + v.buf.length, 0);
        return send(res, 200, { db: 30 * 1024 * 1024 + mine, storage: [...objs.values()].reduce((a, v) => a + v.buf.length, 0) + 7 * 1024 * 1024, files: objs.size, my_data: mine, my_scans: sz('scans'), my_backup: sz('backup') }); }
      if(fn.startsWith('zv_tg_')){ // Telegram (tools/supabase-telegram.sql, build 435): TG.nosql — SQL ще не запущено; Start у боті — /__tg?start
        global.TG = global.TG || { nosql: true, log: [] }; if(TG.nosql){ TG.nosql = false; return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); }
        TG.log.push([fn, j]); if(![...rows.values()].some(r => r.owner === id && r.app === 'zv')) return send(res, 400, { message: 'Підсумок у Telegram налаштовує лише власник даних' });
        if(fn === 'zv_tg_key'){ if(!j.p_token) TG.v = null; else if(!/^\d{5,15}:[\w-]{30,60}$/.test(j.p_token)) return send(res, 400, { message: 'Це не схоже на токен бота.' }); else TG.v = { bot: 'test_bot', code: 'abc123', at: '08:30', wd: false, on: true }; }
        if(fn === 'zv_tg_link' && TG.v){ TG.tries = (TG.tries || 0) + 1; if(TG.tries > 1) Object.assign(TG.v, { chat: true, who: 'Тест', code: null, err: null }); else TG.v.err = 'Бот ще не отримав команду Start'; }
        if(fn === 'zv_tg_set') Object.assign(TG.v, Object.assign({ at: j.p_at, wd: j.p_wd, on: j.p_on }, j.p_eve ? { eve_at: j.p_eve, eve_on: j.p_eon } : null)); if(fn === 'zv_tg_test') TG.v.ok_at = '2026-12-22T19:00';
        if(fn === 'zv_tg_state') return send(res, 200, Object.assign({ v: TG.ver || 3, eve_at: '21:30', eve_on: true, key: !!TG.v, at: '08:30', wd: false, on: true, chat: false, pending: false, cron: true }, TG.v || {}));
        if(fn === 'zv_tg_take'){ let L = []; try { L = JSON.parse(require('fs').readFileSync('/tmp/mock-tg-acts.json', 'utf8')); require('fs').unlinkSync('/tmp/mock-tg-acts.json'); } catch(e){} require('fs').writeFileSync('/tmp/mock-tg.json', JSON.stringify(TG.log)); return send(res, 200, { rows: L }); } // натиснуті кнопки (build 492) — з файлу
        require('fs').writeFileSync('/tmp/mock-tg.json', JSON.stringify(TG.log)); return send(res, 200, { ok: true }); }
      if(fn.startsWith('zv_po_')){ // Poster через сервер (tools/supabase-poster.sql, build 297): PO.nosql — SQL ще не запущено; PO.fake[method] — відповідь Poster
        if(PO.nosql) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn });
        if(fn === 'zv_po_price'){ // build 447: PO.pxOld — старий SQL, PO.pxDeny — ключ без права, PO.pxSkip — Poster прийняв, але не змінив, PO.pxForm — єдиний вигляд запиту, який приймається (a, b, s, q, p), інші дають код 32; '' — усі; 'pi' — modificator_id ігнорується; PO.pxCent — ціна в копійках
          if(PO.pxOld) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); if(!rows.size || ![...rows.values()].some(r => r.owner === id && r.app === 'zv')) return send(res, 400, { message: 'no access' });
          { const B = j.p_body, q = j.p_params || {}, m0 = (B.modifications || [])[0]; const form = q['modifications[0][id]'] ? 'q' : B.modificator_id !== undefined ? 'p' : B.product_id ? (m0.spot_id ? 'b' : 'a') : typeof m0.id === 'string' ? 's' : 'old'; const F0 = PO.pxForm || '';
            PO.log.push({ m: 'price', form, B, q, tok: j.p_token }); let ls = form === 'q' ? Object.keys(q).filter(x => /\[id\]$/.test(x)).map(x => ({ id: q[x], price: q[x.replace('[id]', '[price]')] })) : form === 'p' ? [{ id: B.modificator_id, price: B.price }] : B.modifications;
            const known = ls.every(x => +x.id === 0 && form === 'p' || Object.keys(PO.kegPr).some(v => 500 + v * 10 === +x.id)); let bad = F0 && F0[0] !== form || (!known && F0 !== 'pi'); if(!PO.pxDeny && !PO.pxSkip && !bad && F0 !== 'pi') ls.forEach(x => Object.keys(PO.kegPr).forEach(v => { if(500 + v * 10 === +x.id) PO.kegPr[v] = PO.pxCent ? x.price / 100 : +x.price; })); if(F0 === 'pi' && form === 'p') PO.kegBase = String(B.price * 100);
            const ans = PO.pxDeny ? undefined : bad ? { __err: 32 } : { success: 1 }; PO.fake['menu.updateProductPrice'] = () => ans; }
          const cid = ++PO.n; PO.calls.set(cid, { m: 'menu.updateProductPrice', P: {} }); return send(res, 200, { id: cid }); }
        const ow = j.p_owner; if(fn !== 'zv_po_key' && !can(id, ow, 'zv')) return send(res, 400, { message: 'no access' });
        if(fn === 'zv_po_state') return send(res, 200, { key: !!PO.key });
        if(fn === 'zv_po_key'){ PO.key = j.p_token || ''; return send(res, 200, { ok: true }); }
        if(fn === 'zv_po_ask'){ if(PO.kegOld && /menu.getCategories|storage.get(Suppl|StorageL)/.test(j.p_method)) return send(res, 400, { message: 'method not allowed' }); if(j.p_token && id === ow) PO.key = j.p_token; if(!PO.key) return send(res, 200, { nokey: true });
          const acc = j.p_acc || ''; if(j.p_token && id === ow) PO.toks[acc] = j.p_token; const tk = j.p_token || PO.toks[acc] || PO.key;
          PO.log.push({ m: j.p_method, P: j.p_params, acc }); const cid = ++PO.n; PO.calls.set(cid, { m: j.p_method, P: Object.assign({}, j.p_params || {}, { _tok: tk }) }); return send(res, 200, { id: cid }); }
        if(fn === 'zv_po_cached'){ // build 304: відповідь розкладу (PO.cache = true — розклад уже приніс дані)
          const acc = j.p_acc || ''; PO.log.push({ m: 'cached:' + j.p_method, P: j.p_params, acc }); if(!PO.cache) return send(res, 200, {});
          const f = PO.fake[j.p_method]; const r = typeof f === 'function' ? f(Object.assign({}, j.p_params || {}, { _tok: PO.toks[acc] || PO.key || '' })) : f;
          return send(res, 200, r === undefined ? {} : { res: JSON.stringify({ response: r }), at: new Date().toISOString() }); }
        if(fn === 'zv_po_res') return send(res, 200, (j.p_ids || []).map(i => { const c = PO.calls.get(i); if(!c) return null; const f = PO.fake[c.m]; const r = typeof f === 'function' ? f(c.P) : f;
          return r === undefined ? { id: i, st: 'error', err: 'HTTP 404' } : { id: i, st: 'done', res: JSON.stringify(r && r.__err ? { error: r.__err } : { response: r }), err: null }; }).filter(Boolean));
      }
      if(fn.startsWith('zv_mk_')){ // build 454: «Націнка» — справжній SQL у тестовому PostgreSQL (tools/pgsim.js); PO.mk = true — SQL запущено
        if(!PO.mk) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn });
        const G = require('./pgsim.js'); if(PO.goods){ G.P.goods = PO.goods; delete PO.goods; }
        if(!PO.mkReady){ PO.mkReady = true; G.setup(); G.psql(Object.entries(USERS).map(([e, x]) => `insert into auth.users values('${x.id}', '${e}');`).join('')); }
        G.psql(`truncate zv_pan_link, zv_access; ` + [...(global.PANL || new Map()).entries()].map(([o, v]) => `insert into zv_pan_link(owner, token) values('${o}', '${v.token}');`).join('') + ACCESS.map(a => `insert into zv_access values('${a.owner}', '${a.member}', '${a.app}');`).join('')
          + [...rows.values()].filter(r => r.app === 'pan' || r.app === 'zv').map(r => `insert into zv_data(owner, app, key, body) values('${r.owner}', '${r.app}', ${G.lit(r.key)}, ${r.app === 'pan' ? G.lit(r.body) : "'{}'"}) on conflict (owner, app, key) do update set body = excluded.body;`).join('')
          + (PO.mkSeed ? PO.mkSeed : '')); PO.mkSeed = '';
        PO.log.push({ m: fn, j }); G.pump(); try { return send(res, 200, JSON.stringify(G.rpc(fn, j, id)), 'application/json'); } catch(e){ return send(res, 400, { message: e.message }); } }
      if(fn === 'zv_kf_get'){ // build 455: знімок сервера (tools/supabase-kegfeed.sql), спрощено; PO.kegFeed = час знімка (ISO) — SQL запущено, PO.kegFeedPx — ціну змінили після збору
        if(!PO.kegFeed) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn });
        const lk = j.p_token ? [...(global.PANL || new Map()).entries()].find(([, v]) => v.token === j.p_token) : null; if(j.p_token ? !lk : !id || !can(id, j.p_owner, 'pan')) return send(res, 400, { message: j.p_token ? 'bad link' : 'no access' });
        const F = PO.fake, sig = s => '#' + Math.round((Number(s) || 0) * 100) % 9973, sups = F['storage.getSupplies']().filter(x => x.delete !== '1'), at = PO.kegFeed; PO.log.push({ m: fn, j });
        const lines = x => F['storage.getSupply']({ supply_id: x.supply_id }).ingredients.map(({ supply_ingredient_sum, ...y }) => ({ ...y, supply_ingredient_num: +y.supply_ingredient_num * (supply_ingredient_sum ? 50 : 1) }));
        return send(res, 200, { v: 1, err: null, busy: false, accs: [{ acc: '', at, px: !!PO.kegFeedPx, data: at > ((j.p_since || {})[''] || '') ? { prods: F['menu.getProducts'](), cats: F['menu.getCategories'](), left: F['storage.getStorageLeftovers']().map(x => ({ ingredient_id: x.ingredient_id, ingredient_left: x.ingredient_left })), sups: sups.map(x => ({ supply_id: x.supply_id, date: x.date, sig: sig(x.supply_sum) })), det: Object.fromEntries(sups.map(x => [x.supply_id, lines(x)])) } : null }] }); }
      if(fn.startsWith('zv_keg_')){ // build 452: знижка від продавця (tools/supabase-keg.sql), спрощено; PO.kegSaleSql = true — SQL запущено, PO.kegSkip — Poster не змінив ціну
        if(!PO.kegSaleSql) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn });
        global.KS = global.KS || { ok: null, form: null, L: [] };
        if(fn === 'zv_keg_sync'){ if(![...rows.values()].some(r => r.owner === id && r.app === 'zv')) return send(res, 400, { message: 'no access' }); if(j.p_items){ KS.ok = j.p_items; KS.form = j.p_form; }
          return send(res, 200, { ok: true, ...(PO.kegV1 ? {} : { v: 2 }), items: KS.ok, sales: KS.L.filter(x => x.go).map(x => ({ i: x.i, n: x.n, who: x.who, at: x.at, st: x.st, cur: x.cur, goal: x.goal, err: x.err })).reverse() }); }
        const lk = j.p_token ? [...(global.PANL || new Map()).entries()].find(([, v]) => v.token === j.p_token) : null; if(j.p_token ? !lk : !id || !can(id, j.p_owner, 'pan')) return send(res, 400, { message: j.p_token ? 'bad link' : 'no access' });
        const day = new Date().toISOString().slice(0, 10), ok = KS.form ? (KS.ok || []).filter(x => x.from <= day) : []; PO.log.push({ m: fn, j });
        if(fn === 'zv_keg_list') return send(res, 200, ok.map(x => x.i));
        const price = x => Object.fromEntries(Object.entries(x.m).map(([v, m]) => [v, PO.kegPr[Object.keys(PO.kegPr).find(k => 500 + k * 10 === +m)]]));
        if(fn === 'zv_keg_start'){ const x = ok.find(y => y.i === j.p_item); if(!x) return send(res, 200, { err: 'Для цього напою знижка зараз не дозволена.' }); KS.L.push({ id: KS.L.length + 1, x, i: x.i, n: x.n, who: j.p_token ? 'продавець (за посиланням)' : id === j.p_owner ? 'власник' : 'b@test.ua', st: 'read' }); return send(res, 200, { id: KS.L.length, st: 'read' }); }
        const S1 = KS.L[j.p_id - 1], out = () => send(res, 200, { id: S1.id, st: S1.st, n: S1.n, cur: S1.cur, goal: S1.goal, chg: S1.chg, err: S1.err });
        if(S1.st === 'read'){ S1.cur = price(S1.x); S1.goal = Object.fromEntries(Object.keys(S1.x.r).map(v => [v, S1.x.r[v] - 20 * v])); S1.chg = Object.keys(S1.cur).filter(v => S1.cur[v] !== S1.goal[v]); if(S1.chg.some(v => S1.cur[v] !== S1.x.r[v])){ S1.st = 'error'; S1.err = 'Ціна в Poster інша, ніж звичайна на сторінці. Її має перевірити власник.'; } else S1.st = S1.chg.length ? 'ready' : 'done'; }
        else if(S1.st === 'ready' && j.p_go){ S1.go = true; S1.at = new Date().toISOString(); S1.st = 'sent'; if(!PO.kegSkip) S1.chg.forEach(v => { PO.kegPr[Object.keys(PO.kegPr).find(k => 500 + k * 10 === +S1.x.m[v])] = S1.goal[v]; }); }
        else if(S1.st === 'sent'){ S1.cur = price(S1.x); S1.st = S1.chg.every(v => S1.cur[v] === S1.goal[v]) ? 'done' : 'error'; if(S1.st === 'error') S1.err = 'Ціна в касі не змінилася або змінилася не повністю.'; }
        return out(); }
      if(fn.startsWith('zv_np_')){ // Нова пошта (tools/supabase-np.sql): спрощена імітація
        if(fn === 'zv_np_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Ключ може зберегти лише власник даних' }); NP.key = !!(j.p_key || '').trim(); return send(res, 200, { ok: true, sent: 0 }); }
        // створення ТТН (zv_np_ask/res/snd/pdf/mkt): імітація відповідей НП
        if(fn === 'zv_np_snd'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'no access' }); NP.snd = j.p_snd; return send(res, 200, { ok: true }); }
        if(fn === 'zv_np_pdf'){ if(!NP.key || ![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Лише власник ключа' }); return send(res, 200, { url: 'https://my.novaposhta.ua/orders/printMarking100x100/orders[]/' + j.p_refs.join('/') + '/type/pdf/apiKey/KEY' }); }
        { const ow = j.p_owner; if(['zv_np_ask', 'zv_np_res', 'zv_np_snd_get', 'zv_np_mkt'].includes(fn) && !can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
          NP.calls = NP.calls || new Map(); NP.cid = NP.cid || 0; NP.log = NP.log || [];
          const madeKey = ow + '|z9119-np|НП/створені';
          const made = () => { const r = rows.get(madeKey); return r ? JSON.parse(r.body).items : {}; };
          const setMade = (ref, v) => { const it = made(); if(v === null) delete it[ref]; else it[ref] = Object.assign(it[ref] || {}, v); const b = JSON.stringify({ type: 'z9119-np-made', ts: Date.now(), items: it }); rows.set(madeKey, { owner: ow, app: 'z9119-np', key: 'НП/створені', body: b, hash: 'm' + Date.now() + Math.random(), ts: Date.now(), dev: 'Нова пошта' }); };
          if(fn === 'zv_np_snd_get') return send(res, 200, { key: NP.key, snd: NP.snd || null });
          if(fn === 'zv_np_mkt'){ setMade(j.p_ref, { mkt: { src: j.p_src, st: 'done', at: '2026-12-07T20:00' } }); NP.log.push({ mkt: j.p_src, id: j.p_id, ttn: j.p_ttn }); return send(res, 200, { id: ++NP.cid }); }
          if(fn === 'zv_np_ask'){ if(!NP.key) return send(res, 200, { nokey: true }); const m = j.p_method, P = j.p_props || {}; NP.log.push({ m, P, ref: j.p_ref });
            if(m === 'InternetDocument.save'){ const it = made()[j.p_ref]; if(it && it.ttn && !it.del) return send(res, 200, { dup: it }); }
            let st = 'done', r = null, err = null;
            const C = [{ Ref: 'c-kyiv', Description: 'Київ', AreaDescription: 'Київська', SettlementTypeDescription: 'місто' }, { Ref: 'c-kyivets', Description: 'Київець', AreaDescription: 'Львівська', SettlementTypeDescription: 'село' }, { Ref: 'c-lviv', Description: 'Львів', AreaDescription: 'Львівська', SettlementTypeDescription: 'місто' }];
            const W = [{ Ref: 'w1', Number: '1', ShortAddress: 'Київ, вул. Пирогівський шлях, 135', CategoryOfWarehouse: 'Branch', CityRef: 'c-kyiv' }, { Ref: 'w5', Number: '5', ShortAddress: 'Київ, вул. Федорова, 32', CategoryOfWarehouse: 'Branch', CityRef: 'c-kyiv' },
              { Ref: 'p34501', Number: '34501', ShortAddress: 'Київ, вул. Хрещатик, 1 (АТБ)', CategoryOfWarehouse: 'Postomat', CityRef: 'c-kyiv' }, { Ref: 'wl3', Number: '3', ShortAddress: 'Львів, вул. Городоцька, 1', CategoryOfWarehouse: 'Branch', CityRef: 'c-lviv' }];
            if(m === 'Address.getCities') r = { data: P.Ref ? C.filter(c => c.Ref === P.Ref) : C.filter(c => c.Description.toLowerCase().startsWith(String(P.FindByString || '').toLowerCase())) };
            else if(m === 'Address.getWarehouses') r = { data: P.Ref ? W.filter(w => w.Ref === P.Ref) : W.filter(w => w.CityRef === P.CityRef && (!P.FindByString || (w.ShortAddress + w.Number).toLowerCase().includes(String(P.FindByString).toLowerCase()))) };
            else if(m === 'Counterparty.getCounterparties') r = { data: [{ Ref: 'snd1', Description: 'Коробка Андрій Іванович', City: 'c-kyiv', EDRPOU: '' }] };
            else if(m === 'Counterparty.getCounterpartyContactPersons') r = { data: [{ Ref: 'ct1', Description: 'Коробка Андрій Іванович', Phones: '380501112233' }] };
            else if(m === 'Counterparty.save'){ if(P.CounterpartyProperty !== 'Recipient' || P.CounterpartyType !== 'PrivatePerson') return send(res, 400, { message: 'only private recipient' });
              if(!/^[А-ЯІЇЄҐа-яіїєґ'’ -]+$/.test(P.LastName + P.FirstName)){ st = 'error'; err = 'FirstName/LastName must be in Ukrainian'; } else r = { data: [{ Ref: 'rec1', ContactPerson: { data: [{ Ref: 'rc' + (NP.cid + 1) }] } }] }; }
            else if(m === 'InternetDocument.save'){ const need = ['PayerType', 'PaymentMethod', 'DateTime', 'CargoType', 'Weight', 'ServiceType', 'Cost', 'CitySender', 'Sender', 'SenderAddress', 'ContactSender', 'SendersPhone', 'CityRecipient', 'Recipient', 'RecipientAddress', 'ContactRecipient', 'RecipientsPhone'].filter(k => !P[k]);
              if(need.length){ st = 'error'; err = 'missing ' + need.join(','); } else { NP.ttnN = (NP.ttnN || 0) + 1; const ttn = '2045100000000' + NP.ttnN; r = { data: [{ Ref: 'doc' + NP.ttnN, IntDocNumber: ttn, CostOnSite: 80, EstimatedDeliveryDate: '09.12.2026' }] };
                setMade(j.p_ref, null); setMade(j.p_ref, Object.assign({ ttn, doc: 'doc' + NP.ttnN, cost: '80', est: '09.12.2026', at: '2026-12-07T20:00' }, P._mkt ? { mkt: { src: P._mkt.src, st: 'wait', at: '2026-12-07T20:00' } } : {})); } }
            else if(m === 'InternetDocument.delete'){ r = { data: [{ Ref: P.DocumentRefs }] }; setMade(j.p_ref, { del: 1 }); }
            else if(m.startsWith('print:')) r = { html: '<html><head><title>Наклейка</title></head><body><h1>ТТН ' + (P.refs || []).join(',') + '</h1></body></html>' };
            else return send(res, 400, { message: 'method not allowed' });
            const cid = ++NP.cid; NP.calls.set(cid, { st, res: r, err, at: Date.now() }); return send(res, 200, { id: cid }); }
          if(fn === 'zv_np_res') return send(res, 200, (j.p_ids || []).map(i => { const c = NP.calls.get(i); if(!c) return null; const ready = Date.now() - c.at > 700; return { id: i, st: ready ? c.st : 'sent', res: ready ? c.res : null, err: ready ? c.err : null }; }).filter(Boolean)); }
        if(p === '/__nplog') return send(res, 200, NP.log || []);
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        if(fn === 'zv_np_state') return send(res, 200, { key: NP.key, cron: true, sent_at: NP.sent, sent_n: NP.n, ok_at: NP.sent, err: null, pending: 0 });
        if(fn === 'zv_np_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_np_refresh'){ if(!NP.key) return send(res, 200, { key: false, got: 0 });
          const items = {}; let k = 0; const today = new Date().toISOString().slice(0, 10);
          for(const r of rows.values()){ if(r.owner !== ow || r.app !== 'z9119') continue; let B; try { B = JSON.parse(r.body); } catch(e){ continue; }
            [...(B.orders || []), ...(B.n9orders || [])].forEach(o => { const t = String(o.ttn || '').replace(/\D/g, ''); if(t.length < 11) return; const v = NP.fake[k++ % NP.fake.length]; items[t] = Object.assign({ ds: today + ' 10:00:00', city: 'Київ', wh: 'Відділення №1' }, v); }); }
          const body = JSON.stringify({ type: 'z9119-np', ts: Date.now(), at: new Date().toISOString().slice(0, 19), err: null, items });
          rows.set(ow + '|z9119-np|НП/статуси', { owner: ow, app: 'z9119-np', key: 'НП/статуси', body, hash: 'np' + body.length + Object.keys(items).join('').length + JSON.stringify(items).length, ts: Date.now(), dev: 'Нова пошта' });
          NP.sent = new Date().toISOString(); NP.n = Object.keys(items).length; return send(res, 200, { key: true, got: 0, sent: NP.n, pending: 1 }); } }
      if(fn.startsWith('zv_prom_')){ // Prom (tools/supabase-prom.sql): спрощена імітація; рядок z9119-prom тест кладе через /__seed
        global.PR = global.PR || { key: false, start: null };
        if(fn === 'zv_prom_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Токен може зберегти лише власник даних' }); if(j.p_token !== null) PR.key = !!(j.p_token || '').trim(); if(j.p_start) PR.start = j.p_start; return send(res, 200, { ok: true, sent: PR.key ? 1 : 0 }); }
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        // build 51: зміна статусу в Prom; відповідь «done» одразу, крім замовлення 999 (помилка); рядок 'Prom/замовлення' отримує новий st
        PR.jobs = PR.jobs || []; PR.log = PR.log || [];
        if(fn === 'zv_prom_status'){ if(!PR.key) return send(res, 200, { nokey: true }); if(PR.old && /^custom-/.test(j.p_status)) return send(res, 400, { message: 'bad args' }); const jb = { id: PR.jobs.length + 1, oid: +j.p_id, ref: j.p_ref, status: j.p_status, st: +j.p_id === 999 ? 'error' : 'done', err: +j.p_id === 999 ? 'Order status cannot be changed' : null, at: new Date().toISOString() };
          PR.jobs.push(jb); PR.log.push({ id: j.p_id, status: j.p_status, reason: j.p_reason, text: j.p_text });
          const rk = ow + '|z9119-prom|Prom/замовлення', r = rows.get(rk); if(r && jb.st === 'done'){ const B = JSON.parse(r.body); if(B.items[j.p_id]){ B.items[j.p_id].st = j.p_status; delete B.items[j.p_id].stn; if(/^custom-/.test(j.p_status) && j.p_text) B.items[j.p_id].stn = j.p_text; r.body = JSON.stringify(B); r.hash = 'pr' + Date.now(); r.ts = Date.now(); } }
          return send(res, 200, { id: jb.id }); }
        if(fn === 'zv_prom_status_res') return send(res, 200, PR.jobs.filter(x => !j.p_ids || j.p_ids.includes(x.id)));
        if(fn === 'zv_prom_state') return send(res, 200, { v: 4, key: PR.key, start: PR.start, cron: true, sent_at: PR.sent || null, ok_at: PR.sent || null, ok_n: 2, err: null, pending: 0 });
        if(fn === 'zv_prom_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_prom_refresh'){ if(!PR.key) return send(res, 200, { key: false, got: 0 }); PR.sent = new Date().toISOString(); return send(res, 200, { key: true, got: 0, sent: 1, pending: 0 }); } }
      if(fn.startsWith('zv_bank_')){ // банки API (tools/supabase-bank.sql): рядок zv-bank 'Банк/Приват' сервер «пише» при refresh
        global.BK = global.BK || { keys: {}, sent: null };
        if(fn === 'zv_bank_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Токен може зберегти лише власник даних' }); if(j.p_token === '') delete BK.keys[j.p_fop]; else BK.keys[j.p_fop] = { start: j.p_start }; return send(res, 200, { ok: true, sent: 1 }); }
        if(fn === 'zv_bank_np_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Ключ може зберегти лише власник даних' }); if(j.p_token === '') { BK.np = null; return send(res, 200, { ok: true, deleted: true }); } if(j.p_token && (!j.p_login || !j.p_cert)) return send(res, 400, { message: 'Потрібні логін, refresh token і сертифікат' }); BK.np = { fop: j.p_fop, start: j.p_start, login: j.p_login }; return send(res, 200, { ok: true }); }
        if(fn === 'zv_bank_state') return send(res, 200, { v: 1, cron: true, rows: Object.entries(BK.keys).map(([f, v]) => ({ fop: f, bank: 'privat', key: true, start: v.start, sent_at: BK.sent, ok_at: BK.sent, ok_n: 2, err: null, pending: 0, accs: ['UA00TEST'], bal: { UA00TEST: { b: 5000, d: '2026-12-08' } } }))
          .concat(BK.np ? [{ fop: BK.np.fop, bank: 'novapay', key: true, start: BK.np.start, sent_at: BK.sent, ok_at: BK.sent, ok_n: 1, err: null, pending: 0, want: false, login: 'and…', np_accs: ['UA00NP'], bal: { UA00NP: { b: 7000.5, d: '2026-12-08' } } }] : []) });
        // build 270: платіж у Приват24 — перший запит «sent», наступний zv_bank_pay_st дає ok (IBAN UA…0000 — помилка банку)
        if(fn === 'zv_bank_pay'){ BK.pays = BK.pays || {}; if(!BK.keys[j.p_fop]) return send(res, 400, { message: 'Для цього ФОП не підключено ПриватБанк («Банки (API)»)' });
          const o = BK.pays[j.p_id]; if(o && o.st !== 'err' && !(j.p_pay && j.p_pay.again)) return send(res, 200, Object.assign({ dup: true }, o));
          BK.n = (BK.n || 0) + 1; BK.pays[j.p_id] = { id: j.p_id, st: 'sent', no: String(8165000 + BK.n), pay: j.p_pay, at: '2026-12-08T16:55' }; return send(res, 200, BK.pays[j.p_id]); }
        if(fn === 'zv_bank_pay_st'){ const out = (j.p_ids || []).map(i => (BK.pays || {})[i]).filter(Boolean); out.forEach(o => { if(o.st === 'sent'){ if(/0000$/.test(o.pay.iban)){ o.st = 'err'; o.err = 'Рахунок отримувача не знайдено · PL0020'; } else { o.st = 'ok'; o.ref = 'REF' + o.no; } } });
          return send(res, 200, { rows: out }); }
        if(fn === 'zv_bank_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_bank_refresh'){ BK.sent = new Date().toISOString(); const ops = {}; Object.keys(BK.keys).forEach(f => { ops[f] = [{ id: 'M1.1', a: 'UA00TEST', d: '2026-12-02', tm: '10:00', s: 2084.26, k: 'C', t: 'Переказ коштiв на суму 2116 грн за виключ. винагор. 31.74 грн', cn: 'ТОВ ТЕСТ' }]; });
          const st = {}; Object.keys(BK.keys).forEach(f => { st[f] = { bal: { UA00TEST: { b: 5000, d: '2026-12-08' } }, balAt: BK.sent }; }); const body = JSON.stringify({ type: 'zv-bank', at: BK.sent, st, ops }); rows.set(id + '|zv-bank|Банк/Приват', { owner: id, app: 'zv-bank', key: 'Банк/Приват', body, hash: 'bk' + Date.now(), ts: Date.now(), dev: 'ПриватБанк' });
          if(BK.np){ const bodyN = JSON.stringify({ type: 'zv-bank', bank: 'novapay', at: BK.sent, st: { [BK.np.fop]: { bal: { UA00NP: { b: 7000.5, d: '2026-12-08' } }, balAt: BK.sent } }, ops: { [BK.np.fop]: [{ id: 'np501.9001', a: 'UA00NP', d: '2026-12-05', s: 2500, k: 'C', t: 'Переказ коштів від населення згідно реєстру № 123 від 04.12.2026', cn: 'ТОВ НоваПей' }] } });
            rows.set(id + '|zv-bank|Банк/НоваПей', { owner: id, app: 'zv-bank', key: 'Банк/НоваПей', body: bodyN, hash: 'bn' + Date.now(), ts: Date.now(), dev: 'NovaPay' }); }
          return send(res, 200, { got: 0, sent: 1, pending: 0 }); } }
      if(fn.startsWith('zv_rz_')){ // Rozetka (tools/supabase-rozetka.sql): спрощена імітація; рядок z9119-rozetka тест кладе через /__seed
        global.RZ = global.RZ || { key: false, start: null };
        if(fn === 'zv_rz_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Логін Rozetka може зберегти лише власник даних' }); if(j.p_login === '') RZ.key = RZ.api = false; else { if(j.p_login && j.p_pass) RZ.key = true; if(j.p_api) RZ.key = RZ.api = true; } if(j.p_start) RZ.start = j.p_start; return send(res, 200, { ok: true, sent: RZ.key ? 1 : 0 }); }
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        if(fn === 'zv_rz_state') return send(res, 200, { key: RZ.key, api: !!RZ.api, login: RZ.key && !RZ.api, bad: false, token: RZ.key, start: RZ.start, cron: true, sent_at: RZ.sent || null, ok_at: RZ.sent || null, ok_n: 1, err: null, pending: 0 });
        if(fn === 'zv_rz_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_rz_refresh'){ if(!RZ.key) return send(res, 200, { key: false, got: 0 }); RZ.sent = new Date().toISOString(); return send(res, 200, { key: true, got: 0, sent: 1, pending: 0 }); } }
      if(fn.startsWith('zv_tr_')){ // комісії (tools/supabase-tariffs.sql, build 138): рядки z9119-tariff тест кладе через /__seed
        global.TR = global.TR || { nosql: true }; if(TR.nosql){ TR.nosql = false; return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); }
        if(fn === 'zv_tr_ask'){ TR.on = true; return send(res, 200, { ok: true }); }
        if(fn === 'zv_tr_state') return send(res, 200, { v: 1, want: false, ok_at: TR.on ? '2026-12-25T10:00:00Z' : null, ok_n: 3, err: null, rz_at: null, rz_n: null, rz_err: null }); }
      if(fn.startsWith('zv_ps_')){ // ціни на Prom через API (tools/supabase-promsync.sql, build 159): стан, коди й відмінності тест кладе через /__promsync
        global.PS = global.PS || { nosql: true, log: [] }; if(PS.nosql) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); PS.log.push([fn, j]);
        if(fn === 'zv_ps_ask' && j.p_what === 'read') PS.P = Object.assign({ live: false, cfg: {}, n: 5, on: 0, left: 0, hold: 0, jump: 0 }, PS.P, { reading: false, list_at: new Date().toISOString() });
        if(fn === 'zv_ps_ask' && j.p_what === 'off') PS.P.hold = 0; if(fn === 'zv_ps_ask' && j.p_what === 'jump') PS.P.jump = 0; if(fn === 'zv_ps_live') PS.P.live = j.p_on;
        if(fn === 'zv_ps_set'){ PS.P = PS.P || {}; if(j.p_cfg) PS.P.cfg = j.p_cfg; if(j.p_rows !== null){ PS.P.rows_at = new Date().toISOString(); Object.assign(PS.P, PS.after); } }
        if(fn === 'zv_ps_info') return send(res, 200, { v: 1, key: !!PS.key, P: PS.P || null }); if(fn === 'zv_ps_codes') return send(res, 200, { k: PS.codes }); if(fn === 'zv_ps_list') return send(res, 200, { rows: PS.rows }); return send(res, 200, { ok: true }); }
      if(fn.startsWith('zv_rf_')){ // Rozetka за посиланням (tools/supabase-rzfile.sql, build 158): товари, картки й характеристики тест кладе через /__rzfile
        global.RF = global.RF || { nosql: true, log: [] }; if(RF.nosql){ RF.nosql = false; return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); } RF.log.push([fn, j]);
        if(fn === 'zv_rf_save') RF.S = j.p_url === null ? null : { host: 'p.test', two: !!j.p_url2, want: false, stage: 1, ok_at: new Date().toISOString(), n: 5, tot: 9, err: null, key: 'KEY1' };
        if(fn === 'zv_rf_set'){ if(j.p_cfg) RF.cfg = j.p_cfg; if(j.p_fl) RF.fl = j.p_fl; } if(fn === 'zv_rf_token') RF.S.key = 'KEY2';
        if(fn === 'zv_rf_info') return send(res, 200, { v: 1, cfg: RF.cfg || null, dirty: false, S: RF.S || null, rzl: !!RF.rzl, O: RF.S ? { n: 3, off: 0, size: 2097152, at: null } : null });
        if(fn === 'zv_rf_list') return send(res, 200, { cats: RF.cats, rows: RF.rows }); if(fn === 'zv_rf_pars') return send(res, 200, RF.pars); if(fn === 'zv_rf_card') return send(res, 200, (RF.card || {})[j.p_id] || null); return send(res, 200, { ok: true }); }
      if(fn.startsWith('zv_fd_')){ // прайс за посиланням (tools/supabase-feeds.sql, build 153): рядки z9119-feed тест кладе через /__seed, вміст карток — через /__feed
        global.FD = global.FD || { nosql: true, L: [], cards: {} }; if(FD.nosql){ FD.nosql = false; return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); } const now = new Date().toISOString();
        if(fn === 'zv_fd_save'){ let x = FD.L.find(f => f.sup === j.p_sup); if(j.p_url === null){ FD.L = FD.L.filter(f => f !== x); return send(res, 200, { ok: true }); } if(!x) FD.L.push(x = { sup: j.p_sup }); if(j.p_url) x.host = new URL(j.p_url).host; x.two = !!j.p_url2 && j.p_url2 !== '-'; Object.assign(x, { want: true, stage: 1, go: true, ok_at: null, n: null, tot: null, err: null }); return send(res, 200, { ok: true }); }
        if(fn === 'zv_fd_state'){ FD.L.forEach(f => { if([...rows.values()].some(r => r.app === 'z9119-feed' && r.key === 'Прайс/' + f.sup) && f.want){ Object.assign(f, { want: false, go: false, ok_at: now, n: 4, tot: 9 }); } }); return send(res, 200, { v: FD.v || 3, L: FD.L }); }
        if(fn === 'zv_fd_cards') return send(res, 200, (j.p_ids || []).filter(i => FD.cards[i]).map(i => Object.assign({ id: i }, FD.cards[i])));
        return send(res, 200, { ok: true }); }
      if(fn.startsWith('zv_br_')){ // Brain (tools/supabase-brain.sql, build 136): спрощена імітація; рядки z9119-brain тест кладе через /__seed
        global.BR = global.BR || { nosql: true, log: [] }; if(BR.nosql){ BR.nosql = false; return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.' + fn }); } BR.log.push([fn, j]); require('fs').writeFileSync('/tmp/mock-br.json', JSON.stringify(BR.log));
        if(fn === 'zv_br_key'){ if(j.p_login === '') BR.key = false; else if(j.p_login) BR.key = true; if(j.p_target) BR.target = j.p_target; return send(res, 200, { ok: true }); }
        if(fn === 'zv_br_state') return send(res, 200, { v: BR.v || 5, full_ok: BR.full || null, full_n: 1, full_go: false, full_err: null, key: !!BR.key, bad: false, target: BR.target || null, targets: BR.key ? [{ id: '7', name: 'Склад', region: 'Місто' }] : null, want: false, ids: 0, ok_at: null, ok_n: null, err: null });
        return send(res, 200, { key: !!BR.key }); }
      if(fn.startsWith('zv_ep_')){ // Епіцентр (tools/supabase-epicentr.sql): спрощена імітація; рядок z9119-epicentr тест кладе через /__seed
        global.EP = global.EP || { key: false, start: null };
        if(fn === 'zv_ep_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Токен може зберегти лише власник даних' }); if(j.p_token !== null) EP.key = !!(j.p_token || '').trim(); if(j.p_start) EP.start = j.p_start; return send(res, 200, { ok: true, sent: EP.key ? 1 : 0 }); }
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        if(fn === 'zv_ep_state') return send(res, 200, { v: 1, key: EP.key, start: EP.start, cron: true, sent_at: EP.sent || null, ok_at: EP.sent || null, ok_n: 1, err: null, pending: 0 });
        if(fn === 'zv_ep_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_ep_refresh'){ if(!EP.key) return send(res, 200, { key: false, got: 0 }); EP.sent = new Date().toISOString(); return send(res, 200, { key: true, got: 0, sent: 1, pending: 0 }); } }
      if(fn.startsWith('zv_chat_')){ // чати (tools/supabase-chat.sql): спрощена імітація; рядки z9119-chat '<Джерело>/чати' тест кладе через /__seed, відповідь дописується в рядок
        global.CH = global.CH || { out: [], n: 900, fail: false, read: 0 };
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        const key = j.p_src === 'rozetka' ? 'Rozetka/чати' : 'Prom/чати', rk = ow + '|z9119-chat|' + key, row = rows.get(rk), B = row ? JSON.parse(row.body) : { rooms: {}, msgs: {} };
        const has = j.p_src === 'rozetka' ? !!row : !!(global.PR && PR.key);
        const put = () => { B.ts = Date.now(); const body = JSON.stringify(B); rows.set(rk, { owner: ow, app: 'z9119-chat', key, body, hash: 'ch' + body.length + '-' + Date.now(), ts: Date.now(), dev: 'Chat' }); };
        if(fn === 'zv_chat_state') return send(res, 200, { key: has, cron: true, sent_at: new Date().toISOString(), ok_at: new Date().toISOString(), err: null, pending: 0, out: CH.out });
        if(fn === 'zv_chat_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_chat_refresh') return send(res, 200, has ? { key: true, got: 0, sent: 2 } : { key: false });
        if(fn === 'zv_chat_reply'){ const q = { id: CH.out.length + 1, room: j.p_room, body: j.p_body, st: CH.fail ? 'err' : 'ok', err: CH.fail ? 'Chat is disabled' : null, mid: CH.fail ? null : String(++CH.n) }; CH.out.push(q);
          if(!CH.fail){ B.msgs[q.mid] = { r: j.p_room, b: j.p_body, d: '2026-12-06T15:30', u: '2026-12-06T13:30:00', me: 1, nm: 'Магазин 9119' }; put(); }
          return send(res, 200, { ok: true, id: q.id }); }
        if(fn === 'zv_chat_read'){ let n = 0; Object.values(B.msgs).forEach(m => { if(m.r === j.p_room && !m.me && m.s){ delete m.s; n++; } }); if(n) put(); CH.read++; return send(res, 200, { ok: true, n }); } }
      if(fn.startsWith('zv_cb_')){ // Checkbox (tools/supabase-checkbox.sql): спрощена імітація — кожен крок просуває чек на один стан
        const st = ids => ({ cfg: CB.cfg, shift: { st: CB.shift, at: CB.shiftAt, chk: new Date().toISOString() }, err: CB.err, err_at: null, cron: true, v: 2, rs: { at: null, ok: '2026-12-07T18:00:00Z', err: null },
          jobs: [...CB.jobs.values()].filter(x => ids ? ids.includes(x.id) : true) });
        if(fn === 'zv_cb_cfg'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Налаштування Checkbox змінює лише власник даних' });
          const c = j.p_cfg || {}; if(c.clear){ CB.cfg = null; return send(res, 200, st([])); }
          CB.cfg = Object.assign(CB.cfg || { lic: false, login: '', pass: false, pin: false, akey: false, api: 'https://api.checkbox.ua', lab_card: 'Безготівкова оплата', lab_cod: 'Післяплата Нова пошта', lab_cash: 'Готівка', close_at: '22:00', auto_close: true, auto_np: false },
            c.lic ? { lic: true } : {}, c.login != null ? { login: c.login } : {}, c.pass ? { pass: true } : {}, c.pin ? { pin: true } : {},
            ...['lab_card', 'lab_cod', 'lab_cash', 'close_at'].filter(k => c[k]).map(k => ({ [k]: c[k] })), c.auto_close != null ? { auto_close: !!c.auto_close } : {}, c.auto_np != null ? { auto_np: !!c.auto_np } : {});
          return send(res, 200, st([])); }
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        const step = () => { const jb = [...CB.jobs.values()].find(x => x.st === 'new' || x.st === 'sent'); if(!jb) return;
          if(jb.kind === 'close'){ CB.shift = 'CLOSED'; jb.st = 'done'; jb.res = { closed: new Date().toISOString() }; return; }
          if(CB.shift !== 'OPENED'){ CB.shift = 'OPENED'; CB.shiftAt = new Date().toISOString(); return; }
          if(jb.st === 'new'){ const P = jb.payload, tot = P.goods.reduce((a, g) => a + Math.round(g.good.price * g.quantity / 1000), 0);
            if(P.payments[0].value !== tot){ jb.st = 'error'; jb.err = 'Сума оплати не дорівнює сумі чеку'; return; } jb.st = 'sent'; CB.log.push(P); return; }
          jb.st = 'done'; jb.res = { fc: 'TEST-' + (++CB.n), serial: CB.n, fd: new Date().toISOString().slice(0, 19), url: 'https://cabinet.tax.gov.ua/cashregs/check?id=TEST', sum: jb.payload.payments[0].value, test: true }; };
        if(fn === 'zv_cb_state') return send(res, 200, st(null));
        if(fn === 'zv_cb_queue'){ if(!CB.cfg || !CB.cfg.lic) return send(res, 200, { nocfg: true }); const dup = j.p_kind === 'sell' && [...CB.jobs.values()].find(x => x.kind === 'sell' && x.ref === j.p_ref && x.id !== j.p_id && x.st !== 'error'); if(dup) return send(res, 200, { dup: dup.id }); if(!CB.jobs.has(j.p_id)) CB.jobs.set(j.p_id, { id: j.p_id, kind: j.p_kind, ref: j.p_ref, payload: j.p_payload, st: 'new' }); step(); return send(res, 200, st([j.p_id])); }
        if(fn === 'zv_cb_step'){ step(); return send(res, 200, st(j.p_ids || [])); }
        if(fn === 'zv_cb_close'){ let jb = [...CB.jobs.values()].find(x => x.kind === 'close' && (x.st === 'new' || x.st === 'sent')); if(!jb){ jb = { id: 'close-' + Date.now(), kind: 'close', st: 'new' }; CB.jobs.set(jb.id, jb); } step(); return send(res, 200, st([jb.id])); } }
      if(fn === 'zv_members') return send(res, 200, ACCESS.filter(a => a.owner === id).map(a => ({ member: a.member, app: a.app, email: Object.keys(USERS).find(k => USERS[k].id === a.member) }))); }
    if(p === '/sb/rest/v1/zv_data'){ const id = who(req); if(!id) return send(res, 401, { message: 'JWT expired', code: 'PGRST301' });
      if(req.method === 'GET'){ const sel = (u.query.select || '*').split(','); const appQ = u.query.app || '', apps = parseIn(appQ) || [appQ.replace(/^eq\./, '')]; const keys = u.query.key ? parseIn(u.query.key) : null;
        const ow = (u.query.owner || '').replace(/^eq\./, ''); const out = [...rows.values()].filter(r => can(id, r.owner, r.app) && (!ow || r.owner === ow) && apps.includes(r.app) && (!keys || keys.includes(r.key))).map(r => { const o = {}; sel.forEach(s => o[s] = r[s]); return o; });
        return send(res, 200, out); }
      if(req.method === 'POST'){ let arr = JSON.parse(raw); if(!Array.isArray(arr)) arr = [arr];
        for(const r of arr){ if(!can(id, r.owner, r.app) || (r.app === 'pan' && /^Pan BEERhoff\/опис/.test(r.key) && r.owner !== id)) return send(res, 403, { message: 'new row violates row-level security policy' }); rows.set(r.owner + '|' + r.app + '|' + r.key, Object.assign({}, r, { updated_at: new Date().toISOString() })); }
        return send(res, 201, null); } }
    if(p.startsWith('/sb/storage/v1/object')){ const id = who(req); if(!id) return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'invalid jwt' });
      let rest = p.slice('/sb/storage/v1/object/'.length);
      if(rest.startsWith('list/')){ const bucket = rest.slice(5); const j = JSON.parse(raw); const pre = bucket + '/' + j.prefix + '/';
        if(!can(id, (j.prefix || '').split('/')[0], (j.prefix || '').split('/')[1])) return send(res, 200, []);
        const out = [...objs.entries()].filter(([k]) => k.startsWith(pre) && !k.slice(pre.length).includes('/')).map(([k, v]) => ({ name: k.slice(pre.length), id: k, metadata: { size: v.buf.length } }));
        out.sort((a, b) => b.name.localeCompare(a.name)); return send(res, 200, out.slice(0, j.limit || 100)); }
      if(req.method === 'DELETE'){ const j = JSON.parse(raw); const bucket = rest; (j.prefixes || []).forEach(x => objs.delete(bucket + '/' + x)); return send(res, 200, []); }
      if(rest.startsWith('authenticated/')) rest = rest.slice(14);
      const own = rest.split('/')[1]; if(!can(id, own, rest.split('/')[2])) return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      if(req.method === 'GET'){ const o = objs.get(rest); if(!o) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' }); return send(res, 200, o.buf, o.type); }
      if(req.method === 'POST' || req.method === 'PUT'){ let buf = raw, type = req.headers['content-type'];
        if(/multipart\/form-data/.test(type || '')){ const bnd = '--' + /boundary=(.*)$/.exec(type)[1]; const s = raw.toString('latin1'); const parts = s.split(bnd);
          for(const part of parts){ if(/name="?(""|)/.test(part) && part.includes('\r\n\r\n') && !/name="cacheControl"/.test(part)){ const hdr = part.slice(0, part.indexOf('\r\n\r\n')); if(!/filename|name=""/.test(hdr)) continue; const ct = /Content-Type: (.*)/i.exec(hdr); type = ct ? ct[1].trim() : type; buf = Buffer.from(part.slice(part.indexOf('\r\n\r\n') + 4, part.length - 2), 'latin1'); } } }
        objs.set(rest, { buf, type, at: Date.now() }); return send(res, 200, { Key: rest }); } }
    return send(res, 404, { message: 'mock: no route ' + req.method + ' ' + p });
  }
  if(p === '/config.js') return send(res, 200, `window.ZV_CLOUD_CONF = { url: 'http://localhost:${PORT}/sb', key: 'anon', bucket: 'zvitnist', table: 'zv_data' };`, 'text/javascript');
  let f = path.join(SITE, p === '/' ? 'index.html' : p); if(!f.startsWith(SITE)) return send(res, 403, 'no');
  fs.readFile(f, (e, d) => { if(e) return send(res, 404, 'not found', 'text/plain'); const ext = path.extname(f); send(res, 200, d, { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json' }[ext] || 'application/octet-stream'); });
}).listen(PORT, () => console.log('mock on', PORT));
