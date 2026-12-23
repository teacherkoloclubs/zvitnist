// Справжній PostgreSQL з SQL-файлами програми та імітацією Poster — для перевірки серверних функцій «Націнки» (t-markup-sql.js, t-markup.js).
// PGT="-h /tmp/pg -p 5544 -U postgres" — параметри psql локальної тестової бази (не Supabase). setup() створює базу zvtest заново.
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path');
const ARG = (process.env.PGT || '-h /tmp/pg -p 5544 -U postgres').split(' '), DB = process.env.PGDB || 'zvtest';
const psql = (sql, db) => execFileSync('psql', [...ARG, '-d', db || DB, '-v', 'ON_ERROR_STOP=1', '-qAtX', '-f', '-'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1e9 });
const lit = v => v == null ? 'null' : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb` : typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v);
const BASE = `do $$ begin create role anon; exception when others then null; end $$; do $$ begin create role authenticated; exception when others then null; end $$;
create schema auth; create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$; grant usage on schema auth to anon, authenticated;
create schema net; create schema cron; create function cron.schedule(a text, b text, c text) returns bigint language sql as 'select 1::bigint';
create table net._http_response(id bigint primary key, status_code int, content text, timed_out bool, error_msg text); create table net.q(id bigserial primary key, m text, url text, params jsonb, body jsonb, done bool default false);
create function net.http_get(url text, params jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.q(m, url, params) values('get', url, params) returning id $$;
create function net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.q(m, url, params, body) values('post', url, params, body) returning id $$;
create table public.zv_data(owner uuid, app text, key text, body text, hash text default '', ts bigint default 0, dev text, updated_at timestamptz default now(), primary key(owner, app, key));
create table public.zv_access(owner uuid, member uuid, app text, primary key(owner, member, app));
create function public.zv_can(p_owner text, p_app text) returns boolean language sql stable security definer as $$ select auth.uid() is not null and (p_owner = auth.uid()::text or exists(select 1 from public.zv_access a where a.owner::text = p_owner and a.member = auth.uid() and a.app = split_part(p_app, '-', 1))) $$;`;
const file = f => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/^create extension.*$/mg, '');
// Poster: P.goods — товари menu.getProducts; P.unit — у чому приймає звичайну ціну (1 грн, 100 коп.); P.skip — «успішно», але не змінює; P.err — код помилки;
// P.mform — який вигляд запиту приймає для варіантів (a, b, c), решта: код 32 або, з P.mquiet, «успішно» без зміни; P.munit — гривні чи копійки; P.spill — змінює всі варіанти товару
const P = { goods: [], unit: 1, skip: false, err: 0, log: [], mform: 'a', munit: 1, mquiet: false, spill: false };
const vform = b => b.modifications ? (b.product_id ? 'c' : 'b') : 'a', isVar = b => b.modificator_id > 0 || (b.modifications || []).some(m => P.goods.some(p => (p.modifications || []).some(x => +x.modificator_id === +m.id)));
function priceVar(b){ const m = b.modifications ? b.modifications[0] : { id: b.modificator_id, spot_id: b.spot_id, price: b.price }; P.goods.forEach(p => { const L = p.modifications || []; if(L.some(x => +x.modificator_id === +m.id)) L.forEach(x => { if(P.spill || +x.modificator_id === +m.id) x.spots.forEach(s => { if(+s.spot_id === +m.spot_id) s.price = String(Math.round(m.price * 100 / P.munit)); }); }); }); }
function price(b){ const cp = (p, x) => (p.spots || []).forEach(s => { if(!b.spot_id || +s.spot_id === +b.spot_id) s.price = String(Math.round(x * 100 / P.unit * 100) / 100); });
  if(b.modifications){ b.modifications.forEach(m => P.goods.forEach(p => (p.group_modifications || []).forEach(g => g.modifications.forEach(x => { if(+x.dish_modification_id === +m.id) x.price = +m.price; })))); return; }
  const p = P.goods.find(x => +x.product_id === +b.product_id); if(p) cp(p, +b.price); }
function pump(){ const L = JSON.parse(psql(`select coalesce(json_agg(q order by id), '[]') from net.q q where not done`)); if(!L.length) return 0; let s = '';
  L.forEach(q => { let r; if(q.m === 'get') r = /getProducts/.test(q.url) ? { response: P.goods } : { response: [] }; else { P.log.push(q.body); if(P.err || (isVar(q.body) && vform(q.body) !== P.mform && !P.mquiet)) r = { error: P.err || 32, message: 'x' }; else if(isVar(q.body)){ if(!P.skip && vform(q.body) === P.mform) priceVar(q.body); r = { success: 1 }; } else { if(!P.skip) price(q.body); r = { success: 1 }; } }
    s += `insert into net._http_response values(${q.id}, 200, ${lit(JSON.stringify(r))}, false, null); update net.q set done = true where id = ${q.id};\n`; }); psql(s); return L.length; }
function rpc(fn, args, uid){ const a = Object.entries(args || {}).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
  try { return JSON.parse(psql(`select set_config('t.uid', '${uid || ''}', false) \\g /dev/null\nset role ${uid ? 'authenticated' : 'anon'};\nselect to_json(public.${fn}(${a}));`) || 'null'); }
  catch(e){ const er = new Error(String(e.stderr || e).replace(/^psql:<stdin>:\d+: ERROR:\s*/, '').split('\n')[0]); er.pg = true; throw er; } }
function setup(o){ psql(`drop database if exists ${DB} with (force)`, 'postgres'); psql(`create database ${DB}`, 'postgres'); psql(BASE);
  ['supabase-pan.sql', 'supabase-poster.sql', 'supabase-keg.sql'].concat(o && o.noMk ? [] : ['supabase-markup.sql']).forEach(f => psql(file(f))); }
const mkSql = () => psql(file('supabase-markup.sql'));
/* приклад меню Pan BEERhoff: назви категорій справжні, ціни вигадані */
const one = (id, n, c, pr, o) => Object.assign({ product_id: String(id), product_name: n, category_name: c, menu_category_id: '1', type: '3', weight_flag: '0', barcode: '', cost: '777', spots: [{ spot_id: '1', price: String(pr * 100), visible: '1' }] }, o || {});
const vol = (id, n, c, p1, base) => Object.assign(one(id, n, c, 0), { type: '2', spots: [{ spot_id: '1', price: '0' }], group_modifications: [{ name: 'Об’єм напою', is_deleted: 0, modifications: [0.5, 1, 1.5, 2].map((v, i) => ({ dish_modification_id: id * 10 + i, name: v.toFixed(1) + 'л', type: 10, ingredient_id: base || 21, brutto: v * 1000, price: p1 * v })) }] });
const KEG = 'Панська книга пінних традицій';
const menu = () => [vol(494, 'Пиво "Діжка Бурмистра" (Полтава Діжка розливного)', KEG, 82, 21), vol(495, 'Пиво "Золоті Жнива" (Бердичів Пшеничне)', KEG, 96, 22), vol(496, 'Вино "ШАРДОНЕ" біл.сух.', 'Панська книга винних традицій', 120, 23),
  one(10, 'Сигарети Winston Legend Blue (1550)', 'Сигарети', 170, { barcode: '4820000001550' }), one(11, 'Горілка "Хлібний Дар" 40% 0.1л Класична (6777)', 'Горілка', 38, { barcode: '4820000006777' }), one(12, 'Вода питна "Dorna" 0.5л', 'Безалкогольні напої', 27, { barcode: '5940000000121' }),
  one(13, 'Батончик "VALE" 35г', 'Солодощі', 20, { barcode: '4820000000135' }), one(14, 'Хамон зі свинини', 'Панські смаколики', 1240, { weight_flag: '1' }), one(15, 'Грінки "Хвилясті" З сиром', 'Панські смаколики', 60, { weight_flag: '1' }),
  one(16, 'Американо', 'Кава', 30, { type: '2' }), one(17, 'Чай з варіантами', 'Чаювання у маєтку', 0, { spots: undefined, modifications: [{ modificator_id: '5', modificator_name: 'пачка', modificator_barcode: '4820000000999', spots: [{ spot_id: '1', price: '9000' }] }] }), one(18, 'Прихований товар', 'Сигарети', 99, { hidden: '1' }),
  one(19, 'Горілка "Хлібний Дар" 40%', 'Горілка', 0, { spots: undefined, modifications: [[191, '0,5 л', 150, '4820080720577'], [192, '0,25 л', 80, '4820080720584'], [193, '1 л', 290, '4820080722045'], [194, '0,7 л', 0, '4820080722298']].map(([i, n, x, b]) => ({ modificator_id: String(i), modificator_name: n, modificator_barcode: b, modificator_selfprice: '777', spots: [{ spot_id: '1', price: String(x * 100), visible: '1' }] })) })];
module.exports = { psql, lit, P, pump, rpc, setup, mkSql, menu, one, vol, KEG };
