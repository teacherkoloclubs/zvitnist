// Комісії: tools/supabase-tariffs.sql на справжньому PostgreSQL з імітацією Google-таблиці та API Rozetka (розширення http підмінено). PGT="-h … -p … -U postgres" node tools/t-tariffs-sql.js
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), assert = require('assert');
const ARG = (process.env.PGT || '-h /tmp/pg -p 5544 -U postgres').split(' '), run = (s, db) => execFileSync('psql', [...ARG, '-d', db || 'zvtariff', '-v', 'ON_ERROR_STOP=1', '-qAtX', '-f', '-'], { input: s, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1e8 }).trim();
const U = '11111111-1111-1111-1111-111111111111', V = '22222222-2222-2222-2222-222222222222', as = (u, q) => JSON.parse(run(`select set_config('t.uid', '${u}', false) \\g /dev/null\nset role authenticated;\nselect to_json(${q});`));
run('drop database if exists zvtariff', 'postgres'); run('create database zvtariff', 'postgres');
run(`do $$ begin create role anon; exception when others then null; end $$; do $$ begin create role authenticated; exception when others then null; end $$;
create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$; grant usage on schema auth to authenticated;
create schema cron; create function cron.schedule(a text, b text, c text) returns bigint language sql as 'select 1::bigint';
create table public.zv_data(owner uuid, app text, key text, body text, hash text, ts bigint, dev text, primary key(owner, app, key));
create function public.zv_can(p text, a text) returns boolean language sql stable security definer as $$ select p = auth.uid()::text $$;
create schema extensions; create type extensions.http_header as (field varchar, value varchar); create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar);
create type extensions.http_response as (status int, content_type varchar, headers extensions.http_header[], content varchar); create function extensions.http_set_curlopt(a varchar, b varchar) returns boolean language sql as 'select true';
create table fake(pat text, status int, body text); create sequence hits;
create function extensions.http(r extensions.http_request) returns extensions.http_response language plpgsql as $$ declare f public.fake; begin perform nextval('public.hits');
  if r.uri like '%rozetka%' and (r.headers[1]).value is distinct from 'Bearer TOK' then return row(401, '', null, '')::extensions.http_response; end if;
  select * into f from public.fake where r.uri like '%' || pat || '%' limit 1; return row(coalesce(f.status, 404), '', null, f.body)::extensions.http_response; end $$;
insert into auth.users values('${U}'), ('${V}'); insert into zv_data values('${U}', 'z9119', 'Товари/товари.json', '{}', 'h', 1, 'x');`);
const sql = fs.readFileSync(path.join(__dirname, 'supabase-tariffs.sql'), 'utf8').replace(/^create extension.*$/mg, ''); run(sql); run(sql); // повторний запуск безпечний
const fake = (p, b, s) => run(`delete from fake where pat = '${p}'; insert into fake values('${p}', ${s || 200}, $q$${typeof b === 'string' ? b : JSON.stringify(b)}$q$)`), st = () => as(U, `public.zv_tr_state('${U}')`), tick = () => run('select zv_tr_tick()'), row = k => { const t = run(`select body from zv_data where app = 'z9119-tariff' and key = 'Комісії/${k}'`); return t ? JSON.parse(t) : null; }, hits = () => run('select last_value from hits'), ts = () => run(`select ts from zv_data where key = 'Комісії/prom'`), old = () => run(`update zv_tariff set want = true`);
assert.throws(() => as(V, `public.zv_tr_state('${U}')`), /no access/); assert.throws(() => as(V, `public.zv_tr_ask('${U}')`), /no access/); assert.throws(() => run('set role authenticated; select * from zv_tariff'), /permission denied/); assert.throws(() => run('set role authenticated; select zv_tr_tick()'), /permission denied/);
const many = Array.from({ length: 1200 }, (_, i) => `"${900000 + i}","категорія ${i}","5.00%","10.00%","12.50%","15.00%"`).join('\n'), csv = '"довга шапка ID категорії","Категорія","Економ","Єдина комісія","Більше продажів","Турбо"\n"70805","комп\'ютерні миші","6.94%","13.88%","17.35%","20.82%"\n"610","кулери для води, ""пурифаєри""","5.91%","11.81%","14.76%","17.72%"\n' + many;
// таблиця недоступна, а потім має інший вигляд
fake('docs.google.com', 'x', 503); tick(); assert.match(st().err, /503/); const h0 = hits(); tick(); assert.equal(hits(), h0); fake('docs.google.com', '"70805","миші","13.88%"'); old(); tick(); assert.match(st().err, /інший вигляд/); assert.equal(row('prom'), null);
fake('docs.google.com', csv); old(); tick(); assert.equal(st().err, null); assert.equal(st().ok_n, 1202); const L = row('prom').rows.split('\n'); assert(L.includes("70805\tкомп'ютерні миші\t6.94%\t13.88%\t17.35%\t20.82%")); assert(L.includes('610\tкулери для води, "пурифаєри"\t5.91%\t11.81%\t14.76%\t17.72%')); assert.equal(st().rz_err, null);
// ті самі ставки не переписують рядок; свіже не береться вдруге
const t0 = ts(); assert.equal(as(U, `public.zv_tr_ask('${U}')`).fresh, true); old(); tick(); assert.equal(ts(), t0);
// Rozetka: дві сторінки, відмова не чіпає ставки Prom
run(`create table zv_rozetka(owner uuid, token text, api text, bad boolean default false); insert into zv_rozetka values('${U}', 'TOK', null, false)`); const it = (a, c, k) => ({ article: a, price_offer_id: 'P' + a, commission_percent: c, rz_category: { id: k, title: 'К', title_ua: 'Миші' } });
fake('page=1', { success: true, content: { items: [it('A1', 15, 80), it('A2', null, 80)], _meta: { pageCount: 2 } } }); fake('page=2', { success: true, content: { items: [it('A3', 21, 81)] } }); old(); tick(); assert.equal(st().rz_err, null); assert.equal(row('rozetka').rows, 'A1\tPA1\t80\tМиші\t15\nA3\tPA3\t81\tМиші\t21'); assert.equal(st().rz_n, 2);
fake('page=1', { success: false, errors: { message: 'access denied' } }); old(); tick(); assert.match(st().rz_err, /access denied/); assert.equal(st().err, null); assert.equal(row('rozetka').rows.split('\n').length, 2);
console.log('t-tariffs-sql: усе гаразд');
