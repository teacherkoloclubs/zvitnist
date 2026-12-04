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
  if(p === '/__usage'){ usageFn = u.query.on !== '0'; return send(res, 200, { ok: 1 }); }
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
