// Brain: tools/supabase-brain.sql на справжньому PostgreSQL з імітацією API Brain (розширення http підмінено). PGT="-h … -p … -U postgres" node tools/t-brain-sql.js
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), assert = require('assert');
const ARG = (process.env.PGT || '-h /tmp/pg -p 5544 -U postgres').split(' '), run = (s, db) => execFileSync('psql', [...ARG, '-d', db || 'zvbrain', '-v', 'ON_ERROR_STOP=1', '-qAtX', '-f', '-'], { input: s, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const U = '11111111-1111-1111-1111-111111111111', V = '22222222-2222-2222-2222-222222222222', as = (u, q) => JSON.parse(run(`select set_config('t.uid', '${u}', false) \\g /dev/null\nset role authenticated;\nselect to_json(${q});`));
run('drop database if exists zvbrain', 'postgres'); run('create database zvbrain', 'postgres');
run(`do $$ begin create role anon; exception when others then null; end $$; do $$ begin create role authenticated; exception when others then null; end $$;
create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$; grant usage on schema auth to authenticated;
create schema cron; create function cron.schedule(a text, b text, c text) returns bigint language sql as 'select 1::bigint';
create table public.zv_data(owner uuid, app text, key text, body text, hash text, ts bigint, dev text, primary key(owner, app, key));
create function public.zv_can(p text, a text) returns boolean language sql stable security definer as $$ select p = auth.uid()::text $$;
create schema extensions; create type extensions.http_header as (field varchar, value varchar); create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar);
create type extensions.http_response as (status int, content_type varchar, headers extensions.http_header[], content varchar);
create function extensions.http_set_curlopt(a varchar, b varchar) returns boolean language sql as 'select true'; create function extensions.urlencode(s varchar) returns text language sql as $$ select replace(replace(s, '&', '%26'), '@', '%40') $$;
create table fake(pat text, status int, body text); create table hits(id serial, m text, u text, c text);
create function extensions.http(r extensions.http_request) returns extensions.http_response language plpgsql as $$ declare f public.fake; begin insert into public.hits(m, u, c) values(r.method, r.uri, r.content);
  select * into f from public.fake where r.uri ~ pat limit 1; return row(coalesce(f.status, 404), '', null, f.body)::extensions.http_response; end $$;
insert into auth.users values('${U}'), ('${V}'); insert into zv_data values('${U}', 'z9119', 'Товари/товари.json', '{}', 'h', 1, 'x');`);
const sqlText = fs.readFileSync(path.join(__dirname, 'supabase-brain.sql'), 'utf8').replace(/^create extension.*$/mg, ''); run(sqlText); run(sqlText); // повторний запуск безпечний
const hits = () => run('select case when is_called then last_value else 0 end from hits_id_seq'); // лічильник не відкочується разом із помилкою
const fake = (p, b, s) => run(`delete from fake where pat = '${p}'; insert into fake values('${p}', ${s || 200}, $q$${typeof b === 'string' ? b : JSON.stringify(b)}$q$)`), st = () => as(U, `public.zv_br_state('${U}')`), tick = () => run('select zv_br_tick()'), row = k => JSON.parse(run(`select body from zv_data where app = 'z9119-brain' and key = 'Brain/${k}'`) || 'null');
assert.throws(() => as(V, `public.zv_br_key('x','y',null)`), /лише власник/); assert.throws(() => as(V, `public.zv_br_state('${U}')`), /no access/); assert.throws(() => run('set role authenticated; select * from zv_brain'), /permission denied/); assert.throws(() => run('set role authenticated; select zv_br_tick()'), /permission denied/);
// відмова у вході зупиняє спроби
fake('/auth', { status: 0, error_code: 1, error_message: 'Login or password is wrong' }); as(U, `public.zv_br_key('a&b@test.ua','secret',null)`); tick(); tick(); assert.equal(st().bad, true); assert.match(st().err, /wrong/); assert.equal(hits(), '1');
// збій зв’язку — не відмова
fake('/auth', 'x', 502); as(U, `public.zv_br_key('a','b',null)`); tick(); assert.equal(st().bad, false); assert.match(st().err, /502/);
// вхід, перелік пунктів, прайс об’єктом {id:{…}}
fake('/auth', { status: 1, result: 'SID1' }); as(U, `public.zv_br_key('a&b@test.ua','secret',null)`); fake('/targets/SID1', { status: 1, result: [] }); tick(); assert.equal(run("select c from hits where u like '%/auth' limit 1"), 'login=a%26b%40test.ua&password=' + require('crypto').createHash('md5').update('secret').digest('hex'));
 fake('/targets/SID1', { status: 1, result: [{ targetID: 7, name: 'Склад', region: 'Місто' }] }); as(U, `public.zv_br_key('a','b',null)`); tick(); assert.deepEqual(st().targets, [{ id: '7', name: 'Склад', region: 'Місто' }]); assert.equal(row('прайс'), null);
fake('/pricelists/7/json/SID1', { status: 1, url: 'http://files.test/dl?x=1' }); const g = (c, n, id) => ({ Code: c, Name: n, PriceUSD: 1, PriceUAH: 45.5, RetailPrice: 90, Available: 2, CategoryName: 'Кабелі', Vendor: 'V', ProductID: id });
fake('files.test', { 11: g('U1', 'Кабель\t 1 м', 11), 12: g('U2', 'Кабель 2 м', 12) }); as(U, `public.zv_br_key(null,null,7)`); tick(); assert.equal(st().err, null); assert.equal(row('прайс').rows, 'U1\tКабель 1 м\t45.5\t90\t2\tКабелі\tV\t11\nU2\tКабель 2 м\t45.5\t90\t2\tКабелі\tV\t12'); assert.equal(st().ok_n, 2);
assert.equal(as(U, `public.zv_br_ask('${U}')`).fresh, true); const n0 = hits(); tick(); assert.equal(hits(), n0); // роботи немає — запитів немає
// справжній вигляд JSON (25.12.2026): без PriceUAH, CategoryName і RetailPrice; товар із нульовим залишком відкидається
run(`update zv_brain set ok_at = now() - interval '1 day'`); as(U, `public.zv_br_ask('${U}')`); const w = (id, c, usd, rr, stk) => ({ ProductID: id, Code: c, Stock: stk, DayDelivery: 0, Bonus: 0.0, PriceUSD: usd, RecommendedPrice: rr, CategoryID: 1269, Article: 'A' + id, Vendor: 'V', Name: 'Товар ' + id });
fake('files.test', { 158: w(158, 'B1', 10.05, 559.0, 1), 159: w(159, 'B2', 20, 0.0, 1), 160: w(160, 'B3', 5, 300, 0) }); tick(); assert.match(st().err, /Поля прайсу: .*priceusd/);
run('update zv_brain set err = null'); fake('/product/159/SID1', { status: 1, result: { price: '20.00', price_uah: '900.00' } }); fake('/product/158/SID1', { status: 1, result: { price_uah: '452.25' } }); fake('/categories/SID1', { status: 1, result: [{ categoryID: 1269, parentID: 1, name: 'Клавіатури' }] });
tick(); assert.equal(st().err, null); assert.equal(row('прайс').rows, 'B1\tТовар 158\t452.25\t559\t1\tКлавіатури\tV\t158\nB2\tТовар 159\t900.00\t\t1\tКлавіатури\tV\t159');
// повний прайс: окремий крок, лише товари інших складів, що проходять відбір або вже є на Prom
const full = () => run('select zv_br_full()'); run(`delete from fake where pat = '/pricelists/7/json/SID1'`); fake('/pricelists/7/json/SID1.*full=0', { status: 1, url: 'http://files.test/loc' }); fake('/pricelists/7/json/SID1.*full=1', { status: 1, url: 'http://all.test/x' });
run(`insert into zv_data values('${U}', 'z9119', 'Прайси/прайси.json', $q$${JSON.stringify({ prSup: [{ id: 'a' }, { api: 'brain', sel: { m: 10, g: 50, skip: 'антивірус, ПЗ ' } }] })}$q$, 'h', 1, 'x'), ('${U}', 'z9119', 'Прайси/платформи.json', $q$${JSON.stringify({ prPl: { prom: { rows: 'x9\tНа Prom\nZ\tЩось' } } })}$q$, 'h', 1, 'x')`);
const f = (c, usd, rr, stk, dd, cat) => ({ ProductID: 159, Code: c, Stock: stk, DayDelivery: dd, PriceUSD: usd, RecommendedPrice: rr, CategoryID: cat || 1269, Vendor: 'V', Name: 'Товар ' + c }); fake('/categories/SID1', { status: 1, result: [{ categoryID: 1269, name: 'Клавіатури' }, { categoryID: 5, name: 'Антивіруси' }] });
fake('all.test', { a: f('B1', 20, 5000, 1, 0), b: f('C1', 20, 1500, 0, 2), c: f('C2', 20, 950, 0, 2), d: f('C3', 20, 1500, 0, 0), e: f('X9', 20, 910, 0, 4), g: f('C4', 20, 1500, 0, 1, 5), h: f('C5', 0.1, 50, 0, 1) });
assert.equal(st().full_go, true); full(); assert.equal(st().full_err, null); assert.equal(row('повний').rows, 'C1\tТовар C1\t900.00\t1500\t1\tКлавіатури\tV\t159\t2\nX9\tТовар X9\t900.00\t910\t1\tКлавіатури\tV\t159\t4'); assert.deepEqual([st().full_n, st().full_go, row('повний').tot], [2, false, 7]);
const n2 = hits(); full(); assert.equal(hits(), n2); // без позначки не працює
run(`update zv_brain set full_go = true, full_at = now() - interval '5 minutes'`); full(); assert.equal(hits(), n2); run(`update zv_brain set full_at = now() - interval '20 minutes'`); tick(); assert.match(st().full_err, /за відведений час/); assert.equal(st().full_go, false); // після збою сервера спроба не повторюється по колу
run(`update zv_brain set full_go = true, full_at = now()`); fake('all.test', 'x', 500); full(); assert.match(st().full_err, /500/); assert.equal(row('повний').n, 2); assert.throws(() => run('set role authenticated; select zv_br_full()'), /permission denied/);
// масив усередині result; зламаний формат не псує попередній прайс
run(`update zv_brain set ok_at = now() - interval '1 day'`); as(U, `public.zv_br_ask('${U}')`); fake('files.test', { status: 1, result: [g('U3', 'Х', 13)] }); tick(); assert.equal(row('прайс').n, 1);
run(`update zv_brain set ok_at = now() - interval '1 day'`); as(U, `public.zv_br_ask('${U}')`); fake('files.test', '<html>'); tick(); assert.match(st().err, /не у форматі JSON/); assert.equal(row('прайс').n, 1); const n1 = hits(); tick(); assert.equal(hits(), n1);
// фото й описи: по 40 товарів за раз, порядок фото за priority
fake('/products/content/SID1', { status: 1, result: { list: [{ product_code: 'U1', description: '<p>Опис</p>', country: 'Китай', options: [{ FilterName: 'Ф', OptionName: 'Довжина', ValueName: '1 м' }, { OptionName: 'Порожнє', ValueName: '' }], images: [{ priority: 2, full_image: 'https://i/2.jpg' }, { priority: '1', full_image: '', large_image: 'https://i/1.jpg' }] }] } });
run(`update zv_brain set want = false, ok_at = now()`); as(U, `public.zv_br_ask('${U}', array(select generate_series(1, 50)))`); tick(); assert.equal(st().ids, 10); tick(); assert.equal(st().ids, 0); assert.equal(st().err, null);
const c = row('картки').items.U1; assert.deepEqual([c.p, c.d, c.a, c.c], [['https://i/1.jpg', 'https://i/2.jpg'], '<p>Опис</p>', [['Довжина', '', '1 м']], 'Китай']);
as(U, `public.zv_br_key('',null,null)`); assert.equal(st().key, false); console.log('t-brain-sql: усе гаразд');
