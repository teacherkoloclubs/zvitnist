/* Хмарна версія «Звітності» та «Постачання та замовлення» (9119): вхід за паролем, дані в Supabase.
   Підключається до звичайного файлу програми: замінює збереження в папку на автоматичне збереження в хмару.
   Налаштування — у config.js (ZV_CLOUD_CONF) і в рядку, що підключає цей файл (ZV_CLOUD_APP). */
(function(){
'use strict';
const CONF = window.ZV_CLOUD_CONF || {}, APPC = window.ZV_CLOUD_APP || {};
const APP = APPC.app || 'zv', TITLE = APPC.title || 'Звітність', ZIPP = APPC.zipPrefix || (TITLE + ' копія');
const BUCKET = CONF.bucket || 'zvitnist', TABLE = CONF.table || 'zv_data', BK_KEEP = 30;
/* Усі програми сайту. Щоденна ZIP-копія в «Звітності» (main) збирає дані всіх програм з цього переліку в один архів,
   кожну у своїй папці (zipDir). Нова програма = ще один рядок тут + запис у tools/build.py (APPS). */
const ZV_APPS = [
  { app: 'zv',    title: 'Звітність',                short: 'Звітність', href: 'index.html', zipDir: 'data', main: true },
  { app: 'z9119', title: 'Постачання та замовлення', short: '9119',      href: '9119.html',  zipDir: 'data-9119' },
];
const APP_NAMES = {}, APP_LINKS = {}; ZV_APPS.forEach(a => { APP_NAMES[a.app] = a.title; APP_LINKS[a.app] = a.href; });
const MAIN = !!(ZV_APPS.find(a => a.app === APP) || {}).main; // ліміти й щоденна ZIP-копія показуються лише в головній програмі
const ALLZIP = ZV_APPS.map(a => a.short).join(' + ') + ' копія';
/* «Pan BEERhoff» (build 241): розділи сторінки «Pan BEERhoff» зберігаються в рядках app 'pan', а не 'zv'. Так працівнику можна дати доступ
   лише до цієї сторінки (zv_grant(пошта, 'pan')): він читає й пише тільки ці рядки, решта «Звітності» йому недоступна. Описи сервер дає змінювати лише власнику. */
const PAN_APP = 'pan', PAN_DIR = 'Pan BEERhoff/';
const isPanKey = k => APP === 'zv' && String(k).startsWith(PAN_DIR);
const appOf = k => isPanKey(k) ? PAN_APP : APP;
let panOnly = false; // працівник з доступом лише до «Pan BEERhoff»
const myApps = () => APP !== 'zv' ? [APP] : panOnly ? [PAN_APP] : [APP, PAN_APP];
/* «Pan BEERhoff» за секретним посиланням …/index.html#pan=<токен> (build 243): без пошти й пароля, лише ця сторінка.
   Дані читаються й пишуться через RPC zv_pan_rows / zv_pan_put (tools/supabase-pan.sql), записувати можна лише робочі дані.
   Токен запам’ятовується на пристрої, щоб значок на головному екрані відкривав сторінку без посилання. */
const PAN_TOK_KEY = 'zvpan-token';
let panTok = '';
if(APP === 'zv'){ try { const m = /[#&]pan=([0-9a-f]{40,})/i.exec(location.hash || ''); if(m){ panTok = m[1]; localStorage.setItem(PAN_TOK_KEY, panTok); history.replaceState(null, '', location.pathname); } else panTok = localStorage.getItem(PAN_TOK_KEY) || ''; } catch(e){} }
const tokMode = () => !!panTok;
const META_KEY = 'zvcloud-' + APP + (panTok ? '-pan' : ''), ZDIR = (APPC.zipDir || 'data') + '/';
const C = window.ZV_CLOUD = { app: APP, ready: false };
/* аудит 12.12.2026: програма сама прибирає записи (напр. дублі акаунтів Poster) — розділ із цим ключем даних не питає «Видалити N записів?» при найближчому збереженні */
C.allowDel = dataKey => { try { const M = secMap(); if(dataKey === 'files') M['Скани/скани.json'] = ['files']; /* build 371: перелік сканів і файлів архіву (дублі архіву) */ Object.keys(M).forEach(k => { if(M[k].includes(dataKey)) (st.allowDelK = st.allowDelK || new Set()).add(k); }); } catch(e){} };
const $ = id => document.getElementById(id);
const H = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const p2 = n => String(n).padStart(2, '0');
const tS = t => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const dS = t => { const d = new Date(t); return `${p2(d.getDate())}.${p2(d.getMonth()+1)}.${d.getFullYear()} о ${tS(t)}`; };
const stamp = d => `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}-${p2(d.getMinutes())}`;
const dayKey = d => `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`;
/* хеш рядка (cyrb53) — щоб відправляти лише змінені розділи */
function hash(str){ let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for(let i = 0, ch; i < str.length; i++){ ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1>>>16), 2246822507) ^ Math.imul(h2 ^ (h2>>>13), 3266489909); h2 = Math.imul(h2 ^ (h2>>>16), 2246822507) ^ Math.imul(h1 ^ (h1>>>13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1>>>0)).toString(36) + '.' + str.length; }

/* ---------- стан ---------- */
let sb = null, uid = null, own = null, ownerEmail = '', email = '', meta = null;
const st = { busy:false, again:false, err:null, offline:false, lastOk:0, pullAt:0, retryN:0, note:null, scanTotal:0, scanDone:0, migrating:false };
function loadMeta(){ try { meta = JSON.parse(localStorage.getItem(META_KEY) || 'null'); } catch(e){ meta = null; } if(!meta || typeof meta !== 'object') meta = {}; meta.h = meta.h || {}; meta.scans = meta.scans || {}; }
function saveMeta(){ try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch(e){} }
/* build 321/324: LSK — старий кеш даних у localStorage (до build 324), CM_KEY — його позначка відповідності; тепер кеш в IndexedDB (див. cacheLoad) */
const LSK = APPC.lsKey || (APP === 'zv' ? 'grafik-data' : 'z9119-data'), CM_KEY = META_KEY + '-cm';
/* build 324: кеш даних — в IndexedDB ('zvcloud', ключ <app>|cache: {js, cm, ts}) замість localStorage. У localStorage сайту дається лише ~5 млн символів
   на обидві програми, і дані «Звітності» туди вже не вміщались (попередження «переповнена» не зникало навіть після очищення). IndexedDB має сотні МБ.
   cm — хеші розділів, яким відповідає записаний кеш; пишеться разом з даними, тож кеш і meta.h не розходяться. */
const CKEY = APP + '|cache';
async function cacheGet(){ try { const db = await bdb(); return await new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(CKEY); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); }); } catch(e){ return null; } }
async function cachePut(v){ const db = await bdb(); await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, CKEY); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); }
async function cacheDel(){ try { const db = await bdb(); await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(CKEY); t.oncomplete = res; t.onerror = res; }); } catch(e){} }
let cPend = null, cBusy = false;
function lsWrite(js){ if(st.clearing || !C.patched) return true; cPend = { js, cm: Object.assign({}, meta.h), ts: Date.now() }; if(!cBusy) cacheFlush(); return true; }
async function cacheFlush(){ cBusy = true;
  while(cPend){ const v = cPend; cPend = null;
    try { await cachePut(v); if(meta.noCache || st.lsLegacy || meta.lsOld == null){ delete meta.noCache; meta.lsOld = 0; st.lsLegacy = false; try { localStorage.removeItem(LSK); localStorage.removeItem(CM_KEY); } catch(e){} saveMeta(); if(st.note && st.note.kind === 'storage') storeCheck(); } }
    catch(e){ console.warn('cache idb', e); meta.noCache = 1; saveMeta(); storeCheck(true); } }
  cBusy = false; }
/* під час входу: узяти кеш з IndexedDB (або старий з localStorage) і звірити його з meta.h */
async function cacheLoad(){ const rec = await cacheGet(); let cm = null, has = false;
  if(rec && rec.js){ try { S.data = norm(JSON.parse(rec.js)); has = true; cm = rec.cm; } catch(e){ console.warn('cache parse', e); } }
  else { st.lsLegacy = true; try { has = localStorage.getItem(LSK) != null; cm = JSON.parse(localStorage.getItem(CM_KEY) || 'null'); } catch(e){} } // старий кеш (до build 324): дані вже прочитала сама програма
  if(!has || meta.noCache){ if(Object.keys(meta.h).length) console.warn('cache: локального кешу немає — дані з хмари'); meta.h = {}; delete meta.noCache; saveMeta(); return; }
  if(!cm || typeof cm !== 'object'){ if(Object.keys(meta.h).length){ console.warn('cache: кеш без позначки відповідності — дані з хмари'); meta.h = {}; saveMeta(); } return; }
  let n = 0; Object.keys(meta.h).forEach(k => { if(cm[k] !== meta.h[k]){ delete meta.h[k]; n++; } }); if(n){ console.warn('cache: застарілий кеш розділів', n, '— беремо з хмари'); saveMeta(); } }
const norm = d => APPC.norm ? APPC.norm(d) : (typeof emptyData === 'function' ? Object.assign(emptyData(), d) : d);

/* ---------- розділи даних ---------- */
const OTHER_KEYS = ['Налаштування/інше.json'];
function secMap(){ const m = {}; (typeof DATA_SECTIONS !== 'undefined' ? DATA_SECTIONS : []).forEach(([dir, file, keys]) => { m[dir + '/' + file] = keys; }); return m; }
const SCAN_RE = /^Скани\/(?!скани\.json$)/;
const isScanIdx = k => k === 'Скани/скани.json';
/* поточні дані → {ключ: текст} (без службових полів) + {назва скану: файл} */
function snapshot(){
  const files = dataToFiles(), secs = {}, scans = {};
  for(const [k, v] of Object.entries(files)){
    if(k === 'info.json') continue;
    if(SCAN_RE.test(k)){ if(v && typeof v === 'object' && v.data) scans[k.slice(k.indexOf('/') + 1)] = v; continue; }
    let body = v;
    if(OTHER_KEYS.includes(k)){ try { const o = JSON.parse(v), c = {}; Object.keys(o).filter(x => x[0] !== '_').sort().forEach(x => { c[x] = o[x]; }); body = JSON.stringify(c, null, 1); } catch(e){} }
    secs[k] = body;
  }
  if(panOnly){ Object.keys(secs).forEach(k => { if(!isPanKey(k)) delete secs[k]; }); return { secs, scans: {} }; }
  return { secs, scans };
}
/* застосувати розділ з хмари до S.data */
function applySection(k, body){
  let o; try { o = JSON.parse(body); } catch(e){ return; }
  const M = secMap(), D = S.data;
  if(isScanIdx(k)){
    const have = new Map((D.files || []).map(f => [f.id, f]));
    D.files = (Array.isArray(o) ? o : []).map(m => { const old = have.get(m.id); const f = Object.assign({}, m); delete f.file; if(old && old.data) f.data = old.data; return f; });
    return;
  }
  /* ключа немає в розділі з хмари — не видаляємо його тут: так буває, коли розділ записала старіша версія програми
     (відкрита на іншому пристрої чи у давно не оновленій вкладці), яка цього ключа ще не знає (напр. akcInc, akcAdj у «Доходах») */
  if(M[k]){ M[k].forEach(x => { if(Object.prototype.hasOwnProperty.call(o, x)) D[x] = o[x]; }); return; }
  Object.keys(o).forEach(x => { if(x[0] !== '_') D[x] = o[x]; });
}
/* Supabase Storage приймає в ключах лише латиницю, цифри й кілька знаків. Решту символів (кирилицю тощо) кодуємо як !XX (байти UTF-8):
   «Звітність копія 2026-12-04 17-06.zip» → «!D0!97!D0!B2… 2026-12-04 17-06.zip». Латинські імена (скани id.ext) не змінюються, тож старі файли читаються як раніше.
   У переліку копій показуємо розкодовану українську назву, і завантажений файл теж має українську назву. */
function skey(n){ return Array.from(String(n)).map(ch => /[A-Za-z0-9 _.()\-]/.test(ch) ? ch : Array.from(new TextEncoder().encode(ch)).map(b => '!' + b.toString(16).toUpperCase().padStart(2, '0')).join('')).join(''); }
function sname(k){ try { return String(k).replace(/(?:![0-9A-Fa-f]{2})+/g, m => decodeURIComponent(m.replace(/!/g, '%'))); } catch(e){ return String(k); } }
function blobToDataUrl(b){ return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); }); }
/* докачати скани, яких немає на цьому пристрої */
async function fetchScans(){
  const fname = f => f.id + '.' + (typeof extOf === 'function' ? extOf(f.mime) : 'bin');
  const need = (S.data.files || []).filter(f => !f.data && f.id); if(!need.length || st.fetching) return; st.fetching = true;
  st.scanTotal = need.length; st.scanDone = 0; mark();
  let i = 0; const worker = async () => { while(i < need.length){ const f = need[i++];
    try { const { data, error } = await sb.storage.from(BUCKET).download(`${own}/${APP}/scans/${skey(fname(f))}`); if(error) throw error;
      const blob = f.mime && data.type !== f.mime ? new Blob([data], { type: f.mime }) : data; f.data = await blobToDataUrl(blob); meta.scans[fname(f)] = 1; }
    catch(e){ console.warn('scan', fname(f), e); }
    st.scanDone++; mark(); } };
  await Promise.all([worker(), worker(), worker(), worker()]);
  st.scanTotal = 0; st.fetching = false; saveMeta(); lsSave(); mark(); safeRender();
}
const dialogOpen = () => !!document.querySelector('dialog[open]') || !!S.docEdit;
let renderPending = false;
function safeRender(){ if(dialogOpen()){ renderPending = true; return; } renderPending = false; try { render(); } catch(e){ console.warn(e); } }
setInterval(() => { if(renderPending && !dialogOpen()) safeRender(); }, 1500);

/* ---------- читання з хмари ---------- */
async function remoteList(keys){ if(tokMode()){ const { data, error } = await sb.rpc('zv_pan_rows', { p_token: panTok, p_keys: keys || null, p_body: false }); if(error) throw error; return (data || []).map(r => ({ key: r.key, hash: r.hash, ts: r.ts })); } const A = myApps(); let q = sb.from(TABLE).select('key,hash,ts,dev,updated_at').eq('owner', own); q = A.length > 1 ? q.in('app', A) : q.eq('app', A[0]); if(keys) q = q.in('key', keys); const { data, error } = await q; if(error) throw error; return data || []; }
async function remoteBodies(keys){ if(tokMode()){ const { data, error } = await sb.rpc('zv_pan_rows', { p_token: panTok, p_keys: keys, p_body: true }); if(error) throw error; return data || []; } const out = []; for(let i = 0; i < keys.length; i += 4){ const A = myApps(); let q = sb.from(TABLE).select('key,body,hash,ts,dev').eq('owner', own); q = A.length > 1 ? q.in('app', A) : q.eq('app', A[0]); const { data, error } = await q.in('key', keys.slice(i, i + 4)); if(error) throw error; out.push(...(data || [])); } return out; }
/* підтягнути зміни з інших пристроїв */
async function pull(rows){
  rows = rows || await remoteList();
  const need = rows.filter(r => meta.h[r.key] !== r.hash); st.pullAt = Date.now();
  if(!need.length) return false;
  const local = snapshot().secs, ltsN = Number(S.data._ts) || 0; let merged = 0, lost = [], cfs = [];
  const bodies = await remoteBodies(need.map(r => r.key)); let applied = 0;
  for(const r of bodies){
    const mine = local[r.key], myChanged = mine != null && meta.h[r.key] != null && hash(mine) !== meta.h[r.key]; // розділ, ще не отриманий на цьому пристрої, береться з хмари
    if(myChanged && hash(mine) === r.hash){ meta.h[r.key] = r.hash; await baseSet(r.key, r.body); continue; }
    let body = r.body;
    if(myChanged){ // зміни і тут, і на іншому пристрої — об’єднуємо за записами
      const base = await baseGet(r.key), mineNewer = ltsN > (Number(r.ts) || 0);
      const m = merge3(base, mine, r.body, mineNewer);
      body = m.body; merged++;
      if(m.conflicts){ lost.push({ key: r.key, body: mineNewer ? r.body : mine, who: mineNewer ? 'інший пристрій' : 'цей пристрій' });
        if(!LOST_SKIP.test(r.key)) try { cfs.push(cfEntry(r, m, mineNewer, ltsN)); } catch(e){ console.warn('cfEntry', e); } } // службовий «Журнал змін» не показуємо
    }
    applySection(r.key, body); meta.h[r.key] = r.hash; await baseSet(r.key, r.body); applied++;
    if((Number(r.ts) || 0) > ltsN && !myChanged) S.data._ts = Number(r.ts);
  }
  for(const x of lost) await keepConflict(x).catch(e => console.warn('conflict', e));
  if(cfs.length){ await cfAdd(cfs); st.note = { kind:'conflict', n: lost.length, cfs }; renderBannerC(); }
  else if(lost.length){ st.note = { kind:'merged' }; renderBannerC(); } // розійшовся лише службовий журнал змін — для користувача це звичайне об’єднання
  else if(merged){ st.note = { kind:'merged' }; renderBannerC(); }
  if(applied){ S.data = norm(S.data); try { if(typeof auditRebase === 'function') auditRebase(); } catch(e){ console.warn(e); } if(!hasLocalChanges()) S.data._savedTs = S.data._ts; else schedulePush(400); lsSave(); saveMeta(); safeRender(); fetchScans().catch(e => console.warn(e)); }
  else saveMeta();
  return applied > 0;
}
/* --- об’єднання змін (база = останній спільний стан розділу) --- */
const J = v => JSON.stringify(v);
const isRecArr = a => Array.isArray(a) && a.length > 0 && a.every(x => x && typeof x === 'object' && !Array.isArray(x) && x.id != null);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge3(baseStr, mineStr, theirStr, mineNewer){
  const ctx = { conflicts: 0, mineNewer, list: [] };
  let b, m, t; try { m = JSON.parse(mineStr); t = JSON.parse(theirStr); } catch(e){ return { body: mineNewer ? mineStr : theirStr, conflicts: 1, list: [{ p: [], whole: 1 }] }; }
  try { b = baseStr ? JSON.parse(baseStr) : undefined; } catch(e){ b = undefined; }
  if(b === undefined){ return { body: mineNewer ? mineStr : theirStr, conflicts: 1, list: [{ p: [], whole: 1 }] }; }
  const out = mergeVal(b, m, t, ctx, []);
  return { body: JSON.stringify(out, null, 1), conflicts: ctx.conflicts, list: ctx.list };
}
function mergeVal(b, m, t, ctx, p){ p = p || [];
  const jm = J(m), jt = J(t); if(jm === jt) return m; const jb = J(b);
  /* «Термін КЕГ» (build 455): дані Poster тепер оновлюють кілька пристроїв; коли вони розійшлися, береться новіше читання, без повідомлення про одночасні зміни */
  if(!ctx.keg && p.length && p[p.length - 1].k === 'keg' && isObj(m) && isObj(t)){ const am = String(m.at || ''), at = String(t.at || ''); return mergeVal(b, m, t, { conflicts: 0, list: [], keg: 1, mineNewer: am === at ? ctx.mineNewer : am > at }, p); }
  if(jb === jm) return t; if(jb === jt) return m;
  if((isRecArr(m) || isRecArr(t) || isRecArr(b)) && Array.isArray(m) && Array.isArray(t)) return mergeArr(Array.isArray(b) ? b : [], m, t, ctx, p);
  if(Array.isArray(m) && Array.isArray(t) && [...m, ...t].every(x => x == null || typeof x !== 'object')){ // прості списки (дати тощо)
    const bs = new Set((Array.isArray(b) ? b : []).map(J)), ms = new Set(m.map(J)), ts = new Set(t.map(J)); const out = [], seen = new Set();
    for(const x of [...m, ...t]){ const k = J(x); if(seen.has(k)) continue; seen.add(k); if(bs.has(k) && (!ms.has(k) || !ts.has(k))) continue; out.push(x); } return out; }
  if(isObj(m) && isObj(t)){ const bo = isObj(b) ? b : {}, out = {};
    for(const k of new Set([...Object.keys(m), ...Object.keys(t)])){
      const inM = k in m, inT = k in t, inB = k in bo;
      if(inM && inT) out[k] = mergeVal(bo[k], m[k], t[k], ctx, p.concat({ k }));
      else if(inM){ if(!(inB && J(bo[k]) === J(m[k]))) out[k] = m[k]; }      // у них видалено, а тут не змінювали — видаляємо
      else if(inT){ if(!(inB && J(bo[k]) === J(t[k]))) out[k] = t[k]; } }
    return out; }
  ctx.conflicts++; if(ctx.list && ctx.list.length < 60) ctx.list.push({ p, m, t }); // що саме розійшлось: шлях до поля, обидва значення
  return ctx.mineNewer ? m : t;
}
function mergeArr(b, m, t, ctx, p){
  const bm = new Map(b.filter(isObj).map(x => [String(x.id), x])), mm = new Map(m.filter(isObj).map(x => [String(x.id), x])), tm = new Map(t.filter(isObj).map(x => [String(x.id), x]));
  const order = []; const seen = new Set(); [...m, ...t].forEach(x => { const id = isObj(x) ? String(x.id) : null; if(id != null && !seen.has(id)){ seen.add(id); order.push(id); } });
  const out = [];
  for(const id of order){ const bv = bm.get(id), mv = mm.get(id), tv = tm.get(id);
    if(mv && tv) out.push(mergeVal(bv, mv, tv, ctx, (p || []).concat({ id, rec: ctx.mineNewer ? mv : tv })));
    else if(mv){ if(!(bv && J(bv) === J(mv))) out.push(mv); }      // інший пристрій видалив незмінений запис
    else if(tv){ if(!(bv && J(bv) === J(tv))) out.push(tv); } }
  return out;
}
/* база для об’єднання: останній спільний стан кожного розділу (IndexedDB) */
const baseMem = new Map();
function bdb(){ return new Promise((res, rej) => { const r = indexedDB.open('zvcloud', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function baseSet(k, v){ baseMem.set(k, v); try { const db = await bdb(); db.transaction('kv', 'readwrite').objectStore('kv').put(v, APP + '|' + own + '|' + k); } catch(e){} }
async function baseGet(k){ if(baseMem.has(k)) return baseMem.get(k); try { const db = await bdb(); return await new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(APP + '|' + own + '|' + k); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); }); } catch(e){ return null; } }
function hasLocalChanges(){ const s = snapshot(); if(Object.entries(s.secs).some(([k, v]) => hash(v) !== meta.h[k])) return true; return Object.keys(s.scans).some(n => !meta.scans[n]); }
/* версію, яку перекрила новіша при одночасній зміні того самого запису, кладемо в хмарні копії */
async function keepConflict(x){ const enc = new TextEncoder(); const z = makeZip([{ name: ZDIR + x.key, bytes: enc.encode(x.body) }]);
  await sb.storage.from(BUCKET).upload(`${own}/${APP}/backup/${skey(`${ZIPP} ${stamp(new Date())} (${x.who}).zip`)}`, z, { upsert: true, contentType: 'application/zip' }); }

/* ---------- build 378 / 9119 105: які саме записи й поля змінили одночасно, ким і коли ---------- */
const CF_FLD = { date:'Дата', time:'Час', no:'№', num:'№', number:'№', sum:'Сума', s:'Сума', total:'Сума', amount:'Сума', payDate:'Дата оплати', shipDate:'Дата відвантаження', invDate:'Дата рахунку', paidDate:'Дата оплати', ttn:'№ ТТН', status:'Статус', items:'Товари', qty:'Кількість', price:'Ціна', name:'Назва', title:'Назва', art:'Артикул', unit:'Од.', ukt:'УКТ ЗЕД', note:'Примітка', comment:'Коментар', customerId:'Покупець', supplierId:'Постачальник', empId:'Працівник', paid:'Оплачено', cancel:'Скасовано', reason:'Причина', phone:'Телефон', city:'Місто', branch:'Відділення', region:'Область', courier:'Перевізник', platform:'Платформа', payT:'Тип оплати', noShip:'Без відправлення', done:'Виконано', text:'Текст', t:'Текст', d:'Дата', kind:'Вид', pointId:'Точка', fopId:'ФОП', inBook:'У Книзі', payable:'До оплати', mkFc:'Фіскалізовано', orderId:'Замовлення' };
const cfFld = k => CF_FLD[k] || String(k);
function cfRecName(x){ if(!isObj(x)) return '';
  if(x.customerId != null && x.customerId !== ''){ const c = (S.data.customers || []).find(y => String(y.id) === String(x.customerId)); const d = x.date && typeof fmtD === 'function' && /^\d{4}-\d\d-\d\d/.test(x.date) ? fmtD(x.date.slice(0, 10)) : x.date || '';
    return [x.no != null && x.no !== '' ? '№ ' + x.no : '', d, c ? 'покупець ' + (c.name || '') : ''].filter(Boolean).join(' · '); }
  if((x.name || x.art) && x.qty != null) return [x.name || x.art, '× ' + x.qty].join(' ');
  return typeof recLabel === 'function' ? recLabel(x) : ''; }
function cfVal(v, k){ if(v === undefined) return '(немає)'; if(v === null || v === '') return '(порожньо)'; if(v === true) return 'так'; if(v === false) return 'ні';
  if(k === 'customerId' || k === 'supplierId'){ const L = k === 'customerId' ? S.data.customers : S.data.suppliers; const c = (L || []).find(y => String(y.id) === String(v)); if(c && c.name) return c.name; }
  if(Array.isArray(v)) return v.length ? v.slice(0, 8).map(x => isObj(x) ? (x.name || x.art ? [x.name || x.art, x.qty != null ? '× ' + x.qty : '', x.price != null ? 'по ' + x.price : ''].filter(Boolean).join(' ') : cfRecName(x) || J(x).slice(0, 60)) : String(x)).join('; ') + (v.length > 8 ? '; … ще ' + (v.length - 8) : '') : '(порожньо)';
  if(isObj(v)) return cfRecName(v) || J(v).slice(0, 120);
  const s = String(v); return /^\d{4}-\d\d-\d\d$/.test(s) && typeof fmtD === 'function' ? fmtD(s) : s.slice(0, 160); }
function cfItem(key, c, mineNewer){
  if(c.whole) return { whole: 1, grp: secTitle(key), label: '', field: 'увесь розділ', keep: '', other: '' };
  const p = c.p || []; const ri = p.findIndex(x => x.rec); let list = '', rec = null, id = null, fp;
  if(ri >= 0){ rec = p[ri].rec; id = p[ri].id; for(let i = ri - 1; i >= 0; i--) if(p[i].k != null){ list = p[i].k; break; } fp = p.slice(ri + 1); }
  else { fp = p; list = p.length && p[0].k != null ? p[0].k : ''; }
  const lastK = [...fp].reverse().find(x => x.k != null); const fk = lastK ? lastK.k : '';
  const field = fp.map(x => x.rec ? (cfRecName(x.rec) || 'рядок') : cfFld(x.k)).join(' → ');
  const keep = mineNewer ? c.m : c.t, other = mineNewer ? c.t : c.m; const raw = J(other);
  return { list, grp: (typeof REC_GRP !== 'undefined' && REC_GRP[list]) || list || secTitle(key), id, label: rec ? cfRecName(rec) : '', field: field || cfFld(list),
    keep: cfVal(keep, fk), other: cfVal(other, fk), raw: raw !== undefined && raw.length < 20000 ? other : undefined, path: p.map(x => x.rec ? { id: x.id } : { k: x.k }) }; }
function cfEntry(r, m, mineNewer, ltsN){
  const me = { who: ((typeof devName === 'function' && devName()) || deviceLabel()) + (email ? ' · ' + email : ''), at: ltsN }, them = { who: r.dev || 'інший пристрій', at: Number(r.ts) || 0 };
  const seen = new Set(), items = [];
  (m.list || []).forEach(c => { const it = cfItem(r.key, c, mineNewer); const sig = J(it.path || []) + it.field; if(seen.has(sig)) return; seen.add(sig); items.push(it); });
  return { id: 'cf' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), key: r.key, kept: mineNewer ? 'me' : 'them', me, them, items }; }
