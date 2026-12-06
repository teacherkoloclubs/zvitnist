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
  if(p === '/__chat'){ global.CH = global.CH || { out: [], n: 900, fail: false, read: 0 }; if(u.query.fail != null) CH.fail = u.query.fail === '1'; return send(res, 200, CH); }
  if(p === '/__cbauto'){ const id = '4a1b2c3d-0000-4000-8000-' + String(Date.now()).slice(-12); CB.jobs.set(id, { id, kind: 'sell', ref: u.query.ref, auto: true, st: 'new', at: new Date().toISOString(), payload: { goods: [{ good: { code: 'A1', name: 'Товар', price: 10000 }, quantity: 1000 }], payments: [{ type: 'CASHLESS', value: 10000, label: 'Післяплата Нова пошта' }] } }); return send(res, 200, { id }); }
  if(p === '/__usage'){ usageFn = u.query.on !== '0'; return send(res, 200, { ok: 1 }); }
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
    if(p === '/sb/rest/v1/zv_access'){ const id = who(req); const m = (u.query.member || '').replace(/^eq\./, ''); return send(res, 200, ACCESS.filter(a => (a.member === id || a.owner === id) && (!m || a.member === m)).map(a => ({ owner: a.owner, app: a.app }))); }
    if(p.startsWith('/sb/rest/v1/rpc/')){ const id = who(req); const fn = p.slice(16); const j = JSON.parse(raw || '{}');
      if(fn === 'zv_grant'){ const em = Object.keys(USERS).find(k => k === j.p_email.toLowerCase()); if(!em) return send(res, 400, { message: 'user not found' }); if(!ACCESS.some(a => a.owner === id && a.member === USERS[em].id && a.app === j.p_app)) ACCESS.push({ owner: id, member: USERS[em].id, app: j.p_app }); return send(res, 204, null); }
      if(fn === 'zv_revoke'){ for(let i = ACCESS.length - 1; i >= 0; i--) if(ACCESS[i].owner === id && ACCESS[i].member === j.p_member && ACCESS[i].app === j.p_app) ACCESS.splice(i, 1); return send(res, 204, null); }
      if(fn === 'zv_usage'){ if(!usageFn) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function public.zv_usage without parameters in the schema cache' });
        if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'no access' });
        const mine = [...rows.values()].filter(r => r.owner === id).reduce((a, r) => a + Buffer.byteLength(r.body), 0), sz = pre => [...objs.entries()].filter(([k]) => k.startsWith('zvitnist/' + id + '/') && k.split('/')[3] && k.split('/')[3].startsWith(pre)).reduce((a, [, v]) => a + v.buf.length, 0);
        return send(res, 200, { db: 30 * 1024 * 1024 + mine, storage: [...objs.values()].reduce((a, v) => a + v.buf.length, 0) + 7 * 1024 * 1024, files: objs.size, my_data: mine, my_scans: sz('scans'), my_backup: sz('backup') }); }
      if(fn.startsWith('zv_np_')){ // Нова пошта (tools/supabase-np.sql): спрощена імітація
        if(fn === 'zv_np_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Ключ може зберегти лише власник даних' }); NP.key = !!(j.p_key || '').trim(); return send(res, 200, { ok: true, sent: 0 }); }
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
        if(fn === 'zv_prom_state') return send(res, 200, { key: PR.key, start: PR.start, cron: true, sent_at: PR.sent || null, ok_at: PR.sent || null, ok_n: 2, err: null, pending: 0 });
        if(fn === 'zv_prom_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_prom_refresh'){ if(!PR.key) return send(res, 200, { key: false, got: 0 }); PR.sent = new Date().toISOString(); return send(res, 200, { key: true, got: 0, sent: 1, pending: 0 }); } }
      if(fn.startsWith('zv_rz_')){ // Rozetka (tools/supabase-rozetka.sql): спрощена імітація; рядок z9119-rozetka тест кладе через /__seed
        global.RZ = global.RZ || { key: false, start: null };
        if(fn === 'zv_rz_key'){ if(![...rows.values()].some(r => r.owner === id)) return send(res, 400, { message: 'Логін Rozetka може зберегти лише власник даних' }); if(j.p_login === '') RZ.key = RZ.api = false; else { if(j.p_login && j.p_pass) RZ.key = true; if(j.p_api) RZ.key = RZ.api = true; } if(j.p_start) RZ.start = j.p_start; return send(res, 200, { ok: true, sent: RZ.key ? 1 : 0 }); }
        const ow = j.p_owner; if(!can(id, ow, 'z9119')) return send(res, 400, { message: 'no access' });
        if(fn === 'zv_rz_state') return send(res, 200, { key: RZ.key, api: !!RZ.api, login: RZ.key && !RZ.api, bad: false, token: RZ.key, start: RZ.start, cron: true, sent_at: RZ.sent || null, ok_at: RZ.sent || null, ok_n: 1, err: null, pending: 0 });
        if(fn === 'zv_rz_pull') return send(res, 200, { got: 0, pending: 0, err: null });
        if(fn === 'zv_rz_refresh'){ if(!RZ.key) return send(res, 200, { key: false, got: 0 }); RZ.sent = new Date().toISOString(); return send(res, 200, { key: true, got: 0, sent: 1, pending: 0 }); } }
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
        const st = ids => ({ cfg: CB.cfg, shift: { st: CB.shift, at: CB.shiftAt, chk: new Date().toISOString() }, err: CB.err, err_at: null, cron: true,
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
      if(req.method === 'GET'){ const sel = (u.query.select || '*').split(','); const app = (u.query.app || '').replace(/^eq\./, ''); const keys = u.query.key ? parseIn(u.query.key) : null;
        const ow = (u.query.owner || '').replace(/^eq\./, ''); const out = [...rows.values()].filter(r => can(id, r.owner, r.app) && (!ow || r.owner === ow) && r.app === app && (!keys || keys.includes(r.key))).map(r => { const o = {}; sel.forEach(s => o[s] = r[s]); return o; });
        return send(res, 200, out); }
      if(req.method === 'POST'){ let arr = JSON.parse(raw); if(!Array.isArray(arr)) arr = [arr];
        for(const r of arr){ if(!can(id, r.owner, r.app)) return send(res, 403, { message: 'new row violates row-level security policy' }); rows.set(r.owner + '|' + r.app + '|' + r.key, Object.assign({}, r, { updated_at: new Date().toISOString() })); }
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
  fs.readFile(f, (e, d) => { if(e) return send(res, 404, 'not found', 'text/plain'); const ext = path.extname(f); send(res, 200, d, { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' }[ext] || 'application/octet-stream'); });
}).listen(PORT, () => console.log('mock on', PORT));
