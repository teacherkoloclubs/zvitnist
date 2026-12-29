// build 491: підсумок у Telegram з розділом «Гроші» на справжньому PostgreSQL (PGT="-h /tmp/pg -p 5544 -U postgres" node tools/t-tgmoney-sql.js; база zvtgtest створюється заново; суми вигадані)
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'); const ARG = (process.env.PGT || '-h /tmp/pg -p 5544 -U postgres').split(' ');
const psql = (sql, db = 'zvtgtest') => execFileSync('psql', [...ARG, '-d', db, '-v', 'ON_ERROR_STOP=1', '-qAtX', '-f', '-'], { input: sql, encoding: 'utf8' }).trim();
let bad = 0; const ok = (n, v, x) => { if(!v) bad++; console.log(v ? 'ok  ' : 'FAIL', n, v ? '' : x); }; const U = '11111111-1111-1111-1111-111111111111', me = `select set_config('t.uid', '${U}', false);`;
psql('drop database if exists zvtgtest', 'postgres'); psql('create database zvtgtest', 'postgres');
psql(`do $$ begin create role anon; exception when others then null; end $$; do $$ begin create role authenticated; exception when others then null; end $$;
create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$; grant usage on schema auth to authenticated;
create schema net; create table net._http_response(id bigint, status_code int, content text, timed_out bool, error_msg text); create table net.q(id bigserial, url text, body jsonb);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.q(url, body) values (url, body) returning id $$;
create schema extensions; create type extensions.http_header as (field varchar, value varchar); create type extensions.http_request as (method text, uri varchar, headers extensions.http_header[], content_type varchar, content varchar); create type extensions.http_response as (status int, content_type varchar, headers extensions.http_header[], content varchar);
create schema cron; create table cron.job(jobname text); create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ delete from cron.job where jobname = a; insert into cron.job values (a); select 1::bigint $$;
create table public.zv_data(owner uuid, app text, key text, body text); insert into auth.users values ('${U}'); insert into public.zv_data values ('${U}', 'zv', 'x', '{}');`);
const SQL = fs.readFileSync(path.join(__dirname, 'supabase-telegram.sql'), 'utf8').replace(/^create extension.*$/mg, ''); psql(SQL); psql(SQL); // повторний запуск безпечний
psql(`insert into public.zv_tg(owner, token, chat, send_at) values ('${U}', '12345:x', 7, '00:00');`);
const day = n => psql(`select ((now() at time zone 'Europe/Kyiv')::date + ${n})::text`), D = [-1, 0, 1, 2].map(day), M = d => `ФА: доступно 100,00 грн (${d})\n– до оплати сьогодні 150,00 грн, не вистачає 50,00 грн`;
const put = L => psql(`${me} set role authenticated; select public.zv_tg_put('${JSON.stringify(L).replace(/'/g, "''")}'::jsonb);`), text = n => psql(`select public.zv_tg_text_('${U}', '${D[n + 1]}')`);
put([...D.map(d => ({ t: M(d), d, k: 'm' })), { t: 'Оплати за планом: 1 на 5,00 грн', d: D[0] }, { t: 'Звіт', d: D[2] }]);
let s = text(0); console.log(s + '\n'); ok('гроші лише на цей ранок, один раз', s.split('Гроші:').length === 2 && s.includes(M(D[1])) && !s.includes(`(${D[0]})`) && !s.includes(`(${D[2]})`), s);
ok('справи на місці: прострочене й завтра', /Прострочено:\n• Оплати за планом: 1 на 5,00 грн \(до /.test(s) && /Завтра:\n• Звіт/.test(s) && s.indexOf('Гроші:') < s.indexOf('Прострочено:'), s); ok('наступного ранку — текст наступного дня', text(1).includes(M(D[2])), text(1));
put([{ t: 'x'.repeat(1400), d: D[1], k: 'm' }]); s = text(0); ok('довгий текст грошей не обрізано до 200', s.includes('x'.repeat(1400)), s.length); ok('без справ — «Термінових справ немає»', s.includes('Термінових справ немає.'), s);
put([{ t: 'Звіт', d: D[1] }]); s = text(0); ok('без грошей — як раніше', !s.includes('Гроші') && /Сьогодні:\n• Звіт/.test(s), s);
ok('стан: версія 3', JSON.parse(psql(`${me} set role authenticated; select public.zv_tg_state();`).split('\n').pop()).v === 3);
put([{ t: M(D[1]), d: D[1], k: 'm' }]); psql(`update public.zv_tg set send_at = ((now() at time zone 'Europe/Kyiv')::time - interval '1 minute')::time; select public.zv_tg_tick();`);
ok('розклад надіслав повідомлення з грошима', psql(`select body ->> 'text' from net.q order by id desc limit 1`).includes('не вистачає 50,00 грн'));
console.log(bad ? 'ПОМИЛОК: ' + bad : 'УСЕ ДОБРЕ'); process.exit(bad ? 1 : 0);