const CF_K = () => APP + '|' + own + '|conflicts';
async function cfLoad(){ try { const db = await bdb(); return await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(CF_K()); q.onsuccess = () => res(Array.isArray(q.result) ? q.result : []); q.onerror = () => res([]); }); } catch(e){ return []; } }
async function cfSave(L){ try { const db = await bdb(); db.transaction('kv', 'readwrite').objectStore('kv').put(L, CF_K()); } catch(e){} }
async function cfAdd(xs){ if(!xs.length) return; const since = Date.now() - 60 * 864e5; const L = (await cfLoad()).filter(x => x.at > since); await cfSave([...xs, ...L].slice(0, 50)); }
/* повернути «іншу» версію одного поля: шлях від кореня розділу (ключі S.data і id записів) */
function cfRestore(it){ const P = it.path || []; if(it.raw === undefined || !P.length || P[0].k == null || P[P.length - 1].k == null) return false;
  let c = S.data; for(let i = 0; i < P.length - 1; i++){ const x = P[i]; c = x.k != null ? (c ? c[x.k] : null) : (Array.isArray(c) ? c.find(y => y && String(y.id) === x.id) : null); if(!c || typeof c !== 'object') return false; }
  c[P[P.length - 1].k] = JSON.parse(JSON.stringify(it.raw)); save(); safeRender(); return true; }
const cfCanOpen = it => !!(it.id != null && it.list && typeof window.zvOpenRec === 'function' && window.zvOpenRec(it.list, it.id, true));
const cfWho = (e, side) => { const x = side === 'me' ? e.me : e.them; return `${side === 'me' ? 'цей пристрій' : 'інший пристрій'}: ${H(x.who || '?')}${x.at ? ', ' + H(dS(x.at)) : ''}`; };
function cfSum(it){ return `<b>${H(it.grp)}${it.label ? ': ' + H(it.label) : ''}</b>${it.whole ? ' — увесь розділ' : ` — поле «${H(it.field)}»: залишено «${H(it.keep)}», інша версія «${H(it.other)}»`}`; }
function cfHtml(e){ const other = e.kept === 'me' ? 'them' : 'me';
  return `<div class="zc-cf" style="border-top:1px solid #e3e6ee;padding:8px 0"><div style="font-weight:700">${H(dS(e.at))} · розділ «${H(secTitle(e.key))}»</div>
    <div class="hint" style="font-size:12.5px;margin:2px 0 4px">Залишено зміну, яку зробив ${cfWho(e, e.kept)}. Інша версія — ${cfWho(e, other)}; її збережено в «Резервних копіях у хмарі» з позначкою «${e.kept === 'me' ? 'інший пристрій' : 'цей пристрій'}».</div>
    ${e.items.map((it, i) => `<div style="margin:4px 0 6px 10px">${cfSum(it)}${it.done ? ' <span class="hint">— іншу версію повернуто ' + H(dS(it.done)) + '</span>' : ''}
      <div style="margin-top:3px;display:flex;gap:6px;flex-wrap:wrap">${cfCanOpen(it) ? `<button class="btn" data-cfo="${H(e.id)}|${i}">Відкрити запис</button>` : ''}${it.raw !== undefined && !it.whole && !it.done ? `<button class="btn" data-cfr="${H(e.id)}|${i}" title="Поставити в це поле значення з іншої версії (решта запису не змінюється)">Повернути іншу версію</button>` : ''}</div></div>`).join('')}</div>`; }
async function cfUi(only){ const L = only || await cfLoad(); let d = $('zcCf'); if(!d){ d = document.createElement('div'); d.id = 'zcCf'; document.body.appendChild(d); }
  const close = () => d.remove();
  d.innerHTML = `<div class="zc-box" style="max-width:820px"><h2>Одночасні зміни записів</h2><p class="hint">Той самий запис змінили на двох пристроях (або двоє користувачів), поки один з них ще не отримав зміни іншого. Залишається пізніша зміна. Тут видно, що саме розійшлось. «Відкрити запис» показує його в програмі, «Повернути іншу версію» ставить у поле значення з іншої версії.</p>
    <div style="max-height:56vh;overflow:auto;font-size:13px;margin-bottom:12px">${L.length ? L.map(cfHtml).join('') : '<p>Одночасних змін не було.</p>'}</div>
    <div class="zc-row"><button class="btn primary" id="zcCfX">Закрити</button></div></div>`;
  $('zcCfX').onclick = close;
  const find = v => { const [eid, i] = v.split('|'); const e = L.find(x => x.id === eid); return e ? { e, it: e.items[+i] } : {}; };
  d.querySelectorAll('[data-cfo]').forEach(b => b.onclick = () => { const { it } = find(b.dataset.cfo); if(!it) return; close(); try { if(!window.zvOpenRec(it.list, it.id)) alert('Запис не знайдено: можливо, його видалено.'); } catch(e){ alert(e.message || e); } });
  d.querySelectorAll('[data-cfr]').forEach(b => b.onclick = async () => { const { e, it } = find(b.dataset.cfr); if(!it) return;
    if(!b.dataset.armed){ b.dataset.armed = 1; b.textContent = `Поставити «${it.other}»? Ще раз`; return; }
    if(!cfRestore(it)){ alert('Не вдалося: запису або поля вже немає.'); return; }
    it.done = Date.now(); const all = await cfLoad(); const x = all.find(y => y.id === e.id); if(x){ x.items = e.items; await cfSave(all); } cfUi(only); }); }
C.conflicts = cfLoad; C.cfUi = cfUi;

/* ---------- build 322: захист від масового видалення й попередження про пам'ять браузера ---------- */
/* «кореневі» записи розділу: об’єкти з id, що не лежать усередині іншого запису (рядки товарів замовлення не рахуються окремо) */
function recRoots(str){ const out = new Map(); let o; try { o = JSON.parse(str); } catch(e){ return out; }
  const lbl = x => [x.name || x.title || x.what || x.supName || x.fio || '', x.no != null ? '№' + x.no : x.num || '', (x.date && typeof fmtD === 'function' ? fmtD(x.date) : x.date) || '', x.sum != null ? x.sum : ''].filter(v => v !== '' && v != null).join(' · ').slice(0, 90);
  const walk = (v, inRec) => { if(Array.isArray(v)) return v.forEach(x => walk(x, inRec)); if(!v || typeof v !== 'object') return;
    const rec = v.id != null && (typeof v.id === 'string' || typeof v.id === 'number');
    if(rec && !inRec) out.set(String(v.id), lbl(v));
    Object.keys(v).forEach(k => walk(v[k], inRec || rec)); };
  walk(o, false); return out; }
const DEL_MIN = 2; // стільки й більше записів розділу зникає за одне збереження — спершу питаємо
async function delGuard(changed){ if(st.allowDel || panOnly || tokMode()) return changed; st.okDel = st.okDel || {};
  const hits = [];
  for(const x of changed){ if(st.okDel[x.k] === x.h) continue; if(st.allowDelK && st.allowDelK.delete(x.k)) continue; /* дозвіл програми — на одне збереження розділу */ const base = await baseGet(x.k); if(!base) continue;
    const b = recRoots(base); if(b.size < DEL_MIN) continue; const m = recRoots(x.v); let gone = [...b].filter(([id]) => !m.has(id));
    if(secTitle(x.k) === 'Журнал змін') gone = logTrimOk(base, x.v, gone);
    if(gone.length >= DEL_MIN) hits.push({ ...x, base, gone }); }
  if(!hits.length) return changed;
  const held = new Set(hits.map(x => x.k)); if(!st.delAsk) askDel(hits);
  return changed.filter(x => !held.has(x.k)); }
/* build 399: «Журнал змін» тримає останні 5000 записів; найстаріші, що відпали при обрізанні, — не видалення */
function logTrimOk(base, cur, gone){ const ts = e => Number(e && e.t) || Date.parse(e && e.at) || 0;
  let B, M; try { B = JSON.parse(base).chLog; M = JSON.parse(cur).chLog; } catch(e){ return gone; }
  if(!Array.isArray(B) || !Array.isArray(M) || !M.length) return gone;
  const oldest = Math.min(...M.map(ts)), bt = new Map(B.filter(e => e && e.id != null).map(e => [String(e.id), ts(e)]));
  return gone.filter(([id]) => !(bt.has(id) && bt.get(id) <= oldest)); }
function secTitle(k){ return String(k).split('/')[0]; }
const zapN = n => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? 'запис' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'записи' : 'записів');
async function keepRemoved(hits){ const enc = new TextEncoder(); const z = makeZip(hits.map(x => ({ name: ZDIR + x.k, bytes: enc.encode(x.base) })));
  await sb.storage.from(BUCKET).upload(`${own}/${APP}/backup/${skey(`${ZIPP} ${stamp(new Date())} (перед видаленням).zip`)}`, z, { upsert: true, contentType: 'application/zip' }); }
function askDel(hits){ st.delAsk = true; keepRemoved(hits).catch(e => console.warn('keepRemoved', e));
  let d = $('zcDel'); if(!d){ d = document.createElement('div'); d.id = 'zcDel'; document.body.appendChild(d); }
  const n = hits.reduce((a, x) => a + x.gone.length, 0);
  d.innerHTML = `<div class="zc-box"><h2>Видалити ${zapN(n)}?</h2><p>Під час збереження в хмару з розділ${hits.length > 1 ? 'ів' : 'у'} зникає кілька записів одразу. Якщо ви їх не видаляли самі (наприклад, програма була відкрита давно або на іншому пристрої вносили нові дані), натисніть «Ні».</p>
    <div style="max-height:40vh;overflow:auto;font-size:13px;margin-bottom:12px">${hits.map(x => `<div style="font-weight:700;margin:6px 0 2px">${H(secTitle(x.k))} — ${x.gone.length}</div><ul style="margin:0;padding-left:18px">${x.gone.slice(0, 12).map(([id, l]) => `<li>${H(l || 'запис ' + id)}</li>`).join('')}${x.gone.length > 12 ? `<li>і ще ${x.gone.length - 12}</li>` : ''}</ul>`).join('')}</div>
    <p class="hint" style="font-size:12.5px">Версію до видалення в будь-якому разі збережено в «Дані» → «Резервні копії в хмарі» (позначка «перед видаленням»).</p>
    <div class="zc-row"><button class="btn primary" id="zcDelNo">Ні, повернути записи з хмари</button><button class="btn" id="zcDelYes">Так, я їх видалив(ла)</button></div></div>`;
  const done = () => { d.remove(); st.delAsk = false; schedulePush(300); };
  $('zcDelYes').onclick = () => { const { secs } = snapshot(); hits.forEach(x => { if(secs[x.k] != null) st.okDel[x.k] = hash(secs[x.k]); }); done(); };
  $('zcDelNo').onclick = () => { hits.forEach(x => applySection(x.k, x.base)); S.data = norm(S.data); lsSave(); safeRender(); done(); }; }
/* пам’ять браузера (localStorage): Chrome і Firefox дають сайту близько 5 млн символів */
const LS_CAP = 5e6;
function lsUsed(){ let n = 0; try { for(let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); n += k.length + (localStorage.getItem(k) || '').length; } } catch(e){} return n; }
function storeCheck(fail){ let pct = Math.round(lsUsed() / LS_CAP * 100); if(pct >= 70 && autoClean()) pct = Math.round(lsUsed() / LS_CAP * 100); st.store = { pct, fail: !!fail || !!meta.noCache };
  if((st.store.fail || pct >= 80) && !(st.note && st.note.kind === 'storage' && st.note.pct === pct && st.note.fail === st.store.fail)){ st.note = { kind: 'storage', pct, fail: st.store.fail }; renderBannerC(); }
  else if(!st.store.fail && pct < 80 && st.note && st.note.kind === 'storage'){ st.note = null; renderBannerC(); }
  clearChip(); }
/* build 323: автоматичне очищення пам'яті браузера. Займають місце кеші даних обох програм у localStorage (одна адреса сайту — спільна пам'ять)
   і їхні старі копії «…-prev». У хмарній версії «-prev» не потрібні (відкат робиться з «Резервних копій у хмарі»), тому прибираються завжди.
   Кеш поточної програми прибирається лише вручну кнопкою, коли все збережено в хмарі; після перезапуску дані беруться з хмари. */
const PREV_KEYS = ['grafik-data-prev', 'z9119-data-prev'];
function autoClean(){ let n = 0; PREV_KEYS.concat(APPC.prevKey ? [APPC.prevKey] : []).forEach(k => { try { const v = localStorage.getItem(k); if(v != null){ n += k.length + v.length; localStorage.removeItem(k); } } catch(e){} });
  if(n) console.info('autoClean: звільнено', n, 'символів'); return n; }
async function clearCache(btn){ if(hasLocalChanges() && !st.busy){ try { await push(); } catch(e){} }
  if(hasLocalChanges() || st.busy){ schedulePush(100); alert('Зачекайте, поки з’явиться «Збережено в хмарі», і натисніть ще раз: на цьому пристрої є зміни, ще не збережені в хмарі.'); return; }
  if(btn && !btn.dataset.armed){ btn.dataset.armed = 1; btn.innerHTML = '<span class="zc-zic">🧹</span><span class="zc-ztx"><b>Очистити й перезавантажити?</b><br><span class="zc-zat">натисніть ще раз</span></span>'; setTimeout(() => { delete btn.dataset.armed; clearChip(); }, 6000); return; }
  st.clearing = true; autoClean(); try { localStorage.removeItem(LSK); localStorage.removeItem(CM_KEY); } catch(e){}
  await cacheDel(); meta.h = {}; delete meta.noCache; saveMeta(); location.reload(); }
/* build 325: «Знайти зниклі записи» — переглядає хмарні копії за останні дні й показує записи (об’єкти з id), яких зараз немає.
   Нічого не видаляє і не замінює: вибрані записи лише додаються назад у те саме місце розділу. */
function recRootsP(str){ const out = []; let o; try { o = JSON.parse(str); } catch(e){ return out; }
  // шлях — ключі від кореня розділу до масиву (або об’єкта), де лежить запис; записи всередині інших записів не беремо
  const walk0 = (v, path) => { if(Array.isArray(v)){ v.forEach(x => { if(x && typeof x === 'object' && !Array.isArray(x) && x.id != null) out.push({ id: String(x.id), path: path.slice(), arr: true, obj: x }); }); return; }
    if(!v || typeof v !== 'object') return; if(v.id != null && path.length){ out.push({ id: String(v.id), path: path.slice(0, -1), key: path[path.length - 1], arr: false, obj: v }); return; }
    Object.keys(v).forEach(k => walk0(v[k], path.concat(k))); };
  walk0(o, []); return out; }
const REC_GRP = { invoices:'Накладні', suppliers:'Постачальники', contracts:'Договори', payments:'Платежі', expTypes:'Картки витрат', payItems:'Статті оплат', incOps:'Операції з виписок і ПРРО', tr:'Рух по рахунку СЕА ПДВ', op:'Операції СЕА ПДВ', employees:'Працівники', documents:'Документи', arcCats:'Категорії архіву', absences:'Відпустки й лікарняні', bdays:'Дні народження', events:'Події календаря', checks:'Чек-листи', fills:'Заправки', cars:'Автомобілі', inv:'Вкладення', investors:'Інвестори', ops:'Ручні операції (Обігові кошти)', list:'Списання', lines:'Інші витрати точки', orders:'Замовлення', n9orders:'Замовлення 9119', n9supplies:'Надходження 9119', n9returns:'Повернення 9119', customers:'Покупці', products:'Товари', supplies:'Надходження', returns:'Повернення', arch:'Архів замовлень', rcq:'Уточнення переобліку', log:'Каса', fops:'ФОП', points:'Торгові точки', panImg:'Фото описів', tea:'Чай', drinks:'Напої', trash:'На видалення', posterAcc:'Рахунки Poster', kvvBank:'Банківські операції КВВ (гр. 9)', extra:'Пункти чек-листів', cols:'Колонки каси', rows:'Націнки', sn:'Замовлення снеків', mcTpl:'Пункти закриття місяця' };
const recGrp = x => { for(let i = x.path.length - 1; i >= 0; i--){ const k = x.path[i]; if(k === 'items' && x.path[i - 1] === 'sn') return REC_GRP.sn; if(REC_GRP[k]) return REC_GRP[k]; } return x.path[x.path.length - 1] || 'Записи'; };
const LOST_SKIP = /^Журнал змін\//; // службовий журнал — не повертаємо
function recLabel(x){ const sup = x.supplierId && (S.data.suppliers || []).find(y => y.id === x.supplierId); const emp = x.empId && (S.data.employees || []).find(y => y.id === x.empId);
  const nm = x.name || x.title || x.n || x.what || x.supName || (sup && sup.name) || x.supplier || x.fio || [x.last, x.first].filter(Boolean).join(' ') || x.text || x.note || x.descr || x.t || '';
  const d = x.date || x.d || x.paidDate || x.from || ''; const sm = x.sum != null ? x.sum : x.s != null ? x.s : x.total;
  return [nm, x.no != null && x.no !== '' ? '№' + x.no : x.num || x.number || '', emp ? (emp.short || emp.name || [emp.last, emp.first].filter(Boolean).join(' ')) : '', d ? (typeof fmtD === 'function' && /^\d{4}-\d\d-\d\d/.test(d) ? fmtD(d.slice(0, 10)) : d) : '', sm != null && sm !== '' ? (typeof money === 'function' ? money(Number(sm) || 0) + ' грн' : sm) : ''].filter(v => v !== '' && v != null).join(' · ').slice(0, 140); }
/* той самий запис міг бути перевнесений чи переімпортований з іншим id — тоді він не зник: порівнюємо за датою, сумою, номером і назвою */
function recSig(x){ const p = [x.date || x.d || '', x.sum != null ? Number(x.sum) : x.s != null ? Number(x.s) : '', String(x.no || x.num || x.number || '').toLowerCase().replace(/\s/g, '').replace(/^0+(?=.)/, ''), String(x.name || x.title || x.text || x.n || x.supplierId || x.empId || '').trim().toLowerCase()]; return p.filter(v => v !== '' && v != null).length >= 2 ? p.join('|') : null; }
async function lostScan(days, onProg, files){ let bk; if(files) bk = files; else { const list = await listBackups(); const since = Date.now() - days * 864e5;
  bk = list.filter(b => { const t = Date.parse(b.created_at || b.updated_at || ''); return !t || t >= since; }); }
  const cur = snapshot().secs, have = {}, sigs = {}; Object.keys(cur).forEach(k => { const rr = recRootsP(cur[k]); have[k] = new Set(rr.map(x => x.id)); sigs[k] = new Set(rr.map(x => { const g = recSig(x.obj); return g && x.path.join('/') + '#' + g; }).filter(Boolean)); });
  const found = new Map(); let i = 0;
  for(const b of bk){ onProg && onProg(++i, bk.length, b.name);
    let raw; try { let buf = b.buf; if(!buf){ const { data, error } = await sb.storage.from(BUCKET).download(`${own}/${APP}/backup/${skey(b.name)}`); if(error) throw error; buf = await data.arrayBuffer(); } raw = await readZip(buf); } catch(e){ console.warn('lost', b.name, e); continue; }
    const mine = Object.keys(raw).some(k => k.startsWith(ZDIR));
    for(const [f, bytes] of Object.entries(raw)){ if(mine && !f.startsWith(ZDIR)) continue; const k = f.replace(/^data(-9119)?\//, '');
      if(!/\.json$/.test(k) || isScanIdx(k) || LOST_SKIP.test(k) || cur[k] == null) continue; let txt; try { txt = new TextDecoder().decode(bytes); } catch(e){ continue; }
      for(const x of recRootsP(txt)){ const key = k + '|' + x.id; if(have[k].has(x.id) || found.has(key)) continue; const g = recSig(x.obj); if(g && sigs[k].has(x.path.join('/') + '#' + g)) continue; found.set(key, { ...x, k, from: b.name.replace(/\.zip$/, '') }); } } }
  return [...found.values()]; }
function lostApply(items){ const by = {}; items.forEach(x => (by[x.k] = by[x.k] || []).push(x)); const { secs } = snapshot(); let n = 0;
  for(const [k, xs] of Object.entries(by)){ let o; try { o = JSON.parse(secs[k]); } catch(e){ continue; }
    for(const x of xs){ let c = o; for(const p of x.path){ if(c[p] == null || typeof c[p] !== 'object') c[p] = {}; c = c[p]; }
      if(x.arr){ if(!Array.isArray(c)){ if(x.path.length){ let par = o; x.path.slice(0, -1).forEach(p => { par = par[p]; }); c = par[x.path[x.path.length - 1]] = []; } else continue; } if(!c.some(y => y && String(y.id) === x.id)){ c.push(x.obj); n++; } }
      else if(c[x.key] == null){ c[x.key] = x.obj; n++; } }
    applySection(k, JSON.stringify(o)); }
  S.data = norm(S.data); save(); safeRender(); return n; }
async function lostUi(btn, files){ const d0 = $('zcLost'); if(d0) d0.remove(); const d = document.createElement('div'); d.id = 'zcLost'; document.body.appendChild(d);
  const close = () => d.remove(); d.innerHTML = `<div class="zc-box"><h2>Пошук зниклих записів</h2><p id="zcLostP">${files ? 'Переглядаю архів…' : 'Переглядаю хмарні копії за 3 дні…'}</p></div>`;
  let items; try { items = await lostScan(3, (i, n, nm) => { const p = $('zcLostP'); if(p) p.textContent = `Переглядаю копію ${i} з ${n}: ${nm}`; }, files); }
  catch(e){ d.innerHTML = `<div class="zc-box"><h2>Не вдалося</h2><p>${H(e.message || e)}</p><div class="zc-row"><button class="btn" id="zcLostX">Закрити</button></div></div>`; $('zcLostX').onclick = close; return; }
  if(!items.length){ d.innerHTML = `<div class="zc-box"><h2>Зниклих записів не знайдено</h2><p>${files ? 'В архіві' : 'У хмарних копіях за останні 3 дні'} немає записів, яких бракує зараз.</p><div class="zc-row"><button class="btn" id="zcLostX">Закрити</button></div></div>`; $('zcLostX').onclick = close; return; }
  const by = {}; items.forEach((x, i) => { x.i = i; x.g = secTitle(x.k) + ' → ' + recGrp(x); (by[x.g] = by[x.g] || []).push(x); });
  const dt = x => String(x.obj.date || x.obj.d || x.obj.paidDate || '');
  d.innerHTML = `<div class="zc-box" style="max-width:820px"><h2>Знайдено ${zapN(items.length)}, яких зараз немає</h2><p>Вони є ${files ? 'в архіві «' + H(files[0].name) + '»' : 'в хмарних копіях за останні 3 дні'}, а зараз їх немає (записи, перевнесені з іншим кодом, і «Журнал змін» сюди не потрапляють). Розгорніть групу, перевірте й позначте, що повернути: записи лише додаються назад, нічого поточного не змінюється. Те, що ви видалили свідомо, не позначайте.</p>
    <div style="max-height:52vh;overflow:auto;font-size:13px;margin-bottom:12px">${Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([g, xs]) => `<details style="margin:4px 0"><summary style="cursor:pointer;font-weight:700"><label onclick="event.stopPropagation()"><input type="checkbox" class="zcLostS" data-g="${H(g)}"></label> ${H(g)} — ${xs.length}</summary><div style="padding:2px 0 4px 22px">${xs.sort((a, b) => dt(b).localeCompare(dt(a))).map(x => `<label style="display:block;margin:2px 0"><input type="checkbox" class="zcLostI" data-i="${x.i}" data-g="${H(g)}"> ${H(recLabel(x.obj) || 'запис ' + x.id)} <span style="color:var(--muted,#5b6475);font-size:11.5px">(копія ${H(x.from.replace(/^.*копія /, ''))})</span></label>`).join('')}</div></details>`).join('')}</div>
    <div class="zc-row"><button class="btn primary" id="zcLostGo">Повернути вибрані</button><button class="btn" id="zcLostX">Закрити</button></div></div>`;
  d.querySelectorAll('.zcLostS').forEach(c => c.onchange = () => d.querySelectorAll('.zcLostI').forEach(x => { if(x.dataset.g === c.dataset.g) x.checked = c.checked; }));
  $('zcLostX').onclick = close;
  $('zcLostGo').onclick = () => { const sel = [...d.querySelectorAll('.zcLostI:checked')].map(c => items[+c.dataset.i]); if(!sel.length){ alert('Нічого не позначено.'); return; }
    const n = lostApply(sel); d.innerHTML = `<div class="zc-box"><h2>Повернуто ${zapN(n)}</h2><p>Записи додано й зберігаються в хмару. Перевірте їх у відповідних розділах.</p><div class="zc-row"><button class="btn primary" id="zcLostX">Готово</button></div></div>`; $('zcLostX').onclick = close; }; }
/* ---------- запис у хмару ---------- */
let pushT = null;
function schedulePush(ms){ clearTimeout(pushT); pushT = setTimeout(() => push().catch(() => {}), ms == null ? 1200 : ms); }
async function push(){
  if(!sb || !uid || !C.ready || S.paused) return;
  if(st.busy){ st.again = true; return; }
  st.busy = true; st.again = false; mark(); let repeat = false;
  const tsAt = Number(S.data._ts) || Date.now();
  try {
    const { secs, scans } = snapshot();
    // скани: спершу файли, потім перелік
    const newScans = Object.entries(scans).filter(([n]) => !meta.scans[n]);
    if(newScans.length){ st.scanTotal = newScans.length; st.scanDone = 0; mark(); }
    for(const [n, f] of newScans){ const bytes = dataUrlBytes(f.data);
      const { error } = await sb.storage.from(BUCKET).upload(`${own}/${APP}/scans/${skey(n)}`, new Blob([bytes], { type: f.mime || 'application/octet-stream' }), { upsert: true, contentType: f.mime || 'application/octet-stream' });
      if(error) throw error; meta.scans[n] = 1; st.scanDone++; saveMeta(); mark(); }
    st.scanTotal = 0;
    let changed = Object.entries(secs).map(([k, v]) => ({ k, v, h: hash(v) })).filter(x => x.h !== meta.h[x.k]);
    // захист переліку сканів і файлів архіву: порожній перелік на цьому пристрої (файли ще не прочитано з браузера або їх загублено)
    // ніколи не перезаписує непорожній у хмарі — інакше документи зникають з «Архіву» на всіх пристроях
    const si = changed.find(x => isScanIdx(x.k));
    if(si && !(S.data.files || []).length){ const base = await baseGet(si.k); let n = 0; try { n = (JSON.parse(base || '[]') || []).length; } catch(e){}
      if(n){ changed = changed.filter(x => x !== si); applySection(si.k, base); S.filesReady = true; lsSave(); safeRender(); fetchScans().catch(e => console.warn(e)); } }
    changed = await delGuard(changed);
    if(changed.length){
      // хтось інший змінив ці розділи після нашого останнього отримання — спершу підтягнути
      const rem = await remoteList(changed.map(x => x.k));
      if(rem.some(r => r.hash !== meta.h[r.key] && !changed.find(x => x.k === r.key && x.h === r.hash))){ await pull(rem); repeat = true; throw 'repeat'; }
      const dev = ((typeof devName === 'function' && devName()) || deviceLabel()) + (email && !tokMode() ? ' · ' + email : ''); // хто зберіг розділ: пристрій і користувач (для повідомлень про одночасні зміни)
      const rows = changed.map(x => ({ owner: own, app: appOf(x.k), key: x.k, body: x.v, hash: x.h, ts: tsAt, dev })); const bodyOf = {}; changed.forEach(x => { bodyOf[x.k] = x.v; });
      if(tokMode()){ for(const r of rows){ if(r.key !== PAN_DIR + 'робоче.json') continue; // описи за посиланням лише читаються
          const { error } = await sb.rpc('zv_pan_put', { p_token: panTok, p_key: r.key, p_body: r.body, p_hash: r.hash, p_ts: r.ts, p_dev: r.dev }); if(error) throw error; meta.h[r.key] = r.hash; await baseSet(r.key, bodyOf[r.key]); } saveMeta(); }
      else for(let i = 0; i < rows.length; i += 4){ const part = rows.slice(i, i + 4);
        const { error } = await sb.from(TABLE).upsert(part, { onConflict: 'owner,app,key' }); if(error) throw error;
        for(const r of part){ meta.h[r.key] = r.hash; await baseSet(r.key, bodyOf[r.key]); } saveMeta(); }
    }
    if((Number(S.data._ts) || 0) <= tsAt){ S.data._savedTs = S.data._ts; }
    S.data._savedAt = new Date().toISOString(); lsSave();
    if(!st.delAsk) st.allowDel = false;
    st.err = null; st.offline = false; st.retryN = 0; st.lastOk = Date.now(); meta.lastOk = st.lastOk; saveMeta();
    if(!panOnly){ dailyBackup().catch(e => console.warn('backup', e));
    autoReport().catch(e => console.warn('report', e)); }
  } catch(e){ if(!repeat) failed(e); }
  finally { st.busy = false; mark(); if(repeat) schedulePush(50); else if(st.again) schedulePush(300); }
}
function isNet(e){ const m = String(e && (e.message || e) || ''); return !navigator.onLine || /fetch|network|Failed to|Load failed|timeout|NetworkError/i.test(m); }
function isAuth(e){ const m = String(e && (e.message || e.code || e) || ''); return /JWT|jwt|401|not authenticated|invalid claim|refresh/i.test(m) || (e && (e.status === 401 || e.code === 'PGRST301')); }
function failed(e){ console.warn('cloud', e);
  if(isNet(e)){ st.offline = true; st.err = null; }
  else if(isAuth(e)){ st.err = 'Потрібно увійти знову.'; sb.auth.getSession().then(({ data }) => { if(!data.session) showLogin(); }); }
  else st.err = (e && (e.message || e.error_description)) || String(e);
  st.retryN++; schedulePush(Math.min(60, [3, 5, 10, 20, 30][st.retryN - 1] || 60) * 1000); }
function deviceLabel(){ const u = navigator.userAgent; return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'пристрій'; }

/* ---------- хмарні резервні копії ---------- */
async function zipNow(withScans){ if(typeof ensureFiles === 'function') await ensureFiles(); const files = dataToFiles(), enc = new TextEncoder(), ents = [];
  for(const [k, v] of Object.entries(files)){ if(SCAN_RE.test(k)){ if(withScans && v && v.data) ents.push({ name: ZDIR + k, bytes: dataUrlBytes(v.data) }); continue; } ents.push({ name: ZDIR + k, bytes: enc.encode(v) }); }
  if(withScans && APP === 'z9119') await addScans(cretScans(files[CRET_KEY]), APP, ZDIR.slice(0, -1), ents);
  return makeZip(ents); }
async function dailyBackup(force){ const today = dayKey(new Date()); if(!force && meta.bkDay === today) return;
  let z, name; if(MAIN){ z = (await zipAllApps(false)).zip; name = `${ALLZIP} ${stamp(new Date())}.zip`; } else { z = await zipNow(false); name = `${ZIPP} ${stamp(new Date())}.zip`; }
  const { error } = await sb.storage.from(BUCKET).upload(`${own}/${APP}/backup/${skey(name)}`, z, { upsert: true, contentType: 'application/zip' }); if(error) throw error;
  meta.bkDay = today; meta.bkAt = Date.now(); saveMeta(); zipChip();
  const list = await listBackups(); list.slice(BK_KEEP).forEach(b => sb.storage.from(BUCKET).remove([`${own}/${APP}/backup/${b.key}`]));
  return name; }
async function listBackups(){ const { data, error } = await sb.storage.from(BUCKET).list(`${own}/${APP}/backup`, { limit: 200, sortBy: { column: 'name', order: 'desc' } }); if(error) throw error;
  return (data || []).filter(x => /\.zip$/i.test(x.name)).map(x => Object.assign({}, x, { key: x.name, name: sname(x.name) })).sort((a, b) => b.name.localeCompare(a.name)); }
async function downloadCloudBackup(name){ const { data, error } = await sb.storage.from(BUCKET).download(`${own}/${APP}/backup/${skey(name)}`); if(error) throw error; saveBlob(data, name); }
async function restoreCloudBackup(name){ const { data, error } = await sb.storage.from(BUCKET).download(`${own}/${APP}/backup/${skey(name)}`); if(error) throw error; await importZip(await data.arrayBuffer(), true); }
function saveBlob(b, name){ const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
/* 9119 build 164: скани документів повернень від покупців (n9cret[].files) лежать лише в сховищі й читаються, коли їх відкривають */
const CRET_KEY = 'Замовлення 9119/замовлення-9119.json', scanPath = (app, n) => `${own}/${app}/scans/${skey(n)}`;
const cretScans = body => { try { return (JSON.parse(body).n9cret || []).flatMap(r => (r && r.files) || []).filter(f => f && f.file); } catch(e){ return []; } };
C.scan = {
  put: async (n, blob, type) => { const { error } = await sb.storage.from(BUCKET).upload(scanPath(APP, n), blob.type === type ? blob : new Blob([blob], { type }), { upsert: true, contentType: type }); if(error) throw error; },
  get: async n => { const { data, error } = await sb.storage.from(BUCKET).download(scanPath(APP, n)); if(error) throw error; return data; },
  del: async n => { const { error } = await sb.storage.from(BUCKET).remove([scanPath(APP, n)]); if(error) throw error; } };
async function addScans(list, app, dir, ents){ let n = 0; for(const m of list){ try { const { data: b } = await sb.storage.from(BUCKET).download(scanPath(app, m.file)); if(b){ ents.push({ name: dir + '/Скани/' + m.file, bytes: new Uint8Array(await b.arrayBuffer()) }); n++; } } catch(e){ console.warn('scan zip', m.file, e); } } return n; }
/* одна ZIP-копія всіх програм: поточна — з пристрою (зі сканами), інші — з хмари, кожна у своїй папці */
async function appEntries(a, ents, enc, withScans){ const { data, error } = await sb.from(TABLE).select('key').eq('owner', own).eq('app', a.app); if(error) throw error;
  const keys = (data || []).map(r => r.key); let n = 0, sc = 0, idx = null, crS = [];
  for(let i = 0; i < keys.length; i += 4){ const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body').eq('owner', own).eq('app', a.app).in('key', keys.slice(i, i + 4)); if(e2) throw e2;
    (rows || []).forEach(r => { if(r.body == null) return; ents.push({ name: a.zipDir + '/' + r.key, bytes: enc.encode(r.body) }); n++; if(isScanIdx(r.key)) idx = r.body; if(a.app === 'z9119' && r.key === CRET_KEY) crS = cretScans(r.body); }); }
  if(withScans) sc += await addScans(crS, a.app, a.zipDir, ents);
  if(idx && withScans){ let list = []; try { list = JSON.parse(idx); } catch(e){}
    for(const m of (Array.isArray(list) ? list : [])){ if(!m || !m.file) continue; try { const { data: b } = await sb.storage.from(BUCKET).download(`${own}/${a.app}/scans/${skey(m.file)}`); if(b){ ents.push({ name: a.zipDir + '/Скани/' + m.file, bytes: new Uint8Array(await b.arrayBuffer()) }); sc++; } } catch(e){} } }
  return { files: n, scans: sc }; }
async function zipAllApps(withScans = true){ if(typeof ensureFiles === 'function') await ensureFiles(); const enc = new TextEncoder(), ents = [], info = [], fail = [];
  for(const a of ZV_APPS){
    if(a.app === APP){ const files = dataToFiles(); let n = 0, sc = 0;
      for(const [k, v] of Object.entries(files)){ if(SCAN_RE.test(k)){ if(withScans && v && v.data){ ents.push({ name: ZDIR + k, bytes: dataUrlBytes(v.data) }); sc++; } continue; } ents.push({ name: ZDIR + k, bytes: enc.encode(v) }); n++; }
      info.push({ app: a.app, title: a.title, dir: a.zipDir, files: n, scans: sc, from: 'пристрій' }); continue; }
    try { const r = await appEntries(a, ents, enc, withScans); info.push(Object.assign({ app: a.app, title: a.title, dir: a.zipDir, from: 'хмара' }, r)); if(!r.files) fail.push(`«${a.title}»: у хмарі немає даних або доступу`); }
    catch(e){ info.push({ app: a.app, title: a.title, dir: a.zipDir, error: String(e && e.message || e) }); fail.push(`«${a.title}»: ${isNet(e) ? 'немає інтернету' : (e.message || e)}`); } }
  ents.push({ name: 'копія.json', bytes: enc.encode(JSON.stringify({ type: 'zv-all-apps', created: new Date().toISOString(), by: email, apps: info,
    note: 'Одна копія всіх програм. Кожна програма у своїй папці; відновлюйте цей самий файл у кожній програмі: Дані → «Відновити з архіву на пристрої…», програма бере лише свою папку.' }, null, 1)) });
  return { zip: makeZip(ents), fail }; }
async function downloadZipAll(){ if(MAIN){ const r = await zipAllApps(); saveBlob(r.zip, `${ALLZIP} ${stamp(new Date())}.zip`); meta.zipAt = Date.now(); saveMeta(); try { if(typeof zipMark === 'function') zipMark(); } catch(e){} zipChip(); const zl = $('zcZipLast'); if(zl) zl.innerHTML = zipLastText();
    if(r.fail.length) alert('ZIP-копію збережено, але без частини програм:\n' + r.fail.join('\n')); return; }
  const z = await zipNow(true); saveBlob(z, `${ZIPP} ${stamp(new Date())}.zip`); meta.zipAt = Date.now(); saveMeta(); try { if(typeof zipMark === 'function') zipMark(); } catch(e){} zipChip(); const zl = $('zcZipLast'); if(zl) zl.innerHTML = zipLastText(); }
/* щоденна ZIP-копія собі на пристрій: кнопка в шапці з часом останньої копії */
const zz = { busy:false, bkChecked:false };
function relDay(t){ if(!t) return ''; const d = new Date(t), n = new Date(), y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
  return d.toDateString() === n.toDateString() ? 'сьогодні о ' + tS(t) : d.toDateString() === y.toDateString() ? 'вчора о ' + tS(t) : dS(t); }
function zipLastText(){ return `Остання ZIP-копія собі на цей пристрій: <b>${meta && meta.zipAt ? H(relDay(meta.zipAt)) : 'ще не робили'}</b>.${meta && meta.bkAt ? ' Остання автоматична копія в хмарі: <b>' + H(relDay(meta.bkAt)) + '</b>.' : ''}`; }
async function checkBkAt(){ if(zz.bkChecked || !sb || !C.ready || !own) return; zz.bkChecked = true;
  try { const l = await listBackups(); const t = l[0] && Date.parse(l[0].created_at || l[0].updated_at || ''); if(t && t > (meta.bkAt || 0)){ meta.bkAt = t; saveMeta(); zipChip(); } } catch(e){ zz.bkChecked = false; } }
async function zipToday(){ if(zz.busy) return; zz.busy = true; zipChip();
  try { if((Number(S.data._ts)||0) > (Number(S.data._savedTs)||0) && !st.offline) { try { await push(); } catch(e){} } await downloadZipAll(); }
  catch(e){ alert('Не вдалося зробити ZIP-копію: ' + (e.message || e)); }
  finally { zz.busy = false; zipChip(); } }
function clearChip(){ const ss = $('saveState'); if(!ss || !meta) return; let b = $('zcClearH');
  if(!uid || !C.ready || panOnly || tokMode()){ if(b) b.remove(); return; }
  const prev = $('zcDayZip') || $('zcUsage') || ss;
  if(!b){ b = document.createElement('button'); b.id = 'zcClearH'; b.type = 'button'; b.onclick = () => clearCache(b).catch(e => alert(e.message || e)); prev.after(b); }
  else if(b.previousElementSibling !== prev) prev.after(b);
  const fail = st.store && st.store.fail; b.className = 'zc-uchip zc-zchip' + (fail ? ' zc-uc-warn' : '');
  b.title = 'Прибрати копію даних з пам’яті браузера на цьому пристрої й завантажити все з хмари (лише коли все збережено). Старі копії програма прибирає сама.';
  if(!b.dataset.armed) b.innerHTML = `<span class="zc-zic">🧹</span><span class="zc-ztx"><b>Очистити пам’ять браузера</b><br><span class="zc-zat">${fail ? 'копію не збережено' : 'заповнено ' + (st.store ? st.store.pct : 0) + '%'}</span></span>`; }
function zipChip(){ const ss = $('saveState'); if(!ss || !meta) return; let b = $('zcDayZip');
  if(!MAIN || !uid || !C.ready || panOnly){ if(b) b.remove(); return; }
  if(!b){ b = document.createElement('button'); b.id = 'zcDayZip'; b.type = 'button'; b.onclick = zipToday; ($('zcUsage') || ss).after(b); }
  else if(b.previousElementSibling !== ($('zcUsage') || ss)) ($('zcUsage') || ss).after(b);
  const at = meta.zipAt, today = at && new Date(at).toDateString() === new Date().toDateString();
  b.className = 'zc-uchip zc-zchip ' + (zz.busy ? '' : today ? 'zc-zok' : 'zc-uc-warn');
  b.innerHTML = `<span class="zc-zic">${zz.busy ? '⏳' : today ? '✓' : '⬇'}</span><span class="zc-ztx"><b>${zz.busy ? 'Готую ZIP-копію…' : today ? 'ZIP-копію зроблено' : 'Зробити щоденну ZIP копію'}</b><br><span class="zc-zat">${at ? 'Остання копія: ' + H(relDay(at)) : 'Копію ще не робили'}</span></span>`;
  b.title = (today ? 'Сьогоднішню ZIP-копію вже завантажено. Натисніть, щоб завантажити ще одну.' : 'Завантажити на цей пристрій одну копію всіх програм (' + ZV_APPS.map(a => '«' + a.title + '»').join(', ') + ') зі сканами (.zip). Робіть її щодня.')
    + '\nОстання копія на цьому пристрої: ' + (at ? relDay(at) : 'ще не робили') + (meta.bkAt ? '\nОстання автоматична копія в хмарі: ' + relDay(meta.bkAt) : '');
  checkBkAt(); }

/* ---------- імпорт архіву (перенесення даних і відновлення) ---------- */
let arcScans = []; // 9119: скани з архіву — після відновлення повертаються у сховище
async function readArchive(buf){ const raw = await readZip(buf), files = {}; const mine = Object.keys(raw).some(k => k.startsWith(ZDIR)); // у спільній копії всіх програм — лише своя папка
  Object.keys(raw).forEach(k => { if(mine && !k.startsWith(ZDIR)) return; files[k.replace(/^data(-9119)?\//, '')] = raw[k]; });
  // скани, яких немає в архіві (хмарна копія без сканів), беремо з хмари
  const idxRaw = files['Скани/скани.json']; let D;
  if(idxRaw && sb && own){ let idx = []; try { idx = JSON.parse(new TextDecoder().decode(idxRaw)); } catch(e){}
    for(const m of idx){ const p = 'Скани/' + m.file; if(!files[p]){ try { const { data } = await sb.storage.from(BUCKET).download(`${own}/${APP}/scans/${skey(m.file)}`); if(data) files[p] = new Uint8Array(await data.arrayBuffer()); } catch(e){} } } }
  D = norm(filesToData(p => files[p])); arcScans = Object.keys(files).filter(k => APP === 'z9119' && SCAN_RE.test(k)).map(k => [k.slice(k.indexOf('/') + 1), files[k]]);
  return D; }
function summary(D){ const n = (k) => Array.isArray(D[k]) ? D[k].length : 0;
  return APPC.summary ? APPC.summary(D, n) : [['ФОП', n('fops')], ['працівників', n('employees')], ['документів', n('documents')], ['накладних', n('invoices')], ['платежів', n('payments')], ['сканів', n('files')]].filter(x => x[1]).map(x => x[0] + ' ' + x[1]).join(', '); }
function looksEmpty(D){ return APPC.isEmpty ? APPC.isEmpty(D) : !((D.fops || []).length || (D.employees || []).length); }
async function importZip(buf, isRestore){ const D = await readArchive(buf);
  if(looksEmpty(D)) throw new Error(`В архіві немає даних «${TITLE}». Оберіть архів «${ZIPP} ….zip».`);
  if(isRestore && C.ready){ try { await dailyBackup(true); } catch(e){} }
  try { localStorage.setItem(APPC.prevKey || 'grafik-data-prev', JSON.stringify(S.data, (k, v) => k === 'files' ? undefined : v)); } catch(e){}
  st.allowDel = true; S.data = D; S.data._savedTs = 0; save(); try { if(typeof markStart === 'function') markStart(); } catch(e){}
  for(const [n, b] of arcScans){ const f = cretScans(JSON.stringify(D)).find(x => x.file === n); if(!f) continue; try { await C.scan.put(n, new Blob([b]), { pdf:'application/pdf', png:'image/png', webp:'image/webp', heic:'image/heic' }[n.split('.').pop()] || 'image/jpeg'); } catch(e){ console.warn('scan restore', n, e); } }
  safeRender(); return D; }

/* ---------- вхід ---------- */
const CSS = `
#zcNewVer{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:10001;display:flex;flex-wrap:wrap;align-items:center;gap:10px;max-width:calc(100vw - 24px);padding:10px 12px 10px 16px;border-radius:12px;background:#1f2a44;color:#fff;box-shadow:0 8px 28px rgba(0,0,0,.3);font-size:14px}
#zcNewVer .btn{margin:0}#zcNewVer #zcNewVerX{background:transparent;color:#fff;border-color:rgba(255,255,255,.35)}
#zcNewVerMsg{flex-basis:100%;font-size:12.5px;color:#ffd99a}
@media print{#zcNewVer{display:none}}
#zcOv{position:fixed;inset:0;z-index:9999;background:rgba(20,24,35,.55);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px}
#zcDel{position:fixed;inset:0;z-index:9998;background:rgba(20,24,35,.55);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px}
#zcLost{position:fixed;inset:0;z-index:9998;background:rgba(20,24,35,.55);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px}
#zcLost .zc-box{background:var(--panel,#fff);color:var(--text,#1d2433);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.3);padding:26px 24px;width:100%;max-width:400px;max-height:calc(100vh - 32px);overflow:auto}
#zcLost h2{margin:0 0 6px;font-size:20px}#zcLost p{margin:6px 0 14px;line-height:1.45;font-size:14px;color:var(--muted,#5b6475)}
#zcLost label{display:inline;font-size:13px;font-weight:400;margin:0}#zcLost summary{list-style:revert}#zcLost input[type=checkbox]{width:auto;margin:0 6px 0 0;vertical-align:-2px}
#zcLost input[type=email],#zcLost input[type=password]{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:10px 12px;border:1px solid var(--line,#d6dbe4);border-radius:10px;background:var(--bg,#fff);color:inherit}
#zcLost .zc-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:center}
#zcLost .zc-err{color:#c62828;font-size:13px;min-height:18px;margin-top:8px}
#zcLost .zc-link{background:none;border:0;color:var(--accent,#2f6fed);cursor:pointer;font:inherit;font-size:13px;padding:0}
#zcLost .zc-big{width:100%;justify-content:center;padding:11px 14px;font-size:15px}
#zcLost .zc-steps{margin:4px 0 8px;padding-left:20px;font-size:14px;line-height:1.5}
#zcLost .hint{font-size:12px;color:var(--muted,#5b6475);line-height:1.45}
#zcCf{position:fixed;inset:0;z-index:9998;background:rgba(20,24,35,.55);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px}
#zcCf .zc-box{background:var(--panel,#fff);color:var(--text,#1d2433);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.3);padding:26px 24px;width:100%;max-width:400px;max-height:calc(100vh - 32px);overflow:auto}
#zcCf h2{margin:0 0 6px;font-size:20px}#zcCf p{margin:6px 0 14px;line-height:1.45;font-size:14px;color:var(--muted,#5b6475)}
#zcCf .zc-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:center}
#zcCf .hint{font-size:12px;color:var(--muted,#5b6475);line-height:1.45}
#zcDel .zc-box{background:var(--panel,#fff);color:var(--text,#1d2433);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.3);padding:26px 24px;width:100%;max-width:400px;max-height:calc(100vh - 32px);overflow:auto}
#zcDel h2{margin:0 0 6px;font-size:20px}#zcDel p{margin:6px 0 14px;line-height:1.45;font-size:14px;color:var(--muted,#5b6475)}
#zcDel label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px}
#zcDel input[type=email],#zcDel input[type=password]{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:10px 12px;border:1px solid var(--line,#d6dbe4);border-radius:10px;background:var(--bg,#fff);color:inherit}
#zcDel .zc-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:center}
#zcDel .zc-err{color:#c62828;font-size:13px;min-height:18px;margin-top:8px}
#zcDel .zc-link{background:none;border:0;color:var(--accent,#2f6fed);cursor:pointer;font:inherit;font-size:13px;padding:0}
#zcDel .zc-big{width:100%;justify-content:center;padding:11px 14px;font-size:15px}
#zcDel .zc-steps{margin:4px 0 8px;padding-left:20px;font-size:14px;line-height:1.5}
#zcDel .hint{font-size:12px;color:var(--muted,#5b6475);line-height:1.45}
#zcOv .zc-box{background:var(--panel,#fff);color:var(--text,#1d2433);border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.3);padding:26px 24px;width:100%;max-width:400px;max-height:calc(100vh - 32px);overflow:auto}
#zcOv h2{margin:0 0 6px;font-size:20px}#zcOv p{margin:6px 0 14px;line-height:1.45;font-size:14px;color:var(--muted,#5b6475)}
#zcOv label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px}
#zcOv input[type=email],#zcOv input[type=password]{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:10px 12px;border:1px solid var(--line,#d6dbe4);border-radius:10px;background:var(--bg,#fff);color:inherit}
#zcOv .zc-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;align-items:center}
#zcOv .zc-err{color:#c62828;font-size:13px;min-height:18px;margin-top:8px}
body.zc-member [data-tab="data"]{display:none!important}
#zcMemBar{display:flex;gap:14px;flex-wrap:wrap;padding:6px 4px 0}#zcMemBar .zc-link{background:none;border:0;color:inherit;opacity:.8;cursor:pointer;font:inherit;font-size:12px;padding:0;text-decoration:underline}#zcMemBar .zc-link:hover{opacity:1}
#zcOv .zc-link{background:none;border:0;color:var(--accent,#2f6fed);cursor:pointer;font:inherit;font-size:13px;padding:0}
#zcOv .zc-big{width:100%;justify-content:center;padding:11px 14px;font-size:15px}
.zc-uchip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line,#d6dbe4);background:var(--panel,#fff);color:var(--muted,#5b6475);border-radius:999px;padding:4px 9px;font:inherit;font-size:12px;line-height:1;cursor:pointer;flex:none}
.zc-uchip:hover{border-color:var(--accent,#5b5bd6)}
.zc-uchip.zc-uc-warn{border-color:#f0a020;color:#9a5b00}
.zc-zchip{text-align:left;padding:4px 10px;line-height:1.2}.zc-zchip .zc-zic{font-size:14px}.zc-zchip .zc-zat{font-size:11px;opacity:.85}
.zc-zchip.zc-uc-warn{background:#fff7e8}.zc-zchip.zc-zok{border-color:#3ad29f;color:#1f7a57}.zc-uchip.zc-uc-err{border-color:#e5484d;color:#c62828}
.zc-ubars{display:inline-flex;flex-direction:column;gap:2px}
.zc-ubars > i{display:block;width:28px;height:4px;border-radius:2px;background:rgba(127,127,127,.22);overflow:hidden}
.zc-ubars > i > b{display:block;height:100%;border-radius:2px}
.zc-u-ok{background:#3ad29f}.zc-u-warn{background:#f0a020}.zc-u-err{background:#e5484d}
b.zc-u-ok,b.zc-u-warn,b.zc-u-err{background:none}b.zc-u-ok{color:#1f9e6e}b.zc-u-warn{color:#c27400}b.zc-u-err{color:#c62828}
.zc-ubars > i > b.zc-u-ok{background:#3ad29f}.zc-ubars > i > b.zc-u-warn{background:#f0a020}.zc-ubars > i > b.zc-u-err{background:#e5484d}
.zc-urow{margin:10px 0}.zc-uhd{display:flex;justify-content:space-between;gap:10px;font-size:13px;flex-wrap:wrap}
.zc-ubar{height:8px;border-radius:4px;background:rgba(127,127,127,.18);overflow:hidden;margin-top:5px}.zc-ubar > i{display:block;height:100%;border-radius:4px}
.zc-usub{font-size:12px;color:var(--muted,#5b6475);margin-top:4px}
#zcOv .zc-steps{margin:4px 0 8px;padding-left:20px;font-size:14px;line-height:1.5}
#zcOv .hint{font-size:12px;color:var(--muted,#5b6475);line-height:1.45}
.zc-cloud{font-size:13px}.zc-cloud td,.zc-cloud th{padding:5px 8px}
@media (max-width:760px){#saveState .zc-at{display:none}.zc-zchip .zc-zat{display:none}}
#zcMenuBtn{display:none}
@media (max-width:900px){
 #zcMenuBtn{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:10px;border:1px solid var(--line,#d6dbe4);background:var(--panel,#fff);color:inherit;font-size:20px;cursor:pointer;flex:none;padding:0}
 body > aside{position:fixed!important;top:0;left:0;bottom:0;width:280px!important;max-width:85vw;height:100vh!important;padding:18px 14px!important;z-index:1000;transform:translateX(-105%);transition:transform .2s ease;overflow-y:auto;box-shadow:0 0 40px rgba(0,0,0,.35)}
 body.zc-menu > aside{transform:none}
 body > aside .nav-g{display:flex!important}
 #zcShade{display:none}
 body.zc-menu #zcShade{display:block;position:fixed;inset:0;background:rgba(10,12,20,.45);z-index:999}
 header{flex-wrap:wrap;gap:8px 10px!important;padding-left:12px!important;padding-right:12px!important}
 header h1{font-size:19px!important;flex:1 1 auto;min-width:0}
 #saveState{margin-left:auto}
}
@media (max-width:640px){
 .zc-uchip{padding:4px 7px}.zc-ubars > i{width:20px}.zc-uw{display:none}
 .zc-zchip .zc-ztx{display:none}.zc-zchip{padding:4px 9px}
 header{padding-top:8px!important;padding-bottom:8px!important;gap:6px 8px!important}
 header h1{font-size:17px!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 header .month{order:5;flex:1 1 100%;margin-left:0!important;justify-content:space-between;padding:2px!important}
 header .month b{min-width:0!important;flex:1}
 #saveState.ok > span:not(.sdot),#saveState.busy > span:not(.sdot){display:none}
 #saveState .sdot{width:12px;height:12px}
 main{padding:12px 10px 32px!important}
 main .panel{padding:14px 12px!important;border-radius:14px}
 .seg{display:flex!important;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none}
 .seg::-webkit-scrollbar{display:none}
 .seg > *{flex:none;white-space:nowrap}
 .zc-x{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}
 .zc-x > table{margin:0}
 dialog{width:calc(100% - 12px)!important;max-width:none!important;max-height:calc(100dvh - 12px);margin:auto}
 dialog form,dialog > div:not(.ov-head){padding-left:14px!important;padding-right:14px!important}
 dialog .fields{grid-template-columns:1fr!important}
 dialog .fields > *{grid-column:auto!important}
 dialog table.items input,dialog table.items select{min-width:64px}
 dialog table.items td:first-child input,dialog table.items td:first-child select{min-width:150px}
 input:not([type=checkbox]):not([type=radio]):not(td input),select:not(td select),textarea{font-size:16px!important}
 main .panel select,main .panel input,.calIn{max-width:100%}
 main .row > label{max-width:100%;min-width:0}
 main .row > label > select{min-width:0;flex:0 1 auto}
 .btn,button.btn{min-height:38px}
}
`;
function injectCss(){ if($('zcCss')) return; const s = document.createElement('style'); s.id = 'zcCss'; s.textContent = CSS; document.head.appendChild(s); }
function mobileMenu(){ const hd = document.querySelector('header'), aside = document.querySelector('body > aside'); if(!hd || !aside || $('zcMenuBtn')) return;
  const b = document.createElement('button'); b.id = 'zcMenuBtn'; b.type = 'button'; b.title = 'Меню'; b.setAttribute('aria-label', 'Меню'); b.textContent = '☰'; hd.prepend(b);
  const sh = document.createElement('div'); sh.id = 'zcShade'; document.body.appendChild(sh);
  const tog = on => document.body.classList.toggle('zc-menu', on); b.onclick = () => tog(!document.body.classList.contains('zc-menu')); sh.onclick = () => tog(false);
  aside.addEventListener('click', ev => { if(ev.target.closest('button[data-tab]')) setTimeout(() => tog(false), 50); }); }
// телефон: таблиці, що не вміщуються, гортаються вбік у власній рамці
function fitWide(){ if(!matchMedia('(max-width:640px)').matches) return; const host = el => { for(let x = el.parentElement; x && x !== document.body; x = x.parentElement){ if(x.classList.contains('zc-x') || x.classList.contains('sheet-fit') || x.id === 'print') return null; if(x.tagName === 'MAIN' || x.tagName === 'DIALOG') return x; const o = getComputedStyle(x).overflowX; if(o === 'auto' || o === 'scroll') return null; } return null; };
  document.querySelectorAll('main table, dialog[open] table').forEach(t => { if(t.closest('td, .sheet, .paper')) return; const par = t.parentElement; if(!par || t.scrollWidth <= par.clientWidth + 2 || !host(t)) return;
    const w = document.createElement('div'); w.className = 'zc-x'; par.insertBefore(w, t); w.appendChild(t); }); }
function mobileFit(){ let q = 0; const run = () => { if(q) return; q = requestAnimationFrame(() => { q = 0; try { fitWide(); } catch(e){} }); };
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true }); addEventListener('resize', run); run(); }
function overlay(html){ let o = $('zcOv'); if(!o){ o = document.createElement('div'); o.id = 'zcOv'; document.body.appendChild(o); } o.innerHTML = `<div class="zc-box">${html}</div>`; return o; }
function closeOverlay(){ const o = $('zcOv'); if(o) o.remove(); }
function authErr(e){ const m = String(e && e.message || e || '');
  if(/Invalid login/i.test(m)) return 'Неправильна пошта або пароль.';
  if(/Email not confirmed/i.test(m)) return 'Пошту ще не підтверджено.';
  if(/rate|too many/i.test(m)) return 'Забагато спроб. Зачекайте кілька хвилин.';
  if(/fetch|network|Failed/i.test(m)) return 'Немає зв’язку з хмарою. Перевірте інтернет.';
  if(/should be at least|Password should/i.test(m)) return 'Пароль має бути не коротший за 8 символів.';
  return m; }
function showLogin(msg){
  const o = overlay(`<h2>${H(TITLE)}</h2><p>Увійдіть, щоб відкрити свої дані. Вхід потрібен один раз на кожному пристрої.</p>
    <form id="zcForm"><label for="zcEmail">Пошта</label><input type="email" id="zcEmail" autocomplete="username" required value="${H(meta.email || '')}">
    <label for="zcPass">Пароль</label><input type="password" id="zcPass" autocomplete="current-password" required>
    <div class="zc-err" id="zcErr">${H(msg || '')}</div>
    <div class="zc-row"><button class="btn primary zc-big" type="submit" id="zcGo">Увійти</button></div>
    ${ownerDevice() ? '<div class="zc-row"><button type="button" class="zc-link" id="zcForgot">Забули пароль?</button></div>' : '<p class="hint" style="font-size:12px;margin:10px 0 0">Забули пароль? Зверніться до власника програми: пароль задає лише він.</p>'}</form>`);
  const f = $('zcForm'); setTimeout(() => { const e = $('zcEmail'); (e.value ? $('zcPass') : e).focus(); }, 50);
  f.onsubmit = async ev => { ev.preventDefault(); const b = $('zcGo'); b.disabled = true; b.textContent = 'Вхід…'; $('zcErr').textContent = '';
    try { const { data, error } = await sb.auth.signInWithPassword({ email: $('zcEmail').value.trim(), password: $('zcPass').value }); if(error) throw error;
      closeOverlay(); await boot(data.session); }
    catch(e){ $('zcErr').textContent = authErr(e); b.disabled = false; b.textContent = 'Увійти'; } };
  if($('zcForgot')) $('zcForgot').onclick = async () => { const em = $('zcEmail').value.trim(); if(!em){ $('zcErr').textContent = 'Спершу впишіть пошту.'; return; }
    try { const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname }); if(error) throw error;
      $('zcErr').style.color = 'inherit'; $('zcErr').textContent = 'Лист для зміни пароля надіслано на ' + em + '. Відкрийте посилання з листа на цьому пристрої.'; }
    catch(e){ $('zcErr').textContent = authErr(e); } };
}
/* змінювати пароль може лише власник даних; «Забули пароль?» видно лише на пристрої, де останнім входив власник */
const ownerDevice = () => !!(meta && meta.uid && meta.own === meta.uid);
const isMember = () => !!(uid && own && own !== uid);
function showNewPassword(){
  if(isMember()){ overlay(`<h2>Зміна пароля</h2><p>Пароль працівника задає й змінює лише власник програми. Зверніться до нього.</p><div class="zc-row"><button class="btn primary" id="zcPwOk">Зрозуміло</button></div>`); $('zcPwOk').onclick = () => { closeOverlay(); if(location.hash) history.replaceState(null, '', location.pathname); }; return; }
  overlay(`<h2>Новий пароль</h2><p>Придумайте новий пароль (не менше 8 символів).</p><form id="zcPf"><label for="zcP1">Новий пароль</label><input type="password" id="zcP1" autocomplete="new-password" required minlength="8">
    <label for="zcP2">Ще раз</label><input type="password" id="zcP2" autocomplete="new-password" required minlength="8"><div class="zc-err" id="zcErr"></div>
    <div class="zc-row"><button class="btn primary zc-big" type="submit">Зберегти пароль</button></div>${C.ready ? '<div class="zc-row"><button type="button" class="zc-link" id="zcCancel">Скасувати</button></div>' : ''}</form>`);
  if($('zcCancel')) $('zcCancel').onclick = closeOverlay;
  $('zcPf').onsubmit = async ev => { ev.preventDefault(); const a = $('zcP1').value, b = $('zcP2').value; if(a !== b){ $('zcErr').textContent = 'Паролі не збігаються.'; return; }
    try { const { error } = await sb.auth.updateUser({ password: a }); if(error) throw error; closeOverlay(); st.note = { kind:'pass' }; renderBannerC(); const { data } = await sb.auth.getSession(); if(!C.ready && data.session) await boot(data.session); }
    catch(e){ $('zcErr').textContent = authErr(e); } };
}
/* перший вхід: у хмарі ще немає даних */
function showMigrate(){
  const has = !looksEmpty(S.data);
  overlay(`<h2>Перенесення даних у хмару</h2>
    <p>У хмарі ще немає даних «${H(TITLE)}». Оберіть найсвіжіший архів <b>«${H(ZIPP)} ….zip»</b> з папки <b>${H(APPC.bkDir || 'backup')}</b> у папці програми на комп’ютері. Усі дані разом зі сканами перенесуться в хмару.</p>
    <div class="zc-row"><label class="btn primary zc-big">Обрати архів .zip…<input type="file" id="zcZip" accept=".zip,application/zip" hidden></label></div>
    <div class="zc-err" id="zcErr"></div><div id="zcRes" class="hint"></div>
    ${has ? `<div class="zc-row"><button type="button" class="btn" id="zcLocal">Перенести дані з цього браузера (${H(summary(S.data))})</button></div>` : ''}
    <div class="zc-row"><button type="button" class="zc-link" id="zcEmpty">Почати з порожньої програми</button><span style="flex:1"></span><button type="button" class="zc-link" id="zcOut">Вийти</button></div>`);
  $('zcZip').onchange = async ev => { const f = ev.target.files[0]; if(!f) return; $('zcErr').textContent = ''; $('zcRes').textContent = 'Читаю архів…';
    try { const D = await readArchive(await f.arrayBuffer()); if(looksEmpty(D)) throw new Error(`В архіві немає даних «${TITLE}». Оберіть архів «${ZIPP} ….zip».`);
      S.data = D; S.data._ts = Date.now(); S.data._savedTs = 0; await firstUpload(`Архів «${f.name}»: ${summary(D)}.`); }
    catch(e){ $('zcErr').textContent = e.message || String(e); $('zcRes').textContent = ''; } };
  if($('zcLocal')) $('zcLocal').onclick = async () => { S.data._ts = Date.now(); S.data._savedTs = 0; await firstUpload(summary(S.data) + '.'); };
  $('zcEmpty').onclick = async () => { S.data = norm({}); S.data._ts = Date.now(); S.data._savedTs = 0; await firstUpload('Порожня програма.'); };
  $('zcOut').onclick = signOut;
}
async function firstUpload(what){
  overlay(`<h2>Переношу дані в хмару…</h2><p>${H(what)}</p><p id="zcProg">Зачекайте, не закривайте сторінку.</p><div class="zc-err" id="zcErr"></div>`);
  st.allowDel = true; meta.h = {}; meta.scans = {}; saveMeta(); lsSave(); C.ready = true; st.migrating = true;
  const t = setInterval(() => { const p = $('zcProg'); if(p && st.scanTotal) p.textContent = `Скани: ${st.scanDone} з ${st.scanTotal}…`; }, 300);
  try { await push(); if(st.err || st.offline) throw new Error(st.offline ? 'Немає зв’язку з хмарою. Перевірте інтернет і спробуйте ще раз.' : st.err);
    await dailyBackup(true).catch(() => {}); clearInterval(t); st.migrating = false; closeOverlay(); st.note = { kind:'migrated', what }; renderBannerC(); safeRender(); }
  catch(e){ clearInterval(t); st.migrating = false; C.ready = false;
    overlay(`<h2>Не вдалося перенести</h2><p>${H(e.message || e)}</p><div class="zc-row"><button class="btn primary" id="zcRetry">Спробувати ще раз</button></div>`);
    $('zcRetry').onclick = () => firstUpload(what); }
}
async function signOut(){ if(tokMode()){ try { localStorage.removeItem(PAN_TOK_KEY); } catch(e){} location.reload(); return; } if(APP === 'z9119' && typeof window.ses9End === 'function'){ try { window.ses9End(); await push(); } catch(e){ console.warn('ses9', e); } } /* 9119 build 98: запис «Вихід» у журнал перед виходом */ try { await sb.auth.signOut(); } catch(e){} uid = null; C.ready = false; showLogin(); }
/* вхід за посиланням «Pan BEERhoff» */
async function bootPan(){
  injectCss(); document.title = 'Pan BEERhoff'; uid = 'pan-link-u'; own = 'pan-link'; email = 'за посиланням'; panOnly = true; C.panOnly = true; C.panLink = true; document.body.classList.add('zc-pan');
  S.data = norm({}); overlay(`<h2>Pan BEERhoff</h2><p>Завантажую дані…</p>`);
  let rows;
  try { rows = await remoteList(); }
  catch(e){ const bad = /bad link|zv_pan_rows|does not exist|schema cache/i.test(String(e && e.message || ''));
    overlay(`<h2>${bad ? 'Посилання не працює' : 'Немає зв’язку з хмарою'}</h2><p>${bad ? 'Це посилання вимкнено або замінено новим. Попросіть у власника нове посилання.' : H(isNet(e) ? 'Перевірте інтернет.' : (e.message || e))}</p><div class="zc-row"><button class="btn primary" id="zcRetry">Спробувати ще раз</button><button class="btn" id="zcOut">Забути посилання</button></div>`);
    $('zcRetry').onclick = bootPan; $('zcOut').onclick = signOut; return; }
  meta.h = {}; try { await pull(rows); } catch(e){ console.warn(e); }
  S.data._savedTs = S.data._ts; closeOverlay(); C.ready = true; S.tab = 'pan'; safeRender(); mark(); renderBannerC(); memberUi();
}
/* власник: секретне посилання для працівників */
C.panLinkApi = {
  url: t => location.origin + location.pathname + '#pan=' + t,
  get: async () => { if(!isOwner()) throw new Error('Посилання керує лише власник'); const { data, error } = await sb.from('zv_pan_link').select('token,created_at').eq('owner', uid); if(error) throw error; return (data || [])[0] || null; },
  make: async () => { if(!isOwner()) throw new Error('Посилання керує лише власник'); const { data, error } = await sb.rpc('zv_pan_make'); if(error) throw error; return data; },
  off: async () => { if(!isOwner()) throw new Error('Посилання керує лише власник'); const { error } = await sb.rpc('zv_pan_off'); if(error) throw error; },
  sql: () => PAN_SQL };

/* ---------- старт ---------- */
async function boot(session){
  injectCss(); uid = session.user.id; email = session.user.email || '';
  // чиї дані: власні або власника, який дав доступ до цієї програми
  own = uid; ownerEmail = '';
  try { const { data: acc, error } = await sb.from('zv_access').select('owner,app').eq('member', uid); if(error) throw error;
    const g = (acc || []).find(a => a.app === APP), gp = APP === 'zv' && (acc || []).find(a => a.app === PAN_APP);
    if(g) own = g.owner;
    else if(gp){ own = gp.owner; panOnly = true; }
    else if((acc || []).length){ const apps = [...new Set(acc.map(a => a.app))];
      overlay(`<h2>Немає доступу</h2><p>Цей акаунт (${H(email)}) має доступ лише до ${apps.map(a => `«${H(APP_NAMES[a] || a)}»`).join(', ')}.</p><div class="zc-row">${apps.filter(a => APP_LINKS[a]).map(a => `<a class="btn primary" href="${APP_LINKS[a]}">Відкрити «${H(APP_NAMES[a] || a)}»</a>`).join('')}<button class="btn" id="zcOut">Вийти</button></div>`);
      $('zcOut').onclick = signOut; return; } }
  catch(e){ if(meta.uid === uid && meta.own){ own = meta.own; panOnly = !!meta.panOnly && own !== uid; } else if(!/zv_access|does not exist|schema cache/i.test(String(e && e.message || ''))) console.warn('access', e); }
  C.panOnly = panOnly; document.body.classList.toggle('zc-pan', panOnly);
  if(meta.uid && (meta.uid !== uid || (meta.own && meta.own !== own))){ // інший акаунт — локальний кеш не його
    S.data = norm({}); meta = { h:{}, scans:{} }; lsSave(); }
  meta.uid = uid; meta.own = own; meta.email = email; meta.panOnly = panOnly; saveMeta();
  await cacheLoad();
  if(typeof ensureFiles === 'function') await ensureFiles();
  if(panOnly) document.title = 'Pan BEERhoff';
  overlay(`<h2>${H(panOnly ? 'Pan BEERhoff' : TITLE)}</h2><p>Завантажую дані з хмари…</p>`);
  let rows;
  try { rows = await remoteList(); }
  catch(e){ if(isNet(e) && Object.keys(meta.h).length){ closeOverlay(); C.ready = true; st.offline = true; mark(); renderBannerC(); schedulePush(10000); return; }
    overlay(`<h2>Немає зв’язку з хмарою</h2><p>${H(isNet(e) ? 'Перевірте інтернет.' : (e.message || e))}</p><div class="zc-row"><button class="btn primary" id="zcRetry">Спробувати ще раз</button><button class="btn" id="zcOut">Вийти</button></div>`);
    $('zcRetry').onclick = () => boot(session); $('zcOut').onclick = signOut; return; }
  if(!rows.length && !panOnly){ showMigrate(); return; }
  if(!Object.keys(meta.h).length){ S.data = norm({}); } // перший вхід на цьому пристрої — беремо все з хмари
  try { await pull(rows); } catch(e){ console.warn(e); }
  if(!hasLocalChanges()) S.data._savedTs = S.data._ts;
  closeOverlay(); C.ready = true; lsSave(); safeRender(); mark(); renderBannerC(); autoClean(); setTimeout(storeCheck, 3000);
  if(hasLocalChanges()) schedulePush(500);
  if(panOnly) return; // працівник «Pan BEERhoff»: лише ця сторінка, без сканів, звітів 9119 і лімітів
  recoverFiles().catch(e => console.warn('recover', e)).finally(() => fetchScans().catch(e => console.warn(e)));
  fetchUsage(true).catch(e => console.warn('usage', e));
  /* нова версія 9119 може рахувати для «Звітності» більше: передати результати й без змін у замовленнях (незмінні не надсилаються) */
  if(APP === 'z9119') setTimeout(() => { if(typeof resultsFile === 'function' && !st.offline) autoResults().catch(e => console.warn('results', e)); }, 6000);
  checkInbox().catch(e => console.warn('inbox', e)).finally(() => planSync().catch(e => console.warn('plan', e))); planCheck().catch(e => console.warn('plan', e)); checkDec().catch(e => console.warn('dec', e)); npCheck().catch(e => console.warn('np', e)).finally(() => nvCheck().catch(e => console.warn('novapay', e))); bankCheck().catch(e => console.warn('bank', e)).then(() => npRegCheck()).catch(e => console.warn('npreg', e)).finally(() => nvSync().catch(e => console.warn('novapay', e))); prroCheck().catch(e => console.warn('prro', e)); promCheck().catch(e => console.warn('prom', e)); rzCheck().catch(e => console.warn('rozetka', e)); epCheck().catch(e => console.warn('epicentr', e)); brCheck().catch(e => console.warn('brain', e)); fdCheck().catch(e => console.warn('feed', e)).then(() => rfCheck()).catch(e => console.warn('rzfile', e)).then(() => psCheck()).catch(e => console.warn('promsync', e)); trCheck().catch(e => console.warn('tariff', e)); chatCheck().catch(e => console.warn('chat', e)); cbCheck().then(() => cbrCheck()).catch(e => console.warn('cb', e)); setTimeout(() => mkCheck().catch(e => console.warn('mk', e)), 8000); autoReport().catch(e => console.warn('report', e)); if(S.tab === 'report') safeRender();
}
/* Одноразове відновлення переліку сканів і файлів «Архіву документів» (build 195). До build 194 збереження одразу після відкриття сторінки
   (до того, як файли прочитано з браузера) записувало порожній перелік, і хмара роздавала його всім пристроям; самі файли в сховищі лишалися.
   Проходимо хмарні копії від найновішої й додаємо записи, яких зараз немає, якщо їхній файл є в сховищі (кожен один раз, з найновішої копії). Нічого наявного не змінюємо. */
async function scanNames(){ const out = new Set(); for(let off = 0; off < 20000; off += 1000){ const { data, error } = await sb.storage.from(BUCKET).list(`${own}/${APP}/scans`, { limit: 1000, offset: off }); if(error) throw error; (data || []).forEach(x => out.add(x.name)); if(!data || data.length < 1000) break; } return out; }
async function recoverFiles(force){
  if(APP !== 'zv' || (!force && meta.recFiles) || typeof readZip !== 'function') return 0;
  const cur = new Set((S.data.files || []).map(f => String(f.id))); let list = [];
  try { list = await listBackups(); } catch(e){ return 0; }
  let have = null, added = [];
  for(const b of list){ let idx = null;
    try { const { data, error } = await sb.storage.from(BUCKET).download(`${own}/${APP}/backup/${b.key}`); if(error) throw error;
      const raw = await readZip(await data.arrayBuffer()); const k = Object.keys(raw).find(x => /(^|\/)Скани\/скани\.json$/.test(x)); if(!k) continue;
      idx = JSON.parse(new TextDecoder().decode(raw[k])); } catch(e){ console.warn('recover', b.name, e); continue; }
    const miss = (Array.isArray(idx) ? idx : []).filter(m => m && m.id != null && !cur.has(String(m.id))); if(!miss.length) continue;
    have = have || await scanNames();
    const ok = miss.filter(m => have.has(skey(m.file || (m.id + '.' + (typeof extOf === 'function' ? extOf(m.mime) : 'bin')))));
    ok.forEach(m => cur.add(String(m.id))); added.push(...ok); if(ok.length) console.info('recover: ' + ok.length + ' файлів з копії «' + b.name + '»'); }
  if(added.length){ S.data.files = S.data.files || []; added.forEach(m => { const f = Object.assign({}, m); delete f.file; delete f.data; S.data.files.push(f); });
    S.filesReady = true; save(); schedulePush(300); st.note = { kind:'recovered', n: added.length }; renderBannerC(); safeRender(); }
  meta.recFiles = Date.now(); saveMeta(); return added.length; }
/* перевірка змін з інших пристроїв */
async function poll(){ if(!C.ready || st.busy || S.paused || document.visibilityState !== 'visible') return;
  if((Number(S.data._ts) || 0) > (Number(S.data._savedTs) || 0)) return schedulePush(200);
  try { await pull(); st.offline = false; if(panOnly){ mark(); if(typeof kegOkLoad === 'function') kegOkLoad(); if(typeof kegFeed === 'function') kegFeed(); return; } await checkInbox(); await planSync(); await planCheck(); await checkDec(); await npCheck(); await nvCheck(); await bankCheck(); await npRegCheck().catch(e => console.warn('npreg', e)); await nvSync(); await prroCheck(); await promCheck(); await rzCheck(); await epCheck(); await brCheck(); await fdCheck(); await trCheck(); await rfCheck(); await psCheck(); await chatCheck(); await cbCheck(); await cbrCheck(); await mkCheck(); autoTodo().catch(e => console.warn('todo9', e)); tgTake().catch(e => console.warn('telegram', e)).then(() => tgSync()).catch(e => console.warn('telegram', e)); if(APP === 'zv' && isOwner() && typeof kegSync === 'function') kegSync(); if(APP === 'zv' && isOwner() && typeof kegFeed === 'function') kegFeed(); } catch(e){ if(isNet(e)) st.offline = true; else if(tokMode() && /bad link/i.test(String(e && e.message || ''))){ C.ready = false; return bootPan(); } } mark(); if(!st.offline) fetchUsage().catch(() => {}); }

/* ---------- «Є нова версія» (build 342) ----------
   tools/build.py записує в сторінку її версію (APPC.ver — хеш вмісту, APPC.verT — час збірки) і кладе поруч version.json з версіями всіх програм.
   Відкрита програма раз на 2 хвилини й щоразу, коли повертаєтесь у вкладку, читає version.json в обхід кешу браузера й GitHub.
   Якщо на сайті вже новіша збірка цієї програми — угорі з’являється напис з кнопкою «Оновити». Кнопка спершу дозберігає зміни в хмару,
   потім відкриває сторінку з ?v=<версія>, щоб браузер точно взяв нову копію (параметр одразу прибирається з адреси). */
const nv = { at: 0, busy: false, info: null, hidden: '' };
async function verCheck(force){ if(!APPC.ver || nv.busy || location.protocol === 'file:') return; if(!force && Date.now() - nv.at < 30000) return;
  nv.busy = true; nv.at = Date.now();
  try { const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); if(!r.ok) return; const j = await r.json(); const x = j && j[APP];
    if(x && x.v && x.v !== APPC.ver && Number(x.t) > Number(APPC.verT || 0)){ nv.info = x; verBar(); } }
  catch(e){} finally { nv.busy = false; } }
function verBar(){ const x = nv.info; if(!x || nv.hidden === x.v) return; let b = $('zcNewVer');
  if(!b){ b = document.createElement('div'); b.id = 'zcNewVer'; document.body.appendChild(b); }
  b.innerHTML = `<span>🔄 <b>Є нова версія програми</b>${x.build && (typeof APP_BUILD === 'undefined' || String(x.build) !== String(APP_BUILD)) ? ' (build ' + H(x.build) + ')' : ''}. Оновіть сторінку, щоб працювати з нею.</span><button class="btn primary" id="zcNewVerGo" title="Дозберегти зміни в хмару й відкрити нову версію програми">Оновити</button><button class="btn" id="zcNewVerX" title="Сховати до наступної нової версії">×</button>`;
  $('zcNewVerGo').onclick = verReload; $('zcNewVerX').onclick = () => { nv.hidden = x.v; b.remove(); }; }
async function verReload(){ const g = $('zcNewVerGo'); if(g){ g.disabled = true; g.textContent = 'Зберігаю…'; }
  try { if(C.ready && !S.paused && (Number(S.data._ts) || 0) > (Number(S.data._savedTs) || 0)) await push(); } catch(e){}
  if(C.ready && !S.paused && (Number(S.data._ts) || 0) > (Number(S.data._savedTs) || 0)){ if(g){ g.disabled = false; g.textContent = 'Оновити'; } verMsg('Зміни ще не збережено в хмару. Дочекайтеся «Збережено в хмарі» і натисніть «Оновити» ще раз.'); return; }
  try { await fetch(location.pathname, { cache: 'reload' }); } catch(e){}
  location.replace(location.pathname + '?v=' + encodeURIComponent(nv.info ? nv.info.v : Date.now()) + location.hash); }
function verMsg(t){ const b = $('zcNewVer'); if(b){ let p = $('zcNewVerMsg'); if(!p){ p = document.createElement('div'); p.id = 'zcNewVerMsg'; b.appendChild(p); } p.textContent = t; } }
C.verCheck = verCheck;

/* ---------- ліміти тарифу Supabase Pro (розмір бази й сховища) ---------- */
const LIM = { db: 8 * 1024 ** 3, storage: 100 * 1024 ** 3 };
const USAGE_SQL = `create or replace function public.zv_usage() returns json
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); r json;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me) then raise exception 'no access'; end if;
  select json_build_object(
    'db',        pg_database_size(current_database()),
    'storage',   (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o),
    'files',     (select count(*) from storage.objects o),
    'my_data',   (select coalesce(sum(octet_length(d.body)), 0) from public.zv_data d where d.owner = me),
    'my_scans',  (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
                   where o.bucket_id = 'zvitnist' and (storage.foldername(o.name))[1] = me::text and (storage.foldername(o.name))[3] = 'scans'),
    'my_backup', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
                   where o.bucket_id = 'zvitnist' and (storage.foldername(o.name))[1] = me::text and (storage.foldername(o.name))[3] like 'backup%')
  ) into r;
  return r;
end $$;
revoke all on function public.zv_usage() from public, anon;
grant execute on function public.zv_usage() to authenticated;`;
const uz = { at:0, busy:false, err:null };
const isOwner = () => !!(uid && own && own === uid);
C.isOwner = isOwner; C.email = () => email;
function fmtB(b){ b = Number(b) || 0; if(b >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2).replace('.', ',') + ' ГБ'; if(b >= 1024 ** 2) return (b / 1024 ** 2).toFixed(1).replace('.', ',') + ' МБ'; return b ? Math.max(1, Math.round(b / 1024)) + ' КБ' : '0'; }
const pctOf = (v, lim) => Math.min(100, (Number(v) || 0) / lim * 100);
const pctS = p => (p < 10 ? p.toFixed(1) : String(Math.round(p))).replace('.', ',') + '%';
const lvl = p => p >= 90 ? 'err' : p >= 75 ? 'warn' : 'ok';
async function fetchUsage(force){ if(!MAIN || !sb || !C.ready || !isOwner() || uz.busy) return; if(!force && uz.at && Date.now() - uz.at < 30 * 60000) return;
  uz.busy = true; usageChip();
  try { const { data, error } = await sb.rpc('zv_usage'); if(error) throw error; meta.usage = { d: typeof data === 'string' ? JSON.parse(data) : data, at: Date.now() }; uz.err = null; saveMeta(); }
  catch(e){ const m = String((e && (e.message || e)) || '') + ' ' + String((e && e.code) || ''); uz.err = /PGRST202|zv_usage|could not find|does not exist/i.test(m) ? 'nofn' : isNet(e) ? 'net' : m.trim(); }
  finally { uz.at = Date.now(); uz.busy = false; usageChip(); if($('zcUsageBox')) showUsage(); const p = $('zcUsagePanel'); if(p) p.innerHTML = usageRows(true); } }
function usageRows(short){ const u = meta && meta.usage; if(!u || !u.d) return uz.err === 'nofn' ? '<p class="hint">Щоб бачити ліміти, один раз виконайте SQL у Supabase (натисніть «Ліміти ?» угорі біля «Збережено в хмарі», там покрокова інструкція).</p>' : '<p class="hint">Ще не перевірено.</p>';
  const d = u.d, row = (name, v, lim, limS, sub) => { const p = pctOf(v, lim);
    return `<div class="zc-urow"><div class="zc-uhd"><b>${name}</b><span>${fmtB(v)} з ${limS} · <b class="zc-u-${lvl(p)}">${pctS(p)}</b></span></div><div class="zc-ubar"><i class="zc-u-${lvl(p)}" style="width:${Math.max(p, 0.8).toFixed(1)}%"></i></div>${sub && !short ? `<div class="zc-usub">${sub}</div>` : ''}</div>`; };
  return row('База даних', d.db, LIM.db, '8 ГБ', `з них записи програм «Звітність» і 9119: ${fmtB(d.my_data)}; решта — службові таблиці Supabase`)
       + row('Сховище файлів', d.storage, LIM.storage, '100 ГБ', `скани: ${fmtB(d.my_scans)}, резервні копії: ${fmtB(d.my_backup)}; файлів усього: ${Number(d.files) || 0}`)
       + `<p class="hint" style="margin:4px 0 0">Перевірено ${H(dS(u.at))}.</p>`; }
function memberUi(){ const m = !!(C.ready && uid && own && own !== uid); document.body.classList.toggle('zc-member', m);
  let bar = $('zcMemBar'); if(!m){ if(bar) bar.remove(); return; }
  if(S.tab === 'data'){ S.tab = FIRST_TAB(); setTimeout(safeRender, 0); }
  const side = $('sideStatus'); if(!bar && side){ bar = document.createElement('div'); bar.id = 'zcMemBar';
    bar.innerHTML = `<button type="button" class="zc-link" id="zcMemOut">Вийти з акаунта</button>`; side.after(bar); // працівник пароль не змінює (лише власник, на вкладці «Дані»)
    $('zcMemOut').onclick = ev => { const b = ev.currentTarget; if(!b.dataset.armed){ b.dataset.armed = 1; b.textContent = 'Вийти? Ще раз'; return; } signOut(); }; } }
const FIRST_TAB = () => { const b = document.querySelector('nav [data-tab]:not([data-tab="data"]), aside [data-tab]:not([data-tab="data"])'); return b ? b.dataset.tab : 'help'; };
function usageChip(){ const ss = $('saveState'); if(!ss) return; let b = $('zcUsage');
  if(!MAIN || !isOwner() || !C.ready){ if(b) b.remove(); return; }
  if(!b){ b = document.createElement('button'); b.id = 'zcUsage'; b.type = 'button'; b.onclick = () => { showUsage(); fetchUsage(true); }; ss.after(b); }
  const u = meta && meta.usage;
  if(!u || !u.d){ b.className = 'zc-uchip'; b.innerHTML = `<span class="zc-ulab">Ліміти${uz.busy ? '…' : ' ?'}</span>`; b.title = uz.err === 'nofn' ? 'Ліміти хмари: потрібно один раз виконати SQL у Supabase. Натисніть для інструкції.' : 'Ліміти хмари: натисніть, щоб перевірити'; return; }
  const pd = pctOf(u.d.db, LIM.db), ps = pctOf(u.d.storage, LIM.storage), mx = Math.max(pd, ps);
  b.className = 'zc-uchip zc-uc-' + lvl(mx);
  b.innerHTML = `<span class="zc-ubars"><i><b class="zc-u-${lvl(pd)}" style="width:${Math.max(pd, 8).toFixed(0)}%"></b></i><i><b class="zc-u-${lvl(ps)}" style="width:${Math.max(ps, 8).toFixed(0)}%"></b></i></span><span class="zc-ulab"><span class="zc-uw">Ліміти </span>${pctS(mx)}</span>`;
  b.title = `Ліміти хмари (тариф Pro): база ${fmtB(u.d.db)} з 8 ГБ (${pctS(pd)}), сховище ${fmtB(u.d.storage)} з 100 ГБ (${pctS(ps)}). Натисніть для подробиць.`; }
function showUsage(){ const ref = (String(CONF.url || '').match(/^https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1];
  const dash = ref ? `https://supabase.com/dashboard/project/${ref}` : 'https://supabase.com/dashboard';
  const u = meta && meta.usage; let body;
  if((!u || !u.d) && uz.err === 'nofn') body = `<p>Щоб програма показувала ліміти, один раз додайте в базу функцію, яка повертає лише розміри (без жодних даних):</p>
    <ol class="zc-steps"><li>Натисніть «Скопіювати SQL».</li><li>Відкрийте <a href="${dash}/sql/new" target="_blank" rel="noopener">Supabase → SQL Editor → New query</a>.</li><li>Вставте текст (Ctrl+V) і натисніть <b>Run</b>. Має з’явитися «Success. No rows returned».</li><li>Поверніться сюди й натисніть «Перевірити зараз».</li></ol>
    <div class="zc-row" style="margin-top:6px"><button class="btn" id="zcUsCopy">Скопіювати SQL</button><span class="hint" id="zcUsCopied"></span></div>`;
  else body = usageRows(false) + (uz.err && uz.err !== 'nofn' ? `<p class="zc-err">${uz.err === 'net' ? 'Немає зв’язку, показано останню перевірку.' : 'Не вдалося перевірити: ' + H(uz.err)}</p>` : '')
    + `<p class="hint">Смужка зелена до 75%, помаранчева від 75%, червона від 90%. Увімкнений «Spend cap» не дає рахунку вийти за суму тарифу, тому біля межі Supabase може обмежити запис: звільніть місце (видаліть непотрібні скани) або вимкніть «Spend cap» у Cost control, щоб доплачувати за понад. Вихідний трафік (250 ГБ на місяць) програма не бачить, його видно в <a href="${dash}" target="_blank" rel="noopener">панелі Supabase</a>.</p>`;
  overlay(`<div id="zcUsageBox"><h2>Ліміти хмари</h2><p style="margin-top:0">Тариф Supabase Pro: база даних 8 ГБ, сховище файлів 100 ГБ (входять в оплату).</p>${body}
    <div class="zc-row"><button class="btn primary" id="zcUsRe">${uz.busy ? 'Перевіряю…' : 'Перевірити зараз'}</button><button class="btn" id="zcUsX">Закрити</button></div></div>`);
  $('zcUsRe').onclick = () => fetchUsage(true); $('zcUsX').onclick = closeOverlay;
  const o = $('zcOv'); if(o) o.onclick = ev => { if(ev.target === o && $('zcUsageBox')) closeOverlay(); };
  const cp = $('zcUsCopy'); if(cp) cp.onclick = async () => { let ok = false; try { await navigator.clipboard.writeText(USAGE_SQL); ok = true; } catch(e){
      const ta = document.createElement('textarea'); ta.value = USAGE_SQL; document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch(_){} ta.remove(); }
    $('zcUsCopied').textContent = ok ? 'Скопійовано.' : 'Не вдалося скопіювати: текст є у файлі tools/supabase-usage.sql на GitHub.'; }; }

/* ---------- інтерфейс: стан у шапці, банер, вкладка «Дані», інструкція ---------- */
function mark(){ const el = $('saveState'); if(!el || !C.patched) return; let cls = 'save-st', html;
  const dirty = (Number(S.data._ts) || 0) > (Number(S.data._savedTs) || 0);
  if(!uid || !C.ready){ cls += ' busy'; html = `<span class="sdot"></span><span><b>Хмара</b><br>вхід…</span>`; }
  else if(st.busy || (st.scanTotal && st.scanDone < st.scanTotal)){ cls += ' busy'; html = `<span class="sdot"></span><span><b>Зберігаю в хмару…</b>${st.scanTotal ? `<br>скани ${st.scanDone} з ${st.scanTotal}` : ''}</span>`; }
  else if(st.offline){ cls += ' warn'; html = `<span class="sdot"></span><span><b>Немає інтернету</b><br><span class="zc-at">${dirty ? 'зміни на пристрої, надішлю пізніше' : 'працюю з даними пристрою'}</span></span>`; }
  else if(st.err){ cls += ' err'; html = `<span class="sdot"></span><span class="st-err"><b>Не вдалося зберегти в хмару</b><br>${H(st.err)}</span><button class="btn primary" id="zcRetryTop">Повторити</button>`; }
  else if(dirty){ cls += ' busy'; html = `<span class="sdot"></span><span><b>Зберігаю в хмару…</b></span>`; }
  else { cls += ' ok'; const at = st.lastOk || meta.lastOk; html = `<span class="sdot"></span><span><b>☁ Збережено в хмарі</b>${at ? `<br><span class="zc-at">${new Date(at).toDateString() === new Date().toDateString() ? 'о ' + tS(at) : dS(at)}</span>` : ''}</span>`; }
  el.className = cls; el.innerHTML = html; el.title = email ? 'Акаунт: ' + email : '';
  const r = $('zcRetryTop'); if(r) r.onclick = () => { st.err = null; push(); };
  const side = $('sideStatus'), stx = $('sideText'); if(side && stx){ side.className = 'side-foot' + (!st.err && !st.offline && !dirty && C.ready ? ' ok' : ''); stx.textContent = C.ready ? (st.offline ? 'Немає інтернету' : 'Дані в хмарі' + (email ? ': ' + email : '')) : 'Хмара: вхід…'; }
  usageChip(); zipChip(); clearChip(); memberUi();
  const sv = $('sideVer'); if(sv && typeof APP_BUILD !== 'undefined') sv.textContent = 'Версія програми ' + APP_BUILD + ' · хмара';
}
function renderBannerC(){ const el = $('fileBanner'); if(!el) return; const n = st.note; let h = '';
  const ban = (cls, text) => `<div class="fbanner${cls}"><span class="fdot"></span><span>${text}</span><button class="btn" id="zcBnX">×</button></div>`;
  if(n && n.kind === 'migrated') h = ban('', `Дані перенесено в хмару (${H(n.what)}). Тепер кожна зміна зберігається автоматично, а програма відкривається на будь-якому пристрої за цим посиланням.`);
  else if(n && n.kind === 'conflict'){ const its = (n.cfs || []).flatMap(e => e.items.map(it => ({ e, it }))); const e0 = n.cfs && n.cfs[0];
    h = `<div class="fbanner warnb"><span class="fdot"></span><span>Той самий запис одночасно змінили на двох пристроях${e0 ? ` (залишено зміну: ${cfWho(e0, e0.kept)})` : ''}. ${its.length ? its.slice(0, 3).map(x => cfSum(x.it)).join('; ') + (its.length > 3 ? `; і ще ${its.length - 3}` : '') + '.' : ''} Іншу версію збережено в «Резервних копіях у хмарі». Решту змін з обох пристроїв об’єднано. <button class="btn" id="zcCfMore">Докладніше</button></span><button class="btn" id="zcBnX">×</button></div>`; }
  else if(n && n.kind === 'merged') h = ban('', `Поки ви працювали, на іншому пристрої теж внесли зміни. Їх об’єднано з вашими, нічого не загубилось.`);
  else if(n && n.kind === 'storage') h = ban(' warnb', `${n.fail ? 'Пам’ять браузера переповнена: копію даних на цьому пристрої не вдалося зберегти, тому під час наступного запуску всі дані завантажаться з хмари (вони там у безпеці).' : `Пам’ять браузера заповнена на ${n.pct}%.`} Щоб звільнити місце: дочекайтесь «Збережено в хмарі», закрийте інші вкладки програми й очистіть дані цього сайту в браузері (Chrome: значок ліворуч від адреси → «Налаштування сайту» → «Видалити дані»), потім увійдіть знову. Докладніше — «Інструкція» → «Збереження даних у хмарі».`);
  else if(n && n.kind === 'pass') h = ban('', 'Пароль змінено.');
  else if(n && n.kind === 'recovered') h = ban('', `Повернуто в «Архів документів» ${n.n} файлів (скани, виписки, звіти), які зникли через помилку попередньої версії програми. Файли докачуються з хмари у фоні.`);
  else if(n && n.kind === 'inbox') h = ban('', 'Отримано звіт з «Постачання та замовлення» (9119): ' + n.got.map(g => { const mt = k => typeof monthTitle === 'function' ? monthTitle(k) : k; const ms = g.months.length > 2 ? mt(g.months[0]) + ' — ' + mt(g.months[g.months.length - 1]) : g.months.map(mt).join(', '); return `${H(ms)} (${g.n} замовл., ${H(g.fop)})`; }).join('; ') + '. Його видно в «Доходи КВВ» → «Онлайн-замовлення 9119».');
  else if(n && n.kind === 'inboxNoFop') h = ban(' warnb', `Надійшов звіт з «Постачання та замовлення» (9119), але ФОП з РНОКПП ${H(n.tin)} не знайдено на вкладці «ФОП і точки». Перевірте код ФОП, і звіт підхопиться сам.`);
  el.innerHTML = h; const x = $('zcBnX'); if(x) x.onclick = () => { st.note = null; el.innerHTML = ''; };
  const cm = $('zcCfMore'); if(cm) cm.onclick = () => cfUi(n.cfs); }
async function cloudPanel(){
  const view = $('view'); if(!view || S.tab !== 'data') return;
  const old = view.querySelectorAll('.panel'); const drop = ['dSave','dPick','dConn','dZip','zipDl2','bExp','bkList','dRest','zipUl','prevBack'];
  old.forEach(p => { if(drop.some(id => p.querySelector('#' + id))) p.remove(); });
  // панелі часів локальної папки (з кнопками чи без — у браузерах без доступу до папок кнопок немає)
  view.querySelectorAll('.panel').forEach(p => { const h = p.querySelector('h2'); if(h && /Папка програми|Де зберігаються дані|Цей комп.ютер|Резервні копії \(папка|Архіви в папці|Один файл з даними/.test(h.textContent)) p.remove(); });
  ['wipe', 'dSeed'].forEach(id => { const x = view.querySelector('#' + id); if(x && x.closest('.panel')) x.closest('.panel').remove(); }); // «Очистити все» і перенесення з Excel при першому запуску — не для хмари
  view.querySelectorAll('.panel p').forEach(p => { if(/двох комп.ютерах|папку програми|папки data|папк[уи] backup/i.test(p.textContent)) p.remove(); });
  const at = st.lastOk || meta.lastOk; const box = document.createElement('div');
  box.innerHTML = `<div class="panel zc-cloud"><h2>Хмара</h2>
    <p>Акаунт: <b>${H(email)}</b>.${own !== uid ? ' Ви працюєте зі спільними даними, доступ надав власник.' : ''} ${at ? 'Останнє збереження в хмару: <b>' + H(dS(at)) + '</b>.' : ''} ${st.offline ? '<span class="warn">Зараз немає інтернету: зміни збережено на цьому пристрої й буде надіслано, щойно з’явиться зв’язок.</span>' : ''}</p>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 8px"><span class="hint">Пам’ять браузера на цьому пристрої: заповнено <b>${st.store ? st.store.pct : Math.round(lsUsed() / LS_CAP * 100)}%</b>${st.store && st.store.fail ? ' — <b class="warn">переповнена</b>, копію даних не збережено, дані беруться з хмари' : ''}. Старі копії програма прибирає сама; кнопка «Очистити пам’ять браузера» — угорі праворуч.</span></div><p class="hint">Кожна зміна сама зберігається в хмару за секунду-дві. На інших пристроях зміни з’являються протягом 20 секунд або одразу, коли ви повертаєтесь до вкладки з програмою.</p>
    ${!MAIN ? (isOwner() ? `<p class="hint">Ліміти хмари й щоденна ZIP-копія всіх програм показуються лише в «Звітності» (угорі біля «Збережено в хмарі»).</p>` : '') : isOwner() ? `<h3 style="margin:12px 0 0;font-size:14px">Ліміти безкоштовного тарифу</h3><div id="zcUsagePanel">${usageRows(true)}</div><p class="hint" style="margin-top:2px">Те саме видно угорі біля «Збережено в хмарі»: натисніть на смужки, щоб побачити подробиці й перевірити зараз.</p>` : ''}
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="zcPassBtn">Змінити пароль</button><button class="btn" id="zcOutBtn">Вийти з акаунта</button>${APPC.other ? `<a class="btn" href="${H(APPC.other.href)}">Відкрити «${H(APPC.other.title)}»</a>` : ''}</div></div>
    <div class="panel zc-cloud"><h2>Резервні копії в хмарі</h2>
    <p class="hint">Щодня під час першого збереження програма сама робить копію даних${MAIN ? ' всіх програм (' + ZV_APPS.map(a => '«' + a.title + '»').join(', ') + '), кожна у своїй папці, без сканів: вони зберігаються в хмарі окремо. «Зробити копію зараз» робить таку саму копію' : ''}. Зберігаються останні ${BK_KEEP} копій. Будь-яку копію можна завантажити собі або відновити.</p>
    <div id="zcBk" class="hint">Завантаження переліку…</div>
    <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><button class="btn primary" id="zcBkNow">Зробити копію зараз</button><button class="btn" id="zcLostBtn" title="Переглянути хмарні копії за 3 дні й повернути записи, яких зараз немає (нічого не видаляє)">Знайти зниклі записи</button><label class="btn" title="Порівняти з ZIP-копією на цьому пристрої й повернути записи, яких зараз немає (нічого не видаляє)">Знайти зниклі записи в архіві…<input type="file" id="zcLostZip" accept=".zip,application/zip" hidden></label><button class="btn" id="zcZipAll">${MAIN ? 'Завантажити копію всіх програм собі (.zip, зі сканами)' : `Завантажити копію собі (.zip${APP === 'zv' ? ', зі сканами' : ''})`}</button>
    <label class="btn">Відновити з архіву на пристрої…<input type="file" id="zcRest" accept=".zip,application/zip" hidden></label></div><p class="hint" id="zcZipLast">${zipLastText()}</p><p class="hint" id="zcBkRes"></p></div>
    <div class="panel zc-cloud"><h2>Одночасні зміни записів</h2><p class="hint" id="zcCfInfo">Завантаження…</p><button class="btn" id="zcCfAll" title="Список одночасних змін того самого запису за 60 днів: що розійшлось, хто й коли змінив">Переглянути</button></div>`;
  view.prepend(...box.children);
  const on = (id, fn) => { const x = $(id); if(x) x.onclick = () => Promise.resolve(fn(x)).catch(e => alert(e.message || e)); };
  on('zcLostBtn', lostUi);
  on('zcCfAll', () => cfUi()); cfLoad().then(L => { const el = $('zcCfInfo'); if(el) el.innerHTML = L.length ? `За 60 днів на цьому пристрої — ${L.length}, остання ${H(dS(L[0].at))}: ${cfSum(L[0].items[0] || { grp: secTitle(L[0].key), whole: 1, label: '' })}. Видно, які записи й поля змінили одночасно, хто й коли; запис можна відкрити або повернути іншу версію поля.` : 'Одночасних змін того самого запису на цьому пристрої не було (за 60 днів). Якщо вони трапляться, тут буде видно, який запис і яке поле, хто й коли змінив, з кнопками «Відкрити запис» і «Повернути іншу версію».'; });
  { const z = $('zcLostZip'); if(z) z.onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if(f) lostUi(null, [{ name: f.name, buf: await f.arrayBuffer() }]); }; }
  on('zcPassBtn', showNewPassword); on('zcOutBtn', b => { if(!b.dataset.armed){ b.dataset.armed = 1; b.textContent = 'Вийти? Натисніть ще раз'; return; } return signOut(); });
  on('zcZipAll', async b => { b.disabled = true; try { await downloadZipAll(); } finally { b.disabled = false; } });
  on('zcBkNow', async b => { b.disabled = true; try { if((Number(S.data._ts)||0) > (Number(S.data._savedTs)||0)) await push(); const n = await dailyBackup(true); $('zcBkRes').textContent = 'Копію створено: ' + n; fillBk(); } finally { b.disabled = false; } });
  $('zcRest').onchange = async ev => { const f = ev.target.files[0]; if(!f) return; try { const D = await importZip(await f.arrayBuffer(), true); alert('Дані відновлено з архіву: ' + summary(D) + '. Попередній стан збережено в резервних копіях у хмарі.'); } catch(e){ alert(e.message || e); } };
  fillBk();
}
async function fillBk(){ const el = $('zcBk'); if(!el) return; let list;
  try { list = await listBackups(); } catch(e){ el.textContent = isNet(e) ? 'Немає інтернету.' : 'Не вдалося отримати перелік: ' + (e.message || e); return; }
  if(!$('zcBk')) return;
  { const t = list[0] && Date.parse(list[0].created_at || list[0].updated_at || ''); if(t && t > (meta.bkAt || 0)){ meta.bkAt = t; saveMeta(); zipChip(); const zl = $('zcZipLast'); if(zl) zl.innerHTML = zipLastText(); } }
  el.innerHTML = list.length ? `<table class="list"><thead><tr><th>Копія</th><th>Розмір</th><th></th></tr></thead><tbody>${list.map((b, i) => `<tr><td>${H(b.name.replace(/\.zip$/, ''))}</td><td>${b.metadata && b.metadata.size ? Math.max(1, Math.round(b.metadata.size / 1024)) + ' КБ' : ''}</td><td style="white-space:nowrap"><button class="btn" data-zdl="${i}">Завантажити</button> <button class="btn" data-zrs="${i}">Відновити</button></td></tr>`).join('')}</tbody></table>` : 'Копій ще немає.';
  el.querySelectorAll('[data-zdl]').forEach(b => b.onclick = () => downloadCloudBackup(list[+b.dataset.zdl].name).catch(e => alert(e.message || e)));
  el.querySelectorAll('[data-zrs]').forEach(b => b.onclick = async () => { if(!b.dataset.armed){ b.dataset.armed = 1; b.textContent = 'Замінити поточні дані? Ще раз'; return; }
    b.disabled = true; try { await restoreCloudBackup(list[+b.dataset.zrs].name); alert('Дані відновлено з копії «' + list[+b.dataset.zrs].name + '». Попередній стан теж збережено в копіях.'); } catch(e){ alert(e.message || e); b.disabled = false; } }); }

function patchHelp(){ try { if(typeof HELP === 'undefined' || !Array.isArray(HELP)) return; (APPC.help || []).forEach(x => {
  const s = HELP.find(h => (x.id && h.id === x.id) || (x.tRe && x.tRe.test(h.t || ''))); if(s){ if(x.t) s.t = x.t; if(x.h) s.h = x.h; if(x.fix) s.h = x.fix(s.h); } else if(x.h) HELP.splice(x.at == null ? 1 : x.at, 0, { id: x.id, t: x.t, h: x.h }); }); } catch(e){ console.warn(e); } }


/* ---------- звіт 9119 → «Звітність» через хмару ---------- */
const OUT_APP = 'z9119-out';
async function sendReport(m){
  const R = reportFile(m, m); const body = JSON.stringify(R);
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: 'Звіт/' + m, body, hash: hash(body), ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; return R; }
function reportButton(){ const f = $('rFile'); if(!f || $('zcSend') || !C.ready) return;
  const b = document.createElement('button'); b.className = 'btn primary'; b.id = 'zcSend'; b.textContent = 'Передати у «Звітність»';
  f.className = 'btn'; f.parentNode.insertBefore(b, f); const hint = f.parentNode.querySelector('.hint'); if(hint) hint.textContent = 'Звіт за місяць одразу з’явиться у «Звітності» → «Доходи КВВ» → «Онлайн-замовлення 9119». Файл потрібен лише як копія.';
  b.onclick = async () => { b.disabled = true; const t = b.textContent; b.textContent = 'Передаю…';
    try { const R = await sendReport(S.month); b.textContent = '✓ Передано (' + R.rows.length + ' замовл.)'; setTimeout(() => { b.textContent = t; b.disabled = false; }, 4000); }
    catch(e){ alert('Не вдалося передати: ' + (isNet(e) ? 'немає інтернету' : (e.message || e))); b.textContent = t; b.disabled = false; } }; }
/* у «Звітності»: підхопити звіти, передані з 9119 */
async function checkInbox(){
  if(APP !== 'zv' || !C.ready || typeof kvvOnl !== 'function') return;
  const { data, error } = await sb.from(TABLE).select('key,hash,ts').eq('owner', own).eq('app', OUT_APP); if(error) throw error;
  meta.inbox = meta.inbox || {}; meta.inboxAt = (data || []).reduce((a, r) => Math.max(a, Number(r.ts) || 0), 0) || meta.inboxAt; saveMeta();
  const fresh = (data || []).filter(r => meta.inbox[r.key] !== r.hash); if(!fresh.length) return 0;
  const { data: rows0, error: e2 } = await sb.from(TABLE).select('key,body,hash,ts').eq('owner', own).eq('app', OUT_APP).in('key', fresh.map(r => r.key)); if(e2) throw e2;
  const rows = (rows0 || []).sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0)); // новіші звіти застосовуються останніми
  const got = []; let resGot = false;
  for(const r of rows || []){ let R; try { R = JSON.parse(r.body); } catch(e){ meta.inbox[r.key] = r.hash; continue; }
    if(R && R.type === 'z9119-results'){ S.data.z9res = R; meta.inbox[r.key] = r.hash; resGot = true; continue; }
    if(R && R.type === 'z9119-activity'){ S.data.z9act = R; meta.inbox[r.key] = r.hash; resGot = true; continue; }
    if(R && R.type === 'z9119-todo'){ meta.todo9 = R; meta.inbox[r.key] = r.hash; try { if(window.zvTodoDraw) window.zvTodoDraw(); } catch(e){ console.warn(e); } continue; } // помічник: у дані програми не пишеться
    /* далі лише звіти для Книги: рядки 'План/9119' (months — об’єкт) і 'Рішення/видалення' сюди не належать — раніше на «Плані» checkInbox падав, і новіші рядки (Результати, Активність) не доходили */
    if(!R || (R.type && R.type !== 'z9119-report') || !Array.isArray(R.months) || !/^Звіт\//.test(r.key)){ meta.inbox[r.key] = r.hash; continue; }
    const tin = String((R.seller || {}).tin || '').replace(/\D/g, '');
    const fops = typeof kvvFops === 'function' ? kvvFops() : (S.data.fops || []);
    const f = fops.find(x => String(x.code || '').replace(/\D/g, '') === tin) || (fops.length === 1 ? fops[0] : null);
    if(!f){ st.note = { kind:'inboxNoFop', tin }; continue; }
    const store = kvvOnl()[f.id] || (kvvOnl()[f.id] = {}); const at = new Date().toISOString();
    (R.months || []).forEach(k => { store[k] = { rows: (R.rows || []).filter(x => String(x.payDate).slice(0, 7) === k), at, file: 'з програми 9119 (хмара)' }; });
    meta.inbox[r.key] = r.hash; got.push({ months: R.months || [], n: (R.rows || []).length, fop: f.short || f.name }); }
  saveMeta();
  if(got.length){ save(); st.note = { kind:'inbox', got }; renderBannerC(); safeRender(); }
  else if(resGot){ save(); safeRender(); }
  else if(st.note && st.note.kind === 'inboxNoFop') renderBannerC();
  return got.length; }
/* «На видалення»: власник у «Звітності» приймає рішення щодо записів 9119, позначених на видалення іншими користувачами.
   Рішення лежать в одному рядку z9119-out 'Рішення/видалення' {type:'z9119-decisions', items:{id: {act:'del'|'restore', at}}};
   програма 9119 (будь-який її користувач) застосовує їх через z9ApplyDec() і сама прибирає запит зі свого переліку. */
const DEC_KEY = 'Рішення/видалення';
C.sendDecisions = async items => { if(!sb || !C.ready || !isOwner()) throw new Error('Рішення може приймати лише власник');
  const body = JSON.stringify({ type:'z9119-decisions', ts: Date.now(), items });
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: DEC_KEY, body, hash: hash(body), ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; return true; };
C.checkDec = () => checkDec();
async function checkDec(){ if(APP !== 'z9119' || !C.ready || typeof z9ApplyDec !== 'function') return 0;
  const { data, error } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', OUT_APP).in('key', [DEC_KEY]); if(error) throw error;
  const r = (data || []).find(x => x.key === DEC_KEY); if(!r || meta.decHash === r.hash) return 0;
  let n = 0; try { const B = JSON.parse(r.body); n = z9ApplyDec(B.items || {}); } catch(e){ console.warn('dec', e); }
  meta.decHash = r.hash; saveMeta(); if(n) schedulePush(300); return n; }

/* ---------- план виручки інтернет-магазину: «Звітність» → 9119 (build 240 / 9119 build 52) ----------
   «Звітність» власника рахує план поточного й наступного місяця (mvPlan9119) і кладе його в рядок z9119-out 'План/9119', коли він змінився.
   9119 (будь-який користувач, доступ як до z9119) читає рядок, тримає в meta.plan9 і показує угорі сторінки (z9PlanBar). */
const PLAN_KEY = 'План/9119';
async function planSync(){ if(APP !== 'zv' || !C.ready || !isOwner() || typeof mvPlan9119 !== 'function') return 0;
  let P = null; try { P = mvPlan9119(); } catch(e){ console.warn('plan', e); return 0; } if(!P) return 0;
  const body = JSON.stringify(P), h = hash(body); if(meta.planOut === h) return 0;
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: PLAN_KEY, body, hash: h, ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; meta.planOut = h; saveMeta(); return 1; }
async function planCheck(){ if(APP !== 'z9119' || !C.ready) return 0;
  const { data, error } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', OUT_APP).in('key', [PLAN_KEY]); if(error) throw error;
  const r = (data || [])[0]; if(!r){ if(meta.plan9){ meta.plan9 = null; meta.planHash = ''; saveMeta(); planBarC(); } return 0; }
  if(r.hash === meta.planHash) return 0;
  try { meta.plan9 = JSON.parse(r.body); } catch(e){ return 0; } meta.planHash = r.hash; saveMeta(); planBarC(); return 1; }
/* реєстри NovaPay: «Звітність» → 9119 (build 429 / 9119 build 119): рядок z9119-out 'Оплати/NovaPay' {type, regs:[{d, r, s}]};
   9119 ставить за ними дату оплати отриманим замовленням (z9ApplyNv). Замовлення отримують і без нових реєстрів, тому зіставляємо щоразу. */
const NV_KEY = 'Оплати/NovaPay';
async function nvSync(){ if(APP !== 'zv' || !C.ready || !isOwner() || typeof npcRegs9119 !== 'function') return 0;
  const R = npcRegs9119(); if(!R) return 0; const body = JSON.stringify(R), h = hash(body); if(meta.nvOut === h) return 0;
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: NV_KEY, body, hash: h, ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; meta.nvOut = h; saveMeta(); return 1; }
async function nvCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9ApplyNv !== 'function') return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', OUT_APP).in('key', [NV_KEY]); if(error) throw error;
  const r = (data || [])[0]; if(!r) return 0;
  if(r.hash !== meta.nvHash){ const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', OUT_APP).in('key', [NV_KEY]); if(e2) throw e2;
    const x = (rows || [])[0]; if(!x) return 0; try { meta.nv = JSON.parse(x.body); } catch(e){ return 0; } meta.nvHash = x.hash; saveMeta(); }
  const n = z9ApplyNv(meta.nv); if(n){ save(); schedulePush(300); safeRender(); } return n; }
const planBarC = () => { try { if(typeof z9PlanBar === 'function') z9PlanBar(); } catch(e){ console.warn(e); } };
C.plan = () => meta.plan9 || null;

/* ---------- Нова пошта (9119): статуси ТТН ----------
   Сервер (tools/supabase-np.sql: pg_cron кожні 15 хв + pg_net) пише відповідь НП у рядок z9119-np 'НП/статуси' {items:{ттн:{c,s,cod,ap,…}}, at, err}.
   Тут: прочитати рядок, коли змінився hash, зберегти в meta.np (видно й без інтернету) і віддати програмі z9ApplyNp(), яка ставить дати.
   API-ключ НП у браузер не потрапляє: його записує лише RPC zv_np_key (власник), читає тільки сервер. */
const NP_APP = 'z9119-np', NP_KEY = 'НП/статуси', NP_MADE = 'НП/створені';
const noSql = e => e && (e.code === 'PGRST202' || e.code === '42883' || /Could not find the function|does not exist/i.test(e.message || ''));
async function npRpc(fn, args){ const { data, error } = await sb.rpc(fn, args || {}); if(error){ if(noSql(error)) return { nosql: true }; throw error; } return typeof data === 'string' ? JSON.parse(data) : (data || {}); }
async function npCheck(){ if(APP !== 'z9119' || !C.ready) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', NP_APP).in('key', [NP_KEY, NP_MADE]); if(error) throw error;
  const hs = {}; (data || []).forEach(x => { hs[x.key] = x.hash; });
  const need = [NP_KEY, NP_MADE].filter(k => hs[k] && hs[k] !== (k === NP_KEY ? meta.npHash : meta.npMadeHash)); if(!need.length) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', NP_APP).in('key', need); if(e2) throw e2;
  let n = 0;
  for(const r of rows || []){ let B; try { B = JSON.parse(r.body); } catch(e){ continue; }
    if(r.key === NP_KEY){ meta.np = { items: B.items || {}, at: B.at || '', err: B.err || '' }; meta.npHash = r.hash; saveMeta();
      try { n += typeof z9ApplyNp === 'function' ? z9ApplyNp(meta.np.items) : 0; } catch(e){ console.warn('np', e); } }
    else { meta.npMade = B.items || {}; meta.npMadeHash = r.hash; saveMeta();
      try { n += typeof z9ApplyNpMade === 'function' ? z9ApplyNpMade(meta.npMade) : 0; } catch(e){ console.warn('np made', e); } } }
  if(n) schedulePush(300); return n; }
/* запит до API Нової пошти через сервер (tools/supabase-np.sql: zv_np_ask → pg_net, відповідь забираємо zv_np_res); ключ додає сервер */
async function npCall(method, props, ref, wait){ const r = await npRpc('zv_np_ask', { p_owner: own, p_method: method, p_props: props || {}, p_ref: ref || null });
  if(r.nosql) throw new Error('спершу власник має ще раз запустити SQL Нової пошти («Налаштування» → «Нова пошта» → «Скопіювати SQL» → Run у Supabase)');
  if(r.nokey) throw new Error('немає API-ключа Нової пошти (його вставляє власник у «Налаштування» → «Нова пошта»)');
  if(r.err) throw new Error(r.err); if(r.dup) return { dup: r.dup };
  const t0 = Date.now(), lim = wait || 30000; let w = 500;
  while(Date.now() - t0 < lim){ await sleep(w); w = Math.min(1500, w + 250);
    const a = await npRpc('zv_np_res', { p_owner: own, p_ids: [r.id] }); const x = (Array.isArray(a) ? a : [])[0];
    if(x && x.st !== 'sent'){ if(x.st === 'error') throw new Error(x.err || 'Нова пошта відповіла помилкою'); return x.res || {}; } }
  throw new Error('Нова пошта не відповіла за ' + Math.round(lim / 1000) + ' секунд. Спробуйте ще раз за хвилину.'); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PAN_SQLS = ['tools/supabase-keg.sql', 'tools/supabase-kegfeed.sql', 'tools/supabase-markup.sql']; // build 458: «Термін КЕГ» і «Націнка» — один текст, порядок важливий
async function copySqlFile(path, mark){ const L = [].concat(path), t = (await Promise.all(L.map(async x => { const r = await fetch(x, { cache: 'no-store' }); if(!r.ok) throw new Error('не вдалося завантажити SQL'); return r.text(); }))).join('\n\n'); if(!mark.test(t)) throw new Error('не вдалося завантажити SQL'); // кілька файлів — одним запуском
  try { await navigator.clipboard.writeText(t); return true; } catch(e){ const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch(_){} ta.remove(); return ok; } }
C.np = {
  data: () => meta.np || null,
  state: async () => npRpc('zv_np_state', { p_owner: own }),
  saveKey: async k => { if(!isOwner()) throw new Error('Ключ може змінити лише власник даних'); const r = await npRpc('zv_np_key', { p_key: k }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  copySql: () => copySqlFile('tools/supabase-np.sql', /zv_np_tick/),
  pullSoon: async () => { try { for(let i = 0; i < 6; i++){ await sleep(3000); const p = await npRpc('zv_np_pull', { p_owner: own }); if(!p.pending) break; } await npCheck(); } catch(e){ console.warn('np', e); } },
  refresh: async () => { const r = await npRpc('zv_np_refresh', { p_owner: own }); if(r.nosql || !r.key) return r;
    let err = ''; for(let i = 0; i < 8; i++){ await sleep(2500); const p = await npRpc('zv_np_pull', { p_owner: own }); err = p.err || ''; if(!p.pending) break; }
    const applied = await npCheck(); return Object.assign(r, { err, applied }); },
  /* створення ТТН: довідники, відправник, ТТН, наклейка, номер у Prom/Rozetka */
  made: () => meta.npMade || {},
  call: (method, props, ref, wait) => npCall(method, props, ref, wait),
  sender: async () => npRpc('zv_np_snd_get', { p_owner: own }),
  saveSender: async snd => { if(!isOwner()) throw new Error('Відправника може змінити лише власник даних'); const r = await npRpc('zv_np_snd', { p_snd: snd }); if(r.nosql) throw new Error('спочатку запустіть SQL ще раз'); return r; },
  label: async (refs, kind) => { const r = await npCall('print:' + (kind || 'marking100'), { refs }, null, 30000); return r.html || ''; },
  pdf: async (refs, kind) => { if(!isOwner()) throw new Error('PDF-наклейка лише для власника'); const r = await npRpc('zv_np_pdf', { p_refs: refs, p_kind: kind || 'marking100' }); if(r.nosql) throw new Error('спочатку запустіть SQL ще раз'); return r.url || ''; },
  mkt: async (ref, src, id, ttn) => { const r = await npRpc('zv_np_mkt', { p_owner: own, p_ref: ref, p_src: src, p_id: String(id), p_ttn: ttn }); if(r.nosql) throw new Error('спочатку власник має ще раз запустити SQL Нової пошти'); setTimeout(() => npCheck().catch(() => {}), 2500); return r; },
  check: () => npCheck(),
};

/* ---------- Банківські виписки через API («Звітність», build 244): ПриватБанк «Автоклієнт» ----------
   Сервер (tools/supabase-bank.sql: pg_cron кожні 30 хв + pg_net) пише операції за 45 днів у рядок zv-bank 'Банк/Приват'
   {ops:{fopId:[{id,a,d,tm,s,k,t,no,cn,ce,ca}]}, st:{fopId:{ok,err,start}}, at}.
   Тут: прочитати рядок, коли змінився hash, і віддати програмі bankApply() (надходження → Журнал продаж/Книга, списання КВВ → Книга ОДВ).
   Токени в браузер не потрапляють: записує лише RPC zv_bank_key (власник), читає тільки сервер.
   Звірка післяплати НП: C.bank.np() приносить статуси НП (z9119-np 'НП/статуси') і замовлення 9119 з хмари. */
/* build 264: ще й NovaPay — рядок 'Банк/НоваПей' (tools/supabase-bank.sql, процедура zv_bank_np_run щохвилини, SOAP через розширення http) */
const BANK_APP = 'zv-bank', BANK_KEYS = ['Банк/Приват', 'Банк/НоваПей'], NPREG_KEY = 'Банк/Реєстри НП'; /* build 515: файли реєстрів NovaPay (склад за ТТН) */
async function bankCheck(force){ if(APP !== 'zv' || !C.ready || !isOwner()) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', BANK_APP).in('key', BANK_KEYS); if(error) throw error;
  const h = (data || []).map(r => r.key + ':' + r.hash).sort().join('|'); if(!h || (h === meta.bankHash && !force)) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', BANK_APP).in('key', BANK_KEYS); if(e2) throw e2;
  const D = { st: {}, stN: {}, at: '' }; if(meta.bank && meta.bank.reg) { D.reg = meta.bank.reg; D.regI = meta.bank.regI; } const Bs = [];
  for(const r of rows || []){ let B; try { B = JSON.parse(r.body); } catch(e){ continue; } B.bank = B.bank || (r.key === 'Банк/НоваПей' ? 'novapay' : 'privat'); Bs.push(B);
    if(B.bank === 'novapay') D.stN = B.st || {}; else { D.st = B.st || {}; D.at = B.at || ''; } }
  meta.bank = D; meta.bankHash = h; saveMeta();
  let n = 0; for(const B of Bs){ try { n += typeof bankApply === 'function' ? bankApply(B) : 0; } catch(e){ console.warn('bank', e); } }
  if(n){ schedulePush(300); safeRender(); } return n; }
/* склад реєстрів: розбираємо, коли змінився файл або з'явилися нові надходження (реєстр міг прийти раніше за виписку) */
async function npRegCheck(){ if(APP !== 'zv' || !C.ready || !isOwner() || typeof npcRegApply !== 'function') return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', BANK_APP).in('key', [NPREG_KEY]); if(error) throw error;
  const r = (data || [])[0]; if(!r) return 0; const h = r.hash + '|' + incFops().reduce((a, f) => a + npcIncome(f.id).length, 0); if(h === meta.npRegHash) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', BANK_APP).in('key', [NPREG_KEY]); if(e2) throw e2;
  const x = (rows || [])[0]; if(!x) return 0; let B; try { B = JSON.parse(x.body); } catch(e){ return 0; }
  const n = await npcRegApply(B); meta.bank = Object.assign({}, meta.bank, { reg: B.st || {}, regI: S.npcRegInfo || null }); meta.npRegHash = h; saveMeta();
  if(n){ save(); schedulePush(300); } safeRender(); return n; }
let npzCache = null;
async function npzLoad(){ if(npzCache && Date.now() - npzCache.t < 60000) return npzCache.v;
  const { data, error } = await sb.from(TABLE).select('app,key,body').eq('owner', own).in('app', ['z9119', NP_APP]).in('key', [NP_KEY, 'Замовлення/замовлення.json', 'Замовлення 9119/замовлення-9119.json', 'Покупці/покупці.json']); if(error) throw error;
  const v = { items: {}, at: '', err: '', orders: [] }; const cc = {}; /* ЄДРПОУ покупця: звірка оплат на ПриватБанк */
  for(const r of data || []){ let B; try { B = JSON.parse(r.body); } catch(e){ continue; }
    if(r.key === 'Покупці/покупці.json'){ (B.customers || []).forEach(c => { const k = String(c && c.edrpou || '').replace(/\D/g, ''); if(k.length === 8) cc[c.id] = k; }); continue; }
    if(r.app === NP_APP){ v.items = B.items || {}; v.at = B.at || ''; v.err = B.err || ''; }
    else (r.key === 'Замовлення/замовлення.json' ? (B.orders || []) : (B.n9orders || [])).forEach(o => { if(o && !o.cancel && (o.ttn || r.key !== 'Замовлення/замовлення.json')) v.orders.push({ cid: o.customerId || '', no: o.no, ext: o.ext || '', date: o.date, ttn: String(o.ttn || '').replace(/\D/g, ''), platform: o.platform || '', payDate: o.payDate || '', rcv: o.rcvDate || '', bg: o.payT === 'bg' ? 1 : 0, n9: r.key === 'Замовлення/замовлення.json' ? 0 : 1, nv: o.npAuto && o.npAuto.nv || null, sum: (o.items || []).reduce((a, i) => a + (Number(i.qty || i.q || 0) * Number(i.price || i.pr || 0) || Number(i.sum || 0) || 0), 0) }); }); }
  v.orders.forEach(o => { if(cc[o.cid]) o.cc = cc[o.cid]; delete o.cid; }); npzCache = { t: Date.now(), v }; return v; }
C.bank = {
  data: () => meta.bank || null,
  state: async () => npRpc('zv_bank_state', { p_owner: own }),
  saveKey: async (fop, token, start) => { if(!isOwner()) throw new Error('Токен може змінити лише власник даних'); const r = await npRpc('zv_bank_key', { p_fop: fop, p_token: token, p_start: start || null }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase (кнопка «Скопіювати SQL»)'); return r; },
  saveNp: async (fop, login, token, cert, start) => { if(!isOwner()) throw new Error('Ключ може змінити лише власник даних'); const r = await npRpc('zv_bank_np_key', { p_fop: fop, p_login: login || null, p_token: token, p_cert: cert || null, p_start: start || null }); if(r.nosql) throw new Error('спочатку ще раз виконайте SQL банків у Supabase (кнопка «Скопіювати SQL»)'); return r; },
  copySql: () => copySqlFile('tools/supabase-bank.sql', /zv_bank_np_reg_/),
  refresh: async () => { const r = await npRpc('zv_bank_refresh', { p_owner: own }); if(r.nosql) return r;
    let err = ''; for(let i = 0; i < 30; i++){ await sleep(2500); const p = await npRpc('zv_bank_pull', { p_owner: own }); err = p.err || ''; if(!p.pending) break; }
    const applied = await bankCheck(true); await npRegCheck().catch(e => console.warn('npreg', e)); return Object.assign(r, { err, applied }); },
  check: f => bankCheck(f),
  np: f => { if(f) npzCache = null; return npzLoad(); },
  /* build 270: створити платіж у Приват24 (непідписаний; підписує власник у банку). pay = {payer, iban, code, name, sum, purpose, again} */
  pay: async (fop, id, pay, onWait) => { if(!isOwner()) throw new Error('Платіж може створити лише власник даних');
    const r = await npRpc('zv_bank_pay', { p_fop: fop, p_id: id, p_pay: pay }); if(r.nosql) throw new Error('спершу ще раз виконайте SQL банків у Supabase («Банки (API)» → «Скопіювати SQL»)');
    let row = r; for(let i = 0; i < 40 && row.st === 'sent'; i++){ if(onWait) onWait(i); await sleep(i < 5 ? 1500 : 3000);
      const s = await npRpc('zv_bank_pay_st', { p_ids: [id] }); row = (s.rows || [])[0] || row; }
    return row; },
  payState: async ids => { const s = await npRpc('zv_bank_pay_st', { p_ids: ids }); return s.rows || []; },
};

/* ---------- Prom.ua (9119): нові замовлення в «Онлайн продажі» ----------
   Сервер (tools/supabase-prom.sql: pg_cron кожні 10 хв + pg_net) пише стислі замовлення Prom у рядок z9119-prom 'Prom/замовлення' {items:{id:{…}}, at, err, start}.
   Тут: прочитати рядок, коли змінився hash, зберегти в meta.prom і віддати програмі z9ApplyProm(), яка створює замовлення (id 'prom-<id>', тож два пристрої не створять дубль).
   Токен Prom у браузер не потрапляє: його записує лише RPC zv_prom_key (власник), читає тільки сервер. */
const PROM_APP = 'z9119-prom', PROM_KEY = 'Prom/замовлення';
async function promCheck(force){ if(APP !== 'z9119' || !C.ready) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', PROM_APP).in('key', [PROM_KEY]); if(error) throw error;
  const h = ((data || [])[0] || {}).hash; if(!h || (h === meta.promHash && !force)) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', PROM_APP).in('key', [PROM_KEY]); if(e2) throw e2;
  const r = (rows || [])[0]; if(!r) return 0; let B; try { B = JSON.parse(r.body); } catch(e){ return 0; }
  meta.prom = { items: B.items || {}, at: B.at || '', err: B.err || '', start: B.start || '' }; meta.promHash = r.hash; saveMeta();
  let n = 0; try { n = typeof z9ApplyProm === 'function' ? z9ApplyProm(meta.prom.items, meta.prom.start) : 0; } catch(e){ console.warn('prom', e); }
  if(n) schedulePush(300); return n; }
C.prom = {
  data: () => meta.prom || null,
  state: async () => npRpc('zv_prom_state', { p_owner: own }),
  saveKey: async (k, start) => { if(!isOwner()) throw new Error('Токен може змінити лише власник даних'); const r = await npRpc('zv_prom_key', { p_token: k, p_start: start || null }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  copySql: () => copySqlFile('tools/supabase-prom.sql', /zv_prom_tick/),
  pullSoon: async () => { try { for(let i = 0; i < 6; i++){ await sleep(3000); const p = await npRpc('zv_prom_pull', { p_owner: own }); if(!p.pending) break; } await promCheck(true); } catch(e){ console.warn('prom', e); } },
  refresh: async () => { const r = await npRpc('zv_prom_refresh', { p_owner: own }); if(r.nosql || !r.key) return r;
    let err = ''; for(let i = 0; i < 8; i++){ await sleep(2500); const p = await npRpc('zv_prom_pull', { p_owner: own }); err = p.err || ''; if(!p.pending) break; }
    const added = await promCheck(true); return Object.assign(r, { err, added }); },
  /* build 51: змінити статус замовлення в Prom (сервер: zv_prom_status → POST /orders/set_status); чекаємо відповіді до ~12 с */
  status: async (ref, id, status, reason, text) => { const r = await npRpc('zv_prom_status', { p_owner: own, p_ref: ref, p_id: String(id), p_status: status, p_reason: reason || null, p_text: text || null });
    if(r.nosql || r.nokey || !r.id) return r;
    for(let i = 0; i < 6; i++){ await sleep(2000); const a = await npRpc('zv_prom_status_res', { p_owner: own, p_ids: [r.id] }); const j = (Array.isArray(a) ? a : [])[0];
      if(j && j.st !== 'sent'){ r.job = j; break; } }
    return r; },
  statusRes: async ids => { const a = await npRpc('zv_prom_status_res', { p_owner: own, p_ids: ids }); return Array.isArray(a) ? a : []; },
};

/* ---------- Rozetka (9119): нові замовлення в «Онлайн продажі» ----------
   Сервер (tools/supabase-rozetka.sql: pg_cron кожні 10 хв + pg_net) входить у Rozetka Seller API логіном і паролем продавця
   і пише стислі замовлення в рядок z9119-rozetka 'Rozetka/замовлення' {items:{id:{…}}, at, err, start}.
   Тут: прочитати рядок, коли змінився hash, зберегти в meta.rz і віддати програмі z9ApplyRozetka() (id 'rz-<id>', без дублів).
   API-токен, логін і пароль у браузер не повертаються: їх записує лише RPC zv_rz_key (власник), читає тільки сервер. */
const RZ_APP = 'z9119-rozetka', RZ_KEY = 'Rozetka/замовлення';
async function rzCheck(force){ if(APP !== 'z9119' || !C.ready) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', RZ_APP).in('key', [RZ_KEY]); if(error) throw error;
  const h = ((data || [])[0] || {}).hash; if(!h || (h === meta.rzHash && !force)) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', RZ_APP).in('key', [RZ_KEY]); if(e2) throw e2;
  const r = (rows || [])[0]; if(!r) return 0; let B; try { B = JSON.parse(r.body); } catch(e){ return 0; }
  meta.rz = { items: B.items || {}, at: B.at || '', err: B.err || '', start: B.start || '' }; meta.rzHash = r.hash; saveMeta();
  let n = 0; try { n = typeof z9ApplyRozetka === 'function' ? z9ApplyRozetka(meta.rz.items, meta.rz.start) : 0; } catch(e){ console.warn('rozetka', e); }
  if(n) schedulePush(300); return n; }
C.rozetka = {
  data: () => meta.rz || null,
  state: async () => npRpc('zv_rz_state', { p_owner: own }),
  saveKey: async (login, pass, start, api) => { if(!isOwner()) throw new Error('Доступ Rozetka може змінити лише власник даних'); const r = await npRpc('zv_rz_key', { p_login: login, p_pass: pass, p_start: start || null, p_api: api === undefined ? null : api }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  copySql: () => copySqlFile('tools/supabase-rozetka.sql', /zv_rz_tick/),
  pullSoon: async () => { try { for(let i = 0; i < 8; i++){ await sleep(3000); const p = await npRpc('zv_rz_pull', { p_owner: own }); if(!p.pending) break; } await rzCheck(true); } catch(e){ console.warn('rozetka', e); } },
  refresh: async () => { const r = await npRpc('zv_rz_refresh', { p_owner: own }); if(r.nosql || !r.key || r.bad) return r;
    let err = ''; for(let i = 0; i < 10; i++){ await sleep(2500); const p = await npRpc('zv_rz_pull', { p_owner: own }); err = p.err || ''; if(!p.pending) break; }
    const added = await rzCheck(true); return Object.assign(r, { err, added }); },
};

/* ---------- Епіцентр (9119): замовлення маркетплейсу в «Онлайн продажі» (build 61) ----------
   Сервер (tools/supabase-epicentr.sql: pg_cron кожні 10 хв + pg_net) питає Merchant API Епіцентру і пише стислі замовлення
   в рядок z9119-epicentr 'Епіцентр/замовлення' {items:{№:{…}}, at, err, start}. Тут: прочитати рядок, коли змінився hash,
   зберегти в meta.ep і віддати програмі z9ApplyEpicentr() (id 'ep-<№>', без дублів). Токен у браузер не повертається (RPC zv_ep_key, лише власник). */
const EP_APP = 'z9119-epicentr', EP_KEY = 'Епіцентр/замовлення';
async function epCheck(force){ if(APP !== 'z9119' || !C.ready) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', EP_APP).in('key', [EP_KEY]); if(error) throw error;
  const h = ((data || [])[0] || {}).hash; if(!h || (h === meta.epHash && !force)) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', EP_APP).in('key', [EP_KEY]); if(e2) throw e2;
  const r = (rows || [])[0]; if(!r) return 0; let B; try { B = JSON.parse(r.body); } catch(e){ return 0; }
  meta.ep = { items: B.items || {}, at: B.at || '', err: B.err || '', start: B.start || '' }; meta.epHash = r.hash; saveMeta();
  let n = 0; try { n = typeof z9ApplyEpicentr === 'function' ? z9ApplyEpicentr(meta.ep.items, meta.ep.start) : 0; } catch(e){ console.warn('epicentr', e); }
  if(n) schedulePush(300); return n; }
C.epicentr = {
  data: () => meta.ep || null,
  state: async () => npRpc('zv_ep_state', { p_owner: own }),
  saveKey: async (k, start) => { if(!isOwner()) throw new Error('Токен може змінити лише власник даних'); const r = await npRpc('zv_ep_key', { p_token: k, p_start: start || null }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  copySql: () => copySqlFile('tools/supabase-epicentr.sql', /zv_ep_tick/),
  pullSoon: async () => { try { for(let i = 0; i < 6; i++){ await sleep(3000); const p = await npRpc('zv_ep_pull', { p_owner: own }); if(!p.pending) break; } await epCheck(true); } catch(e){ console.warn('epicentr', e); } },
  refresh: async () => { const r = await npRpc('zv_ep_refresh', { p_owner: own }); if(r.nosql || !r.key) return r;
    let err = ''; for(let i = 0; i < 8; i++){ await sleep(2500); const p = await npRpc('zv_ep_pull', { p_owner: own }); err = p.err || ''; if(!p.pending) break; }
    const added = await epCheck(true); return Object.assign(r, { err, added }); },
};

/* ---------- Brain (9119, build 136): щоденний прайс, фото й описи постачальника ----------
   Сервер (tools/supabase-brain.sql: pg_cron щохвилини + http) пише рядки z9119-brain 'Brain/прайс' {at, n, rows} і 'Brain/картки' {items:{код:{p,d,a,c}}}.
   Тут: прочитати рядок, коли змінився hash, і віддати програмі z9BrainPrice / z9BrainCards. Логін і пароль у браузер не повертаються. */
const BR_APP = 'z9119-brain', BR_P = 'Brain/прайс', BR_F = 'Brain/повний', BR_C = 'Brain/картки';
async function brCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9BrainPrice !== 'function') return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', BR_APP).in('key', [BR_P, BR_F, BR_C]); if(error) throw error;
  meta.br = meta.br || {}; const need = (data || []).filter(x => x.hash && x.hash !== meta.br[x.key]).map(x => x.key); if(!need.length) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', BR_APP).in('key', need); if(e2) throw e2;
  let n = 0; for(const k of [BR_P, BR_F, BR_C]){ const r = (rows || []).find(x => x.key === k); if(!r) continue; let B; try { B = JSON.parse(r.body); } catch(e){ continue; }
    n += (k !== BR_C ? await z9BrainPrice(B, r.hash, k === BR_F) : await z9BrainCards(B.items)) || 0; meta.br[k] = r.hash; saveMeta(); }
  if(n) schedulePush(300); return n; }
C.brain = {
  state: async () => npRpc('zv_br_state', { p_owner: own }),
  saveKey: async (login, pass, target) => { if(!isOwner()) throw new Error('Доступ Brain може змінити лише власник даних'); const r = await npRpc('zv_br_key', { p_login: login, p_pass: pass, p_target: target }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  price: async () => npRpc('zv_br_ask', { p_owner: own, p_ids: null }),
  cards: async ids => { const r = await npRpc('zv_br_ask', { p_owner: own, p_ids: ids }); if(r.key && !r.bad) C.brain.soon(); return r; },
  copySql: () => copySqlFile(['tools/supabase-brain.sql', 'tools/supabase-tariffs.sql'], /zv_br_tick[^]*zv_tr_tick/),
  soon: async cb => { try { for(let i = 0; i < 180; i++){ await sleep(i < 40 ? 10000 : 20000); const s = await C.brain.state(); await brCheck(); if(cb) cb(s); if(s.err || s.bad || (!s.want && !s.ids && !s.full_go && s.targets)) break; } } catch(e){ console.warn('brain', e); } },
};
/* ---------- 9119 build 153: прайси постачальників за посиланням (tools/supabase-feeds.sql) ----------
   Рядки z9119-feed 'Прайс/<постачальник>' {at, n, tot, cur, buyf, rows}; коли змінився hash, рядок отримує програма (z9FeedPrice). Адреси назад із сервера не повертаються. */
const FD_APP = 'z9119-feed';
async function fdCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9FeedPrice !== 'function') return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', FD_APP); if(error) throw error;
  meta.fd = meta.fd || {}; let n = 0;
  for(const x of data || []){ if(!x.hash || x.hash === meta.fd[x.key]) continue;
    const { data: rows, error: e2 } = await sb.from(TABLE).select('body,hash').eq('owner', own).eq('app', FD_APP).in('key', [x.key]); if(e2) throw e2; const r = (rows || [])[0]; if(!r) continue; let B; try { B = JSON.parse(r.body); } catch(e){ continue; }
    const k = await z9FeedPrice(x.key.replace(/^Прайс\//, ''), B, r.hash); if(k == null) continue; // постачальника ще немає на цьому комп’ютері
    n += k; meta.fd[x.key] = r.hash; saveMeta(); }
  if(n) schedulePush(300); return n; }
C.feed = {
  state: async () => npRpc('zv_fd_state', { p_owner: own }),
  save: async (sup, url, url2) => { if(!isOwner()) throw new Error('Посилання може змінити лише власник даних'); const r = await npRpc('zv_fd_save', { p_sup: sup, p_url: url, p_url2: url2 }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); if(url === null && meta.fd){ delete meta.fd['Прайс/' + sup]; saveMeta(); } return r; },
  ask: async sup => npRpc('zv_fd_ask', { p_owner: own, p_sup: sup }),
  cards: async (sup, ids) => npRpc('zv_fd_cards', { p_owner: own, p_sup: sup, p_ids: ids }),
  copySql: () => copySqlFile('tools/supabase-feeds.sql', /zv_fd_tick/),
  check: () => fdCheck(),
  soon: async cb => { try { for(let i = 0; i < 90; i++){ await sleep(10000); const s = await C.feed.state(); await fdCheck(); if(cb) cb(s); if(!(s.L || []).some(x => x.want)) break; } } catch(e){ console.warn('feed', e); } },
};
/* ---------- 9119 build 158: Rozetka за власним посиланням (tools/supabase-rzfile.sql) ----------
   Файл для Rozetka відкривається без входу: публічний ключ бази стоїть у самій адресі, доступ дає лише випадковий k. */
C.rzfile = {
  state: async () => { const r = await npRpc('zv_rf_info', { p_owner: own }); meta.rf = meta.rf || {}; const on = !!r.S; if(meta.rf.on !== on){ meta.rf.on = on; saveMeta(); } return r; },
  list: async () => npRpc('zv_rf_list', { p_owner: own }),
  set: async (cfg, fl) => { const r = await npRpc('zv_rf_set', { p_owner: own, p_cfg: cfg, p_fl: fl }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  ask: async () => npRpc('zv_rf_ask', { p_owner: own }),
  save: async (url, url2) => { if(!isOwner()) throw new Error('Посилання може змінити лише власник даних'); const r = await npRpc('zv_rf_save', { p_url: url, p_url2: url2 }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  token: async () => npRpc('zv_rf_token'),
  pars: async cat => npRpc('zv_rf_pars', { p_owner: own, p_cat: cat }),
  card: async (id, code) => meta.rf && meta.rf.on ? npRpc('zv_rf_card', { p_owner: own, p_id: id, p_code: code }) : null,
  url: k => CONF.url.replace(/\/$/, '') + '/rest/v1/rpc/zv_rf_xml?k=' + encodeURIComponent(k) + '&apikey=' + encodeURIComponent(CONF.key),
  copySql: () => copySqlFile(['tools/supabase-feeds.sql', 'tools/supabase-rzfile.sql'], /zv_fd_tick[^]*zv_rf_tick/),
  soon: async cb => { try { for(let i = 0; i < 60; i++){ await sleep(8000); const s = await C.rzfile.state(); if(cb) cb(s); if(!s.dirty && !(s.S && s.S.want)) break; } } catch(e){ console.warn('rzfile', e); } },
};
/* найменші ціни залежать від прайсів постачальників: раз на пів години звіряємо їх із тим, що має сервер */
async function rfCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9RfFloor !== 'function' || (rfCheck.at && Date.now() - rfCheck.at < 30 * 60000)) return; rfCheck.at = Date.now();
  const s = await C.rzfile.state(); if(!s.S || !s.cfg) return; const fl = await z9RfFloor(s.cfg), js = JSON.stringify(fl), h = js.length + ':' + [...js].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7); if(Object.keys(fl).length && meta.rf.h !== h){ await C.rzfile.set(null, fl); meta.rf.h = h; saveMeta(); } }
/* ---------- 9119 build 159: ціни й наявність на Prom через API (tools/supabase-promsync.sql) ---------- */
C.promsync = {
  state: async () => { const r = await npRpc('zv_ps_info', { p_owner: own }); meta.ps = meta.ps || {}; const on = !!r.P; if(meta.ps.on !== on){ meta.ps.on = on; saveMeta(); } return r; },
  codes: async () => String((await npRpc('zv_ps_codes', { p_owner: own })).k || '').split('\n').filter(Boolean),
  list: async () => npRpc('zv_ps_list', { p_owner: own }),
  set: async (cfg, rows) => { const r = await npRpc('zv_ps_set', { p_owner: own, p_cfg: cfg, p_rows: rows }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  live: async on => { if(!isOwner()) throw new Error('Увімкнути оновлення може лише власник даних'); return npRpc('zv_ps_live', { p_on: !!on }); },
  ask: async what => { const r = await npRpc('zv_ps_ask', { p_owner: own, p_what: what }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; },
  copySql: () => copySqlFile('tools/supabase-promsync.sql', /zv_ps_tick/),
  check: now => { if(now) psCheck.at = 0; return psCheck(); },
};
/* раз на 10 хвилин: якщо ціни, наявність або перелік товарів на Prom змінились — надіслати серверу нові ціни */
async function psCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9PsRows !== 'function' || (psCheck.at && Date.now() - psCheck.at < 10 * 60000)) return; psCheck.at = Date.now();
  const s = await C.promsync.state(), P = s.P; if(!P || !P.list_at || !P.cfg || !P.cfg.sup) return; if(!psCheck.k || psCheck.la !== P.list_at){ psCheck.k = await C.promsync.codes(); psCheck.la = P.list_at; }
  const t = await z9PsRows(P.cfg, psCheck.k), h = t.length + ':' + [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7); if(t && (meta.ps.h !== h || !P.rows_at)){ await C.promsync.set(null, t); meta.ps.h = h; saveMeta(); } }
/* ---------- 9119 build 138: комісії Prom і Rozetka (tools/supabase-tariffs.sql: раз на тиждень) ----------
   Рядки z9119-tariff 'Комісії/prom' і 'Комісії/rozetka' {at, rows}; коли змінився hash, їх отримує програма (z9Tariff). */
const TR_K = { prom: 'Комісії/prom', rz: 'Комісії/rozetka' };
async function trCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9Tariff !== 'function') return 0;
  const T = () => sb.from(TABLE), { data, error } = await T().select('key,hash').eq('owner', own).eq('app', 'z9119-tariff'); if(error) throw error;
  meta.tr = meta.tr || {}; const have = await z9TariffHas(), need = (data || []).filter(x => x.hash && (x.hash !== meta.tr[x.key] || !have[x.key])).map(x => x.key); if(!need.length) return 0;
  const { data: rows, error: e2 } = await T().select('key,body,hash').eq('owner', own).eq('app', 'z9119-tariff').in('key', need); if(e2) throw e2;
  for(const r of rows || []){ let B; try { B = JSON.parse(r.body); } catch(e){ continue; } const k = Object.keys(TR_K).find(x => TR_K[x] === r.key); if(!k) continue; await z9Tariff(k, B, r.hash); meta.tr[r.key] = r.hash; saveMeta(); }
  await z9TariffDone(); return (rows || []).length; }
C.tariff = {
  state: async () => npRpc('zv_tr_state', { p_owner: own }),
  ask: async () => npRpc('zv_tr_ask', { p_owner: own }),
  copySql: () => C.brain.copySql(),
  soon: async () => { try { for(let i = 0; i < 12; i++){ await sleep(10000); const s = await C.tariff.state(); await trCheck(); if(!s.want) break; } } catch(e){ console.warn('tariff', e); } },
};

/* ---------- Чати покупців (9119): Prom і Rozetka ----------
   Сервер (tools/supabase-chat.sql: pg_cron щохвилини + pg_net) пише повідомлення в рядки z9119-chat '<Джерело>/чати' {rooms:{ident:{rid,n,ph}}, msgs:{id:{r,b,d,u,me,s,…}}, at, err}.
   Тут: прочитати рядок, коли змінився hash, тримати лише в пам’яті (без localStorage: рядок може бути великим) і сказати програмі z9ApplyChat().
   Відповідь і «прочитано» — через RPC zv_chat_reply / zv_chat_read: запит до маркетплейсу робить сервер, токен у браузер не потрапляє. */
const CHAT_APP = 'z9119-chat', CHAT_KEYS = { prom: 'Prom/чати', rozetka: 'Rozetka/чати' };
const chatMem = {}, chatHash = {}; let chatVer = 0;
async function chatCheck(force){ if(APP !== 'z9119' || !C.ready) return 0;
  const keys = Object.values(CHAT_KEYS);
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', CHAT_APP).in('key', keys); if(error) throw error;
  const fresh = (data || []).filter(r => r.hash && (force || r.hash !== chatHash[r.key])); if(!fresh.length) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', CHAT_APP).in('key', fresh.map(r => r.key)); if(e2) throw e2;
  let n = 0;
  (rows || []).forEach(r => { const src = Object.keys(CHAT_KEYS).find(s => CHAT_KEYS[s] === r.key); if(!src) return; let B; try { B = JSON.parse(r.body); } catch(e){ return; }
    chatMem[src] = { rooms: B.rooms || {}, msgs: B.msgs || {}, at: B.at || '', err: B.err || '', ts: B.ts || 0, v: ++chatVer }; chatHash[r.key] = r.hash; n++; });
  if(n){ try { if(typeof z9ApplyChat === 'function') z9ApplyChat(); } catch(e){ console.warn('chat', e); } }
  return n; }
async function chatPullUntil(src, tries, ms){ let p = {}; for(let i = 0; i < tries; i++){ await sleep(ms); p = await npRpc('zv_chat_pull', { p_owner: own, p_src: src }); if(!p.pending) break; } return p; }
C.chat = {
  srcs: () => Object.keys(CHAT_KEYS),
  data: src => chatMem[src] || null,
  check: chatCheck,
  state: async src => npRpc('zv_chat_state', { p_owner: own, p_src: src }),
  copySql: () => copySqlFile('tools/supabase-chat.sql', /zv_chat_tick/),
  refresh: async src => { const r = await npRpc('zv_chat_refresh', { p_owner: own, p_src: src }); if(r.nosql || !r.key) return r;
    if(r.sent){ await sleep(3000); const p = await chatPullUntil(src, 3, 2000); r.err = p.err || ''; }
    r.got = await chatCheck(); return r; },
  reply: async (src, room, body) => { const r = await npRpc('zv_chat_reply', { p_owner: own, p_src: src, p_room: room, p_body: body });
    if(r.nosql) throw new Error('чати ще не підключено (SQL у Supabase)');
    await chatPullUntil(src, 8, 1500);
    const st = await npRpc('zv_chat_state', { p_owner: own, p_src: src }); const q = (st.out || []).find(x => Number(x.id) === Number(r.id)) || {};
    if(q.st === 'ok'){ try { await C.chat.refresh(src); } catch(e){ console.warn('chat', e); } }
    return { st: q.st || 'sent', err: q.err || '', mid: q.mid || '' }; },
  read: async (src, room) => { const r = await npRpc('zv_chat_read', { p_owner: own, p_src: src, p_room: room }); await chatCheck(); return r; },
};

/* ---------- Checkbox (9119): фіскальні чеки ----------
   Сервер (tools/supabase-checkbox.sql): черга zv_cb_job, кожен виклик zv_cb_step робить один запит до api.checkbox.ua через pg_net;
   pg_cron кожні 20 с доводить чергу до кінця без програми і ввечері закриває зміну. Ключ каси й дані касира в браузер не потрапляють.
   Тут: поставити чек у чергу, «підганяти» його кожні 1,5 с і віддати результат програмі z9ApplyCb(); стан (без секретів) — у meta.cb. */
const cbFinal = j => j && (j.st === 'done' || j.st === 'error');
function cbKeep(r){ if(!r || r.nosql) return; meta.cb = { cfg: r.cfg || null, shift: r.shift || {}, err: r.err || '', err_at: r.err_at || null, cron: !!r.cron, at: Date.now() }; saveMeta(); }
function cbApply(r, ids){ let n = 0; try { n = r && typeof z9ApplyCb === 'function' ? z9ApplyCb(r.jobs || [], ids || []) : 0; } catch(e){ console.warn('cb', e); } if(n) schedulePush(300); return n; }
async function cbCheck(){ if(APP !== 'z9119' || !C.ready) return 0;
  const ids = typeof z9CbPending === 'function' ? z9CbPending() : [];
  if(!ids.length && meta.cb && meta.cb.at && Date.now() - meta.cb.at < (meta.cb.nosql ? 3600e3 : 300e3)) return 0;
  const r = ids.length ? await npRpc('zv_cb_step', { p_owner: own, p_ids: ids }) : await npRpc('zv_cb_state', { p_owner: own });
  if(r.nosql){ meta.cb = { nosql: true, at: Date.now() }; saveMeta(); return 0; }
  cbKeep(r); return cbApply(r, ids); }
/* build 51: чеки каси з Checkbox, і створені не з програми (сервер раз на 10 хв: рядок z9119-cb 'Checkbox/чеки'); тримаємо в пам’яті, програма прив’язує їх до замовлень */
const CB_APP = 'z9119-cb', CB_KEY = 'Checkbox/чеки'; let cbrMem = null, cbrHash = '';
async function cbrCheck(){ if(APP !== 'z9119' || !C.ready) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', CB_APP).in('key', [CB_KEY]); if(error) throw error;
  const h = ((data || [])[0] || {}).hash;
  if(h && h !== cbrHash){ const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', CB_APP).in('key', [CB_KEY]); if(e2) throw e2;
    const r = (rows || [])[0]; if(r){ try { const B = JSON.parse(r.body); cbrMem = B.items || {}; cbrHash = r.hash; } catch(e){} } }
  let n = 0; try { n = cbrMem && typeof z9ApplyCbExt === 'function' ? z9ApplyCbExt(cbrMem) : 0; } catch(e){ console.warn('cb ext', e); }
  if(n) schedulePush(300); return n; }
/* «Звітність» build 247: ті самі чеки каси Checkbox → «Журнал продаж» (колонки каси 9119: готівка, б/г, повернення по днях).
   Рядок читає лише власник, коли змінився hash; підсумок по днях і запис у дані робить програма (prroApiApply). */
let prroHash = '';
async function prroCheck(force){ if(APP !== 'zv' || !C.ready || !isOwner()) return 0;
  const { data, error } = await sb.from(TABLE).select('key,hash').eq('owner', own).eq('app', CB_APP).in('key', [CB_KEY]); if(error) throw error;
  const h = ((data || [])[0] || {}).hash; if(!h || (h === prroHash && !force)) return 0;
  const { data: rows, error: e2 } = await sb.from(TABLE).select('key,body,hash').eq('owner', own).eq('app', CB_APP).in('key', [CB_KEY]); if(e2) throw e2;
  const r = (rows || [])[0]; if(!r) return 0; let B; try { B = JSON.parse(r.body); } catch(e){ return 0; }
  prroHash = r.hash; meta.prro = { at: B.at || '', n: Object.keys(B.items || {}).length }; saveMeta();
  let n = 0; try { n = typeof prroApiApply === 'function' ? prroApiApply(B.items || {}) : 0; } catch(e){ console.warn('prro', e); }
  if(n) schedulePush(300); safeRender(); return n; }
C.prro = { data: () => meta.prro || null, check: f => prroCheck(f) };
/* build 297: запити до Poster через сервер (tools/supabase-poster.sql: zv_po_ask → pg_net, відповідь zv_po_res) —
   браузер не пускає сторінку напряму до joinposter.com (CORS). Токен з вікна програми передається серверу (запам’ятовує лише для власника). */
async function poCall(method, params, token, acc, wait){ const prm = {}; Object.entries(params || {}).forEach(([k, v]) => { if(v != null) prm[k] = String(v); });
  const r = await npRpc('zv_po_ask', { p_owner: own, p_method: method, p_params: prm, p_token: token || null, p_acc: acc || '' });
  return poWait(r, wait); }
async function poWait(r, wait){
  if(r.nosql){ const e = new Error('Запити до Poster у веб-версії йдуть через сервер, а його ще не налаштовано: власник має один раз запустити SQL Poster (кнопка «Скопіювати SQL Poster» → Supabase → SQL Editor → Run).'); e.sql = true; throw e; }
  if(r.nokey) throw new Error(isOwner() ? 'Сервер ще не має токена Poster: вставте токен у поле «Токен Poster» і повторіть.' : 'Сервер ще не має токена Poster: його має один раз вставити власник даних.');
  if(r.err) throw new Error(r.err);
  const t0 = Date.now(), lim = wait || 90000; let w = 500;
  while(Date.now() - t0 < lim){ await sleep(w); w = Math.min(2000, w + 250);
    const a = await npRpc('zv_po_res', { p_owner: own, p_ids: [r.id] }); const x = (Array.isArray(a) ? a : [])[0];
    if(x && x.st !== 'sent'){ if(x.st === 'error') throw new Error('Poster: ' + (x.err || 'помилка')); try { return JSON.parse(x.res); } catch(e){ throw new Error('Poster повернув не JSON.'); } } }
  throw new Error('Poster не відповів за ' + Math.round(lim / 1000) + ' секунд. Спробуйте ще раз за хвилину.'); }
C.poster = {
  get: (method, params, token, acc) => poCall(method, params, token, acc),
  /* build 447: змінити ціни модифікаторів техкарти (тіло запиту menu.updateProductPrice) — лише власник (zv_po_price), викликається тільки після підтвердження у вікні */
  price: async (acc, body, params, token) => { const r = await npRpc('zv_po_price', { p_acc: acc || '', p_body: body || {}, p_params: params || {}, p_token: token || null });
    if(r.nosql){ const e = new Error('Для зміни цін потрібен новіший SQL Poster, у касі нічого не змінено. Запустіть його ще раз: кнопка «Скопіювати SQL Poster» → Supabase → SQL Editor → New query → вставити → Run.'); e.sql = true; throw e; }
    return poWait(r); },
  /* build 304: готова відповідь розкладу сервера (zv_po_cache) для такого самого запиту; null — немає або SQL ще старий */
  cached: async (method, params, acc) => { const prm = {}; Object.entries(params || {}).forEach(([k, v]) => { if(v != null) prm[k] = String(v); });
    try { const r = await npRpc('zv_po_cached', { p_owner: own, p_acc: acc || '', p_method: method, p_params: prm }); return r && r.res ? r : null; } catch(e){ return null; } },
  state: async () => npRpc('zv_po_state', { p_owner: own }),
  saveKey: async k => { if(!isOwner()) throw new Error('Токен може змінити лише власник даних'); const r = await npRpc('zv_po_key', { p_token: k }); if(r.nosql) throw new Error('спочатку виконайте SQL Poster у Supabase'); return r; },
  copySql: () => copySqlFile('tools/supabase-poster.sql', /zv_po_ask/)
};
/* build 452: «Термін КЕГ» — знижка від продавця (tools/supabase-keg.sql). Продавець передає лише номер напою й підтвердження, ціни рахує сервер */
const kegWho = () => ({ p_token: tokMode() ? panTok : null, p_owner: tokMode() ? null : own });
async function kegWait(j){ if(j.nosql) throw new Error('Знижку для продавців ще не ввімкнено.'); if(!j.id) return j; const t0 = Date.now(); let w = 700;
  while(['read', 'sent', 'check'].includes(j.st)){ if(Date.now() - t0 > 150000) throw new Error('Poster не відповів вчасно.'); await sleep(w); w = Math.min(2000, w + 250);
    try { const r = await npRpc('zv_keg_step', { ...kegWho(), p_id: j.id, p_go: false }); if(r.st) j = r; } catch(e){ if(!isNet(e)) throw e; } } return j; }
C.keg = {
  list: async () => { const r = await npRpc('zv_keg_list', kegWho()); return Array.isArray(r) ? r : []; },
  start: async i => kegWait(await npRpc('zv_keg_start', { ...kegWho(), p_item: i })),
  go: async id => kegWait(await npRpc('zv_keg_step', { ...kegWho(), p_id: id, p_go: true })),
  sync: (items, form) => npRpc('zv_keg_sync', { p_items: items, p_form: form }),
  /* build 457: обидві кнопки «Терміну КЕГ» копіюють знижки й щогодинне оновлення разом, щоб запускати один раз */
  copySql: () => copySqlFile(PAN_SQLS, /zv_mk_item_/),
  /* build 455: знімок даних Poster, який сервер збирає щогодини (tools/supabase-kegfeed.sql) */
  feed: since => npRpc('zv_kf_get', { ...kegWho(), p_since: since || {} }),
  copyFeedSql: () => copySqlFile(PAN_SQLS, /zv_mk_item_/)
};
/* build 454: «Націнка» за товаром Poster (tools/supabase-markup.sql): перелік товарів, поточна ціна, зміна на вищу ціну. Роздрібну ціну рахує сервер */
async function markWait(j){ if(j.nosql) throw new Error('SQL націнки ще не запущено.'); if(!j.id) return j; const t0 = Date.now(); let w = 700;
  while(['read', 'reread', 'sent', 'check'].includes(j.st)){ if(Date.now() - t0 > 150000) throw new Error('Poster не відповів вчасно.'); await sleep(w); w = Math.min(2000, w + 250);
    try { const r = await npRpc('zv_mk_step', { ...kegWho(), p_id: j.id }); if(r.st) j = r; } catch(e){ if(!isNet(e)) throw e; } } return j; }
C.mk = {
  list: () => npRpc('zv_mk_list', kegWho()),
  start: async i => markWait(await npRpc('zv_mk_start', { ...kegWho(), p_item: i })),
  go: async (id, o) => markWait(await npRpc('zv_mk_go', { ...kegWho(), p_id: id, p_def: o.def, p_price: o.p, p_weight: o.w, p_seen: o.seen, p_big: !!o.big })),
  refresh: ask => npRpc('zv_mk_refresh', { ...kegWho(), p_ask: !!ask }),
  sync: rules => npRpc('zv_mk_sync', { p_rules: rules || null }),
  copySql: () => copySqlFile(PAN_SQLS, /zv_mk_item_/)
};
/* build 51: стан і ТТН з програми в маркетплейси (програма сама вирішує, що передати) */
async function mkCheck(){ if(APP !== 'z9119' || !C.ready || typeof z9MkSync !== 'function') return 0; const n = await z9MkSync(); if(n) schedulePush(300); return n || 0; }
C.cb = {
  data: () => (meta.cb && !meta.cb.nosql ? meta.cb : null),
  ext: () => cbrMem || {},
  state: async () => { const r = await npRpc('zv_cb_state', { p_owner: own }); if(r.nosql){ meta.cb = { nosql: true, at: Date.now() }; saveMeta(); return r; } cbKeep(r); cbApply(r); return r; },
  saveCfg: async p => { if(!isOwner()) throw new Error('Налаштування Checkbox змінює лише власник даних'); const r = await npRpc('zv_cb_cfg', { p_cfg: p }); if(r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); cbKeep(r); return r; },
  copySql: () => copySqlFile('tools/supabase-checkbox.sql', /zv_cb_tick/),
  send: async (id, kind, ref, payload) => { const r = await npRpc('zv_cb_queue', { p_owner: own, p_id: id, p_kind: kind, p_ref: ref, p_payload: payload });
    if(r.nosql) throw new Error('nocfg'); if(r.nocfg) return r; cbKeep(r); cbApply(r); return r; },
  /* підганяти чергу, доки вказані чеки не завершаться (не довше ms) */
  run: async (ids, ms) => { const end = Date.now() + (ms || 75000); let r = null;
    while(Date.now() < end){ await sleep(1500); try { r = await npRpc('zv_cb_step', { p_owner: own, p_ids: ids }); } catch(e){ if(isNet(e)) continue; throw e; }
      if(r.nosql) return r; cbKeep(r); cbApply(r, ids); if(ids.every(id => cbFinal((r.jobs || []).find(j => j.id === id)))) break; }
    return r; },
  close: async () => { let r = await npRpc('zv_cb_close', { p_owner: own }); if(r.nosql) throw new Error('nocfg'); cbKeep(r);
    const id = ((r.jobs || [])[0] || {}).id; if(!id) return r; if(!cbFinal(r.jobs[0])) r = await C.cb.run([id], 45000) || r;
    const j = (r.jobs || []).find(x => x.id === id) || {}; return Object.assign({}, r, { closed: j.st === 'done', err: j.st === 'error' ? j.err : '' }); },
};
/* 9119: звіт для «Звітності» оновлюється сам після кожного збереження (усі місяці з оплаченими замовленнями) */
async function autoReport(){
  if(APP === 'z9119' && C.ready && typeof resultsFile === 'function') autoResults().catch(e => console.warn('results', e));
  if(APP === 'z9119' && C.ready && typeof act9Out === 'function') autoAct().catch(e => console.warn('act', e));
  if(APP !== 'z9119' || !C.ready || typeof reportFile !== 'function' || typeof mKey !== 'function') return;
  const paid = (S.data.orders || []).filter(o => !o.cancel && o.payDate).map(o => mKey(o.payDate)).sort(); if(!paid.length) return;
  const now = mKey(new Date().toISOString().slice(0, 10)); const to = paid[paid.length - 1] > now ? paid[paid.length - 1] : now;
  const R = reportFile(paid[0], to); const sig = hash(JSON.stringify(Object.assign({}, R, { createdAt: '' })));
  if(meta.repSig === sig) return;
  const body = JSON.stringify(R);
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: 'Звіт/усі', body, hash: hash(body), ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; meta.repSig = sig; saveMeta(); }
/* 9119: продажі й валовий прибуток за місяцями для «Звітності» (сторінки «Результати ПДВ» і «Результати онлайн») */
async function autoResults(){ const R = resultsFile(); const sig = hash(JSON.stringify(Object.assign({}, R, { createdAt: '' })));
  if(meta.resSig === sig) return;
  const body = JSON.stringify(R);
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: 'Результати/усі', body, hash: hash(body), ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; meta.resSig = sig; saveMeta(); }
/* 9119: активність користувачів за днями (з «Журналу змін») для «Звітності» → «Мотиваційна зарплата» (дні й години онлайн-працівника).
   Окремий маленький рядок, щоб не перезаписувати великі «Результати» після кожної дії. */
async function autoAct(){ const R = act9Out(); if(!R) return; const sig = hash(JSON.stringify(R.act));
  if(meta.actSig === sig) return;
  const body = JSON.stringify(R);
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: 'Активність/усі', body, hash: hash(body), ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; meta.actSig = sig; saveMeta(); }
/* build 430 / 9119 build 120: справи 9119 для помічника «Звітності» (todo9Out — лише кількості). Окремий рядок z9119-out 'Справи/9119';
   надсилається після повної перевірки в poll() (чати й чеки каси вже завантажені), коли змінився. Читає checkInbox(), тримає в meta.todo9. */
async function autoTodo(){ if(APP !== 'z9119' || !C.ready || typeof todo9Out !== 'function') return; const body = JSON.stringify(todo9Out()), h = hash(body); if(meta.todoSig === h) return;
  const { error } = await sb.from(TABLE).upsert([{ owner: own, app: OUT_APP, key: 'Справи/9119', body, hash: h, ts: Date.now(), dev: email }], { onConflict: 'owner,app,key' });
  if(error) throw error; meta.todoSig = h; saveMeta(); }
C.todo9 = () => meta.todo9 || null;
/* build 435: ранковий підсумок помічника в Telegram (tools/supabase-telegram.sql). «Звітність» власника віддає серверу tdDigest() — назви й дати справ і суми «Гроші» за ФОП;
   надсилає повідомлення сервер за розкладом. build 492 (SQL версії 3): натиснуті в Telegram кнопки забирає tgTake() і записує в дані tgApply() (68-todo.js). Токен бота в браузер не повертається. Список передається, коли змінився, і щогодини, щоб у повідомленні стояв свіжий час даних. */
const tg = { st: null, sig: '', at: 0, busy: false, tk: 0 };
const tgErr = r => { if(r && r.nosql) throw new Error('спочатку виконайте SQL у Supabase'); return r; };
async function tgSync(force){ if(APP !== 'zv' || !C.ready || !isOwner() || panOnly || tokMode() || typeof tdDigest !== 'function' || tg.busy) return false;
  tg.busy = true; try {
    if(!tg.st || force) tg.st = await npRpc('zv_tg_state'); if(!tg.st.key) return false;
    let L = tdDigest(); if(!L) return false; if(!(tg.st.v >= 3)) L = L.filter(x => !x.k || (x.k === 'm' && tg.st.v >= 2)).map(x => { if(!x.j) return x; const y = Object.assign({}, x); delete y.j; return y; }); /* SQL версії 1 показав би рядки «Гроші» як справи, версії 2 — рядки з кнопками; назв отримувачів старому SQL не даємо */ const sig = hash(JSON.stringify(L)); if(!force && sig === tg.sig && Date.now() - tg.at < 3600e3) return false;
    await npRpc('zv_tg_put', { p_items: L }); tg.sig = sig; tg.at = Date.now(); return true; } finally { tg.busy = false; } }
/* натиснуті кнопки: раз на хвилину, лише власник; поки відкрите вікно редагування — чекаємо. Підтвердження — після save(); не дійшло — сервер видасть рядки ще раз, повторно вони нічого не змінять */
async function tgTake(){ if(APP !== 'zv' || !C.ready || !isOwner() || panOnly || tokMode() || typeof tgApply !== 'function' || !tg.st || !tg.st.key || !(tg.st.v >= 3) || dialogOpen() || Date.now() - tg.tk < 55e3) return 0;
  tg.tk = Date.now(); const r = await npRpc('zv_tg_take'), L = Array.isArray(r.rows) ? r.rows : []; if(!L.length) return 0;
  const msg = tgApply(L); save(); schedulePush(300); safeRender(); if(msg && typeof tdAddHint === 'function') try { tdAddHint(); } catch(e){}
  await npRpc('zv_tg_ok', { p_ids: L.map(x => x.id) }); tg.sig = ''; return L.length; }
C.tg = {
  state: async () => (tg.st = await npRpc('zv_tg_state')),
  key: async k => { const r = tgErr(await npRpc('zv_tg_key', { p_token: k || '' })); tg.st = null; tg.sig = ''; return r; },
  link: async () => { await tgSync(true); return tgErr(await npRpc('zv_tg_link')); },
  set: async (at, wd, on, eve, eon) => tgErr(await npRpc('zv_tg_set', Object.assign({ p_at: at, p_wd: !!wd, p_on: !!on }, eve ? { p_eve: eve, p_eon: !!eon } : null))),
  resync: () => tgSync(true),
  take: () => { tg.tk = 0; return tgTake(); },
  eve: async () => { await tgSync(true); return tgErr(await npRpc('zv_tg_eve_test')); },
  test: async () => { await tgSync(true); return tgErr(await npRpc('zv_tg_test')); },
  copySql: () => copySqlFile('tools/supabase-telegram.sql', /zv_tg_tick/),
  old: () => !!(tg.st && tg.st.key && tg.st.chat && !(tg.st.v >= 3)), /* бота підключено, але SQL ще без кнопок і вечірнього звіту */
  sqlUrl: () => { const ref = (String(CONF.url || '').match(/^https:\/\/([a-z0-9]+)\.supabase\.co/) || [])[1]; return 'https://supabase.com/dashboard' + (ref ? `/project/${ref}/sql/new` : ''); },
};
/* build 338: «Звітність» → «Журнал змін» показує і журнал програми 9119 (зміни працівника інтернет-магазину тощо).
   Лише читання рядка 9119 «Журнал змін/журнал-змін.json»; у дані «Звітності» не копіюється. Тіло тягнеться, лише коли змінився hash. */
const Z9LOG_KEY = 'Журнал змін/журнал-змін.json'; let z9logC = null;
C.z9Log = async () => { if(APP !== 'zv' || !C.ready || !sb || panOnly || tokMode()) return null;
  const { data, error } = await sb.from(TABLE).select('hash').eq('owner', own).eq('app', 'z9119').eq('key', Z9LOG_KEY); if(error) throw error;
  const r = (data || [])[0]; if(!r) return []; if(z9logC && z9logC.hash === r.hash) return z9logC.list;
  const { data: d2, error: e2 } = await sb.from(TABLE).select('body,hash').eq('owner', own).eq('app', 'z9119').eq('key', Z9LOG_KEY); if(e2) throw e2;
  const b = (d2 || [])[0]; let list = []; try { const o = JSON.parse(b && b.body || '{}'); list = Array.isArray(o.chLog) ? o.chLog : []; } catch(e){ console.warn('z9log', e); }
  z9logC = { hash: b ? b.hash : r.hash, list }; return list; };
/* «Звітність» → Доходи КВВ → Онлайн-замовлення 9119: кнопка замість завантаження файлу */
function kvvOnlineButton(){ const inp = $('konFile'); if(!inp || $('zcKonPull') || !C.ready) return; const lab = inp.closest('label'); if(!lab) return;
  const b = document.createElement('button'); b.className = 'btn primary'; b.id = 'zcKonPull'; b.type = 'button'; b.textContent = 'Отримати з 9119';
  lab.replaceWith(b);
  const info = document.createElement('div'); info.className = 'hint'; info.id = 'zcKonInfo'; info.style.marginTop = '6px';
  info.textContent = meta.inboxAt ? 'Останнє оновлення з 9119: ' + dS(meta.inboxAt) + '.' : ''; const p = b.closest('.panel'); if(p) p.appendChild(info);
  b.onclick = async () => { b.disabled = true; const t = b.textContent; b.textContent = 'Отримую…';
    try { const n = await checkInbox(); b.textContent = t; b.disabled = false;
      if(!n){ const i = $('zcKonInfo'); if(i) i.textContent = 'Нових даних з 9119 немає: тут уже найсвіжіший звіт' + (meta.inboxAt ? ' (оновлено в 9119 ' + dS(meta.inboxAt) + ')' : '') + '. Звіт оновлюється сам щоразу, коли в 9119 змінюються замовлення.'; } }
    catch(e){ alert('Не вдалося отримати дані з 9119: ' + (isNet(e) ? 'немає інтернету' : (e.message || e))); b.textContent = t; b.disabled = false; } }; }

/* ---------- доступ для інших користувачів (лише власник «Звітності») ---------- */
async function accessPanel(view){
  if(APP !== 'zv' || own !== uid) return;
  const box = document.createElement('div');
  box.innerHTML = `<div class="panel zc-cloud"><h2>Доступ для інших користувачів</h2>
    <p class="hint">Тут можна дати іншій людині доступ лише до «Постачання та замовлення» (9119) або лише до сторінки «Pan BEERhoff» (працівник входить за посиланням «Звітності» і бачить тільки цю сторінку). До решти «Звітності» вона не матиме доступу. Спершу створіть цій людині логін у Supabase (Authentication → Users → Add user), потім впишіть її пошту нижче.</p>
    <div id="zcAcc" class="hint">Завантаження…</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px"><input type="email" id="zcAccEmail" placeholder="пошта користувача" style="min-width:240px;font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:10px">
    <button class="btn primary" id="zcAccAdd">Дати доступ до 9119</button><button class="btn primary" id="zcAccPan" title="Працівник бачитиме лише сторінку «Pan BEERhoff»: описи переглядає, націнку, снеки, архів замовлень і касу змінює">Дати доступ до Pan BEERhoff</button></div><p class="hint" id="zcAccRes"></p>
    <details class="hint" style="margin-top:6px"><summary style="cursor:pointer">Оновлення бази для доступу до «Pan BEERhoff» (один раз)</summary>Перед першою видачею доступу до «Pan BEERhoff» натисніть «Скопіювати SQL», відкрийте Supabase → SQL Editor → New query, вставте текст і натисніть Run. Він дозволяє давати доступ до цієї сторінки (за поштою або за секретним посиланням без пароля) і забороняє працівникам змінювати описи напоїв і чаю (їх змінює лише власник). Повторний запуск безпечний.<div class="row" style="margin-top:6px"><button class="btn" id="zcPanSql">Скопіювати SQL</button></div></details></div>`;
  const first = view.querySelectorAll('.zc-cloud')[1]; (first && first.nextSibling ? view.insertBefore(box.firstElementChild, first.nextSibling) : view.appendChild(box.firstElementChild));
  const fill = async () => { const el = $('zcAcc'); if(!el) return;
    const { data, error } = await sb.rpc('zv_members');
    if(error){ el.textContent = /zv_members|does not exist|schema cache/i.test(error.message || '') ? 'Щоб користуватися доступами, виконайте в Supabase оновлення бази (файл supabase-access.sql).' : 'Не вдалося отримати перелік: ' + error.message; return; }
    el.innerHTML = (data || []).length ? `<table class="list"><tbody>${data.map((r, i) => `<tr><td>${H(r.email)}</td><td>«${H(r.app === PAN_APP ? 'Pan BEERhoff' : (APP_NAMES[r.app] || r.app))}»</td><td><button class="btn" data-zrv="${i}">Забрати доступ</button></td></tr>`).join('')}</tbody></table>` : 'Доступ ще нікому не надано.';
    el.querySelectorAll('[data-zrv]').forEach(b => b.onclick = async () => { if(!b.dataset.armed){ b.dataset.armed = 1; b.textContent = 'Забрати? Ще раз'; return; }
      const r = data[+b.dataset.zrv]; const { error } = await sb.rpc('zv_revoke', { p_member: r.member, p_app: r.app }); if(error) alert(error.message); fill(); }); };
  $('zcAccAdd').onclick = async () => { const em = $('zcAccEmail').value.trim(); if(!em) return; const res = $('zcAccRes');
    const { error } = await sb.rpc('zv_grant', { p_email: em, p_app: 'z9119' });
    if(error){ res.textContent = /not found|не знайдено/i.test(error.message) ? 'Користувача з такою поштою немає. Спершу створіть його в Supabase: Authentication → Users → Add user.' : error.message; return; }
    res.textContent = 'Готово: ' + em + ' тепер може входити в «Постачання та замовлення» за посиланням ' + location.origin + location.pathname.replace(/[^/]*$/, '') + '9119.html'; $('zcAccEmail').value = ''; fill(); };
  $('zcAccPan').onclick = async () => { const em = $('zcAccEmail').value.trim(); if(!em) return; const res = $('zcAccRes');
    const { error } = await sb.rpc('zv_grant', { p_email: em, p_app: PAN_APP });
    if(error){ res.textContent = /unknown app/i.test(error.message) ? 'Спершу виконайте в Supabase оновлення бази: розгорніть «Оновлення бази для доступу до «Pan BEERhoff»» нижче й натисніть «Скопіювати SQL».' : /not found|не знайдено/i.test(error.message) ? 'Користувача з такою поштою немає. Спершу створіть його в Supabase: Authentication → Users → Add user.' : error.message; return; }
    res.textContent = 'Готово: ' + em + ' тепер може входити за посиланням ' + location.origin + location.pathname + ' і бачитиме лише сторінку «Pan BEERhoff».'; $('zcAccEmail').value = ''; fill(); };
  $('zcPanSql').onclick = ev => { const b = ev.currentTarget; const ok = () => { b.textContent = 'Скопійовано ✓'; setTimeout(() => { b.textContent = 'Скопіювати SQL'; }, 1500); };
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(PAN_SQL).then(ok, () => prompt('Скопіюйте SQL:', PAN_SQL)); else prompt('Скопіюйте SQL:', PAN_SQL); };
  fill();
}
const PAN_SQL = "-- Оновлення бази для сторінки «Pan BEERhoff» у «Звітності» (build 241).\n-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.\n-- 1) Доступ можна давати й до 'pan' (лише сторінка «Pan BEERhoff»): zv_can уже пускає учасника до рядків app 'pan', якщо є такий запис у zv_access.\n-- 2) Описи напоїв і чаю ('Pan BEERhoff/описи.json') змінює лише власник даних; решту рядків — як раніше (свої дані або за наданим доступом).\n\ncreate or replace function public.zv_grant(p_email text, p_app text) returns void\nlanguage plpgsql security definer set search_path = '' as $$\ndeclare m uuid;\nbegin\n  if auth.uid() is null then raise exception 'not authenticated'; end if;\n  if p_app not in ('z9119', 'zv', 'pan') then raise exception 'unknown app'; end if;\n  select id into m from auth.users where lower(email) = lower(trim(p_email));\n  if m is null then raise exception 'user not found'; end if;\n  if m = auth.uid() then raise exception 'це ваш власний акаунт'; end if;\n  insert into public.zv_access(owner, member, app) values (auth.uid(), m, p_app) on conflict do nothing;\nend $$;\nrevoke all on function public.zv_grant(text, text) from public, anon;\ngrant execute on function public.zv_grant(text, text) to authenticated;\n\n-- чи можна цьому користувачу записувати рядок: описи «Pan BEERhoff» — лише власник\ncreate or replace function public.zv_can_write(p_owner text, p_app text, p_key text) returns boolean\nlanguage sql stable security definer set search_path = '' as $$\n  select public.zv_can(p_owner, p_app) and not (p_app = 'pan' and p_key like 'Pan BEERhoff/опис%' and p_owner <> auth.uid()::text)\n$$;\nrevoke all on function public.zv_can_write(text, text, text) from public, anon;\ngrant execute on function public.zv_can_write(text, text, text) to authenticated;\n\ndrop policy if exists \"zv_data access\" on public.zv_data;\ndrop policy if exists \"zv_data read\" on public.zv_data;\ndrop policy if exists \"zv_data insert\" on public.zv_data;\ndrop policy if exists \"zv_data update\" on public.zv_data;\ndrop policy if exists \"zv_data delete\" on public.zv_data;\ncreate policy \"zv_data read\" on public.zv_data for select to authenticated\n  using (public.zv_can(owner::text, app));\ncreate policy \"zv_data insert\" on public.zv_data for insert to authenticated\n  with check (public.zv_can_write(owner::text, app, key));\ncreate policy \"zv_data update\" on public.zv_data for update to authenticated\n  using (public.zv_can_write(owner::text, app, key)) with check (public.zv_can_write(owner::text, app, key));\ncreate policy \"zv_data delete\" on public.zv_data for delete to authenticated\n  using (public.zv_can_write(owner::text, app, key));\n\n-- 3) Посилання для працівників без пошти й пароля (build 243). Власник створює секретне посилання; той, хто його має,\n--    бачить лише рядки «Pan BEERhoff» цього власника і може змінювати лише робочі дані (націнка, снеки, архів замовлень, каса).\n--    Нове посилання замінює старе (старе перестає працювати), «Вимкнути» видаляє його.\ncreate table if not exists public.zv_pan_link (\n  owner uuid primary key references auth.users(id) on delete cascade,\n  token text not null unique,\n  created_at timestamptz not null default now()\n);\nalter table public.zv_pan_link enable row level security;\nrevoke all on public.zv_pan_link from anon;\ngrant select on public.zv_pan_link to authenticated;\ndrop policy if exists \"zv_pan_link own\" on public.zv_pan_link;\ncreate policy \"zv_pan_link own\" on public.zv_pan_link for select to authenticated using (owner = (select auth.uid()));\n\ncreate or replace function public.zv_pan_make() returns text\nlanguage plpgsql security definer set search_path = '' as $$\ndeclare t text;\nbegin\n  if auth.uid() is null then raise exception 'not authenticated'; end if;\n  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');\n  insert into public.zv_pan_link(owner, token) values (auth.uid(), t)\n    on conflict (owner) do update set token = excluded.token, created_at = now();\n  return t;\nend $$;\ncreate or replace function public.zv_pan_off() returns void\nlanguage sql security definer set search_path = '' as $$ delete from public.zv_pan_link where owner = auth.uid() $$;\n\n-- читання за посиланням: лише рядки app 'pan' власника посилання\ncreate or replace function public.zv_pan_rows(p_token text, p_keys text[] default null, p_body boolean default false)\nreturns table(key text, body text, hash text, ts bigint)\nlanguage plpgsql stable security definer set search_path = '' as $$\ndeclare o uuid;\nbegin\n  select l.owner into o from public.zv_pan_link l where length(coalesce(p_token, '')) >= 40 and l.token = p_token;\n  if o is null then raise exception 'bad link'; end if;\n  return query select d.key, case when p_body then d.body end, d.hash, d.ts\n    from public.zv_data d where d.owner = o and d.app = 'pan' and (p_keys is null or d.key = any(p_keys));\nend $$;\n-- запис за посиланням: лише робочі дані сторінки\ncreate or replace function public.zv_pan_put(p_token text, p_key text, p_body text, p_hash text, p_ts bigint, p_dev text) returns void\nlanguage plpgsql security definer set search_path = '' as $$\ndeclare o uuid;\nbegin\n  select l.owner into o from public.zv_pan_link l where length(coalesce(p_token, '')) >= 40 and l.token = p_token;\n  if o is null then raise exception 'bad link'; end if;\n  if p_key <> 'Pan BEERhoff/робоче.json' then raise exception 'read only'; end if;\n  if length(p_body) > 2000000 then raise exception 'too big'; end if;\n  insert into public.zv_data(owner, app, key, body, hash, ts, dev) values (o, 'pan', p_key, p_body, p_hash, coalesce(p_ts, 0), left(coalesce(p_dev, ''), 60))\n    on conflict (owner, app, key) do update set body = excluded.body, hash = excluded.hash, ts = excluded.ts, dev = excluded.dev;\nend $$;\nrevoke all on function public.zv_pan_make() from public, anon;\nrevoke all on function public.zv_pan_off() from public, anon;\nrevoke all on function public.zv_pan_rows(text, text[], boolean) from public;\nrevoke all on function public.zv_pan_put(text, text, text, text, bigint, text) from public;\ngrant execute on function public.zv_pan_make() to authenticated;\ngrant execute on function public.zv_pan_off() to authenticated;\ngrant execute on function public.zv_pan_rows(text, text[], boolean) to anon, authenticated;\ngrant execute on function public.zv_pan_put(text, text, text, text, bigint, text) to anon, authenticated;\n";

/* ---------- підключення до програми ---------- */
C.start = async function(){
  loadMeta(); injectCss();
  if(!window.supabase || !CONF.url || !CONF.key){ overlay(`<h2>Хмару не налаштовано</h2><p>Немає адреси бази даних або ключа (файл config.js).</p>`); return; }
  // замінюємо збереження в папку на хмару
  const W = window, origSave = W.save, origRenderData = W.renderData;
  W.save = function(){ origSave.apply(this, arguments); if(C.ready && !S.paused) schedulePush(); mark(); };
  if(tokMode() && typeof W.lsSave === 'function') W.lsSave = function(){}; // за посиланням нічого не пишемо в кеш браузера: на пристрої може бути кеш власника
  else { W.lsWrite = lsWrite; if(typeof W.lsSave === 'function'){ const origLs = W.lsSave; W.lsSave = function(){ if(st.clearing) return true; return origLs.apply(this, arguments); }; } }
  W.saveData = async function(){ if(C.ready) await push(); };
  W.connectDir = async function(){}; W.initStore = async function(){};
  if(typeof W.markBundle === 'function') W.markBundle = mark;
  if(typeof W.markSave === 'function') W.markSave = mark;
  if(typeof W.renderStatus === 'function') W.renderStatus = mark;
  W.renderBanner = renderBannerC;
  if(typeof origRenderData === 'function') W.renderData = async function(){ if(C.ready && uid && own && own !== uid){ S.tab = FIRST_TAB(); return safeRender(); } await origRenderData.apply(this, arguments); await cloudPanel(); const v = $('view'); if(v && S.tab === 'data') accessPanel(v).catch(e => console.warn(e)); };
  if(typeof W.renderKvvOnline === 'function'){ const oK = W.renderKvvOnline; W.renderKvvOnline = function(){ const r = oK.apply(this, arguments); kvvOnlineButton(); return r; }; }
  if(typeof W.renderReport === 'function' && typeof W.reportFile === 'function'){ const oR = W.renderReport; W.renderReport = function(){ const r = oR.apply(this, arguments); reportButton(); return r; }; }
  if(typeof W.downloadZip === 'function') W.downloadZip = downloadZipAll;
  if(typeof W.restoreZip === 'function') W.restoreZip = buf => importZip(buf, true);
  mobileMenu(); mobileFit(); C.patched = true; S.dirNote = null; S.embNote = null; patchHelp();
  window.addEventListener('beforeunload', ev => { if(C.ready && !S.paused && ((Number(S.data._ts) || 0) > (Number(S.data._savedTs) || 0))){ push(); ev.preventDefault(); ev.returnValue = ''; } });
  window.addEventListener('online', () => { st.offline = false; schedulePush(300); setTimeout(poll, 1500); });
  window.addEventListener('offline', () => { st.offline = true; mark(); });
  try { if(/[?&]v=/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash); } catch(e){}
  setTimeout(() => verCheck(true), 5000); setInterval(() => { if(document.visibilityState === 'visible') verCheck(true); }, 120000);
  document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible'){ poll(); verCheck(); } else if((Number(S.data._ts)||0) > (Number(S.data._savedTs)||0)) push(); });
  setInterval(poll, 20000); setInterval(() => { if(C.ready) storeCheck(); }, 300000);
  mark(); renderBannerC(); try { render(); } catch(e){}
  sb = window.supabase.createClient(CONF.url, CONF.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'zvcloud-auth' } });
  C.sb = sb;
  sb.auth.onAuthStateChange((ev, session) => { if(ev === 'PASSWORD_RECOVERY'){ let n = 0; const t = setInterval(() => { if(C.ready || ++n > 40){ clearInterval(t); showNewPassword(); } }, 250); } if(ev === 'SIGNED_OUT' && C.ready){ C.ready = false; uid = null; showLogin(); } });
  if(tokMode()){ await bootPan(); return; }
  const isRecovery = /type=recovery/.test(location.hash);
  let session = null; try { ({ data: { session } } = await sb.auth.getSession()); } catch(e){}
  if(isRecovery){ if(session) await boot(session); showNewPassword(); return; }
  if(session) await boot(session); else showLogin();
};
C.push = push; C.pull = pull; C.diff = () => { const s = snapshot(); return [...Object.entries(s.secs).filter(([k, v]) => hash(v) !== meta.h[k]).map(x => x[0]), ...Object.keys(s.scans).filter(n => !meta.scans[n])]; }; C.state = st; C.meta = () => meta; C.backup = dailyBackup;
})();
