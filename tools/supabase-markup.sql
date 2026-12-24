-- «Націнка» (Pan BEERhoff): пошук товару Poster, роздрібна ціна за правилом націнки і зміна ціни в Poster (build 454, товари з варіантами — build 458).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
-- Спершу мають бути запущені SQL Poster, SQL «Pan BEERhoff» і SQL знижок («Термін КЕГ»).
--
-- Навіщо: продавець заходить за секретним посиланням без входу, тому сервер не приймає від нього роздрібних цін.
-- Від сторінки приходить лише: який товар, яке правило націнки, ціна закупівлі та (для вагових) вага упаковки. Решту робить сервер:
--   1) сам читає теперішню ціну з Poster, рахує нову за правилом; коефіцієнти правил зберігає лише власник (zv_mk_sync);
--   2) дозволяє зміну, лише якщо нова ціна ВИЩА за поточну; якщо на напій діє знижка «Терміну КЕГ», порівнює зі звичайною ціною;
--   3) перед зміною читає ціну ще раз, після зміни перевіряє, чи вона справді стала такою.
-- Зростання понад 20% треба підтвердити окремо; понад 2 рази — лише власник; понад 5 разів — ніхто (це помилка в цифрі).
-- Для продавців ці 20% і 2 рази рахуються від ціни на початок останніх 24 годин (build 464): кілька змін поспіль не обходять межу. Зміна, яку зробив власник, починає відлік заново.
-- Кожна зміна записується (zv_mk_sale); журнал бачить лише власник. Ключ Poster у браузер не потрапляє.

do $$ begin
  if to_regprocedure('public.zv_keg_post_(uuid,jsonb,jsonb,jsonb,jsonb,text[])') is null or to_regprocedure('public.zv_po_collect_(bigint)') is null then
    raise exception 'Спершу запустіть «SQL Poster» і «SQL знижок» («Термін КЕГ»), потім цей текст ще раз.'; end if;
end $$;

create table if not exists public.zv_mk_cfg (
  owner uuid primary key references auth.users(id) on delete cascade,
  rules jsonb,          -- {правило: {vat, mk, akc, n}}
  unit int,             -- у чому Poster приймає звичайну ціну: 1 — гривні, 100 — копійки; null — ще не перевірено
  asked_at timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.zv_mk_sale (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  item text not null, name text, who text, by_user uuid, own boolean not null default false,
  st text not null default 'read',     -- read → fresh → reread → sent → check → done | error
  def text, inp jsonb, data jsonb, call_id bigint, posts bigint[], u int,
  cur jsonb, was jsonb, reg jsonb, goal jsonb, chg text[], err text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists zv_mk_sale_owner on public.zv_mk_sale(owner, created_at);
alter table public.zv_mk_cfg add column if not exists vform jsonb;  -- як Poster приймає ціну варіанта товару: {f: вигляд запиту, u: 1 | 100}; null — ще не перевірено
alter table public.zv_mk_sale add column if not exists f text;
alter table public.zv_mk_cfg enable row level security;
alter table public.zv_mk_sale enable row level security;
revoke all on public.zv_mk_cfg from anon, authenticated;
revoke all on public.zv_mk_sale from anon, authenticated;
revoke all on sequence public.zv_mk_sale_id_seq from anon, authenticated;

create or replace function public.zv_mk_arr_(j jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select case jsonb_typeof(j) when 'array' then j when 'object' then (select coalesce(jsonb_agg(e.value), '[]'::jsonb) from jsonb_each(j) e) else '[]'::jsonb end $$;
create or replace function public.zv_mk_num_(t text) returns numeric language sql immutable set search_path = '' as $$
  select case when t ~ '^[0-9]{1,9}([.][0-9]{1,10})?$' then t::numeric else 0 end $$;

-- товар Poster → {i, n, c, b: [штрихкоди], k, cur, m, sp, base}. k: vol — ціни за об’ємом, one — одна ціна, kg — ваговий, mods — інші варіанти (ціну змінюють у Poster)
create or replace function public.zv_mk_prod_(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare vol jsonb := '{}'::jsonb; ids jsonb := '{}'::jsonb; cur jsonb := '{}'::jsonb; k text; g jsonb; m jsonb; nm text; nv numeric; x numeric; other boolean := false; sp jsonb; lo numeric; hi numeric; v text; pm jsonb := public.zv_mk_arr_(p -> 'modifications');
begin
  for g in select y from jsonb_array_elements(public.zv_mk_arr_(p -> 'group_modifications')) y where coalesce(y ->> 'is_deleted', '0') <> '1' loop
    for m in select y from jsonb_array_elements(public.zv_mk_arr_(g -> 'modifications')) y loop
      nm := replace(lower(coalesce(m ->> 'name', '')), ',', '.'); nv := substring(nm from '([0-9]+([.][0-9]+)?)\s*(мл|ml|л|l)')::numeric;
      if nm ~ '[0-9]\s*(мл|ml)' then nv := nv / 1000; end if;
      x := public.zv_mk_num_(m ->> 'price');
      if nv is null or nv <= 0 or nv > 10 or x <= 0 then other := true; continue; end if;
      if x / nv > 1000 then x := x / 100; end if;
      v := trim_scale(round(nv, 2))::text; if not vol ? v then vol := vol || jsonb_build_object(v, trim_scale(round(x, 2))); ids := ids || jsonb_build_object(v, m ->> 'dish_modification_id'); end if;
    end loop;
  end loop;
  select coalesce(jsonb_agg(q.s order by q.s), '[]'::jsonb), min(q.pr), max(q.pr) into sp, lo, hi from (
    select distinct on (s) substring(y ->> 'spot_id' from '[0-9]+$') s, public.zv_mk_num_(y ->> 'price') pr from jsonb_array_elements(public.zv_mk_arr_(p -> 'spots')) y
      where substring(y ->> 'spot_id' from '[0-9]+$') is not null order by 1) q;
  if vol <> '{}'::jsonb then k := 'vol'; cur := vol;
  elsif other or jsonb_array_length(pm) > 0 then k := 'mods'; cur := case when hi > 0 then jsonb_build_object('1', trim_scale(round(hi / 100, 2))) else '{}'::jsonb end;
  else k := case when p ->> 'weight_flag' = '1' then 'kg' else 'one' end; cur := case when hi > 0 then jsonb_build_object('1', trim_scale(round(hi / 100, 2))) else '{}'::jsonb end; end if;
  return jsonb_build_object('n', left(trim(coalesce(p ->> 'product_name', '')), 200), 'c', coalesce(p ->> 'category_name', ''), 'k', k, 'cur', cur, 'm', ids, 'sp', sp, 'base', coalesce(hi, 0) <> 0, 'diff', coalesce(lo <> hi, false),
    'b', (select coalesce(jsonb_agg(distinct z.b), '[]'::jsonb) from (select nullif(trim(p ->> 'barcode'), '') b union select nullif(trim(y ->> 'modificator_barcode'), '') from jsonb_array_elements(pm) y) z where z.b is not null));
end $$;

-- один варіант товару (модифікація, напр. «0,5 л») у вигляді звичайного товару з власною назвою, штрихкодом і ціною; null — такого варіанта немає
create or replace function public.zv_mk_var_(p jsonb, p_mid text) returns jsonb language sql immutable set search_path = '' as $$
  select (p - 'modifications' - 'group_modifications') || jsonb_build_object('product_name', concat(trim(p ->> 'product_name'), ', ', z.v), 'v', z.v, 'barcode', coalesce(y ->> 'modificator_barcode', ''), 'spots', coalesce(y -> 'spots', '[]'::jsonb))
    from jsonb_array_elements(public.zv_mk_arr_(p -> 'modifications')) y, lateral (select coalesce(nullif(trim(y ->> 'modificator_name'), ''), 'варіант ' || p_mid) v) z where y ->> 'modificator_id' = p_mid limit 1 $$;
-- товар за номером із переліку: «акаунт|товар» або «акаунт|товар|варіант». oth — ціни решти варіантів, щоб помітити, якщо Poster змінить і їх
create or replace function public.zv_mk_item_(p jsonb, p_mid text) returns jsonb language plpgsql immutable set search_path = '' as $$
declare x jsonb;
begin
  if coalesce(p_mid, '') = '' then return public.zv_mk_prod_(p); end if;
  x := public.zv_mk_var_(p, p_mid); if x is null then return null; end if;
  return public.zv_mk_prod_(x) || jsonb_build_object('v', x ->> 'v', 'oth', (select coalesce(jsonb_object_agg(y ->> 'modificator_id', jsonb_build_object('n', coalesce(y ->> 'modificator_name', ''), 'p',
      (select coalesce(jsonb_object_agg(z ->> 'spot_id', trim_scale(round(public.zv_mk_num_(z ->> 'price') / 100, 2))), '{}'::jsonb) from jsonb_array_elements(public.zv_mk_arr_(y -> 'spots')) z where z ->> 'spot_id' is not null))), '{}'::jsonb)
    from jsonb_array_elements(public.zv_mk_arr_(p -> 'modifications')) y where y ->> 'modificator_id' is not null and y ->> 'modificator_id' <> p_mid));
end $$;

-- акаунти Poster, де є категорія «Панська книга пінних традицій» (це Pan BEERhoff), з останнім переліком товарів
create or replace function public.zv_mk_accs_(p_owner uuid) returns table(acc text, prods jsonb, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record; j jsonb;
begin
  for c in select x.acc, x.res, x.at from public.zv_po_cache x where x.owner = p_owner and x.method = 'menu.getProducts' and x.prm = '{}'::jsonb and x.res is not null loop
    begin j := public.zv_mk_arr_(c.res::jsonb -> 'response'); exception when others then continue; end;
    if exists (select 1 from jsonb_array_elements(j) y where position('панська книга пінних традицій' in public.zv_keg_norm_(y ->> 'category_name')) > 0) then acc := c.acc; prods := j; at := c.at; return next; end if;
  end loop;
end $$;

-- нова ціна за правилом: {об’єм або '1': грн}; null — порахувати не можна. Округлення таке саме, як на сторінці
create or replace function public.zv_mk_calc_(p_def text, c jsonb, p numeric, w numeric, d jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare mk numeric := coalesce((c ->> 'mk')::numeric, 1); vat numeric := coalesce((c ->> 'vat')::numeric, 1); akc numeric := coalesce((c ->> 'akc')::numeric, 1); n numeric := coalesce((c ->> 'n')::numeric, 1); x numeric; k text := d ->> 'k';
begin
  if not (p > 0) then return null; end if;
  if k = 'vol' and p_def in ('keg30', 'keg50', 'wine10') then x := ceil(round(p * vat / n * mk * akc, 6) / 2) * 2;
    return (select jsonb_object_agg(v, trim_scale(round(x * v::numeric, 2))) from jsonb_object_keys(d -> 'cur') v); end if;
  if k = 'kg' and p_def = 'snack' and w > 0 then x := ceil(ceil(round(p / w / 10 * mk, 6)) / 2) * 2;
    -- у Poster ціна вагового товару може бути за 100 г або за 1 кг: понад 250 грн — за кілограм
    return jsonb_build_object('1', trim_scale(case when (d -> 'cur' ->> '1')::numeric > 250 then x * 10 else x end)); end if;
  if k = 'one' and p_def in ('alc', 'sweet', 'cig', 'w12', 'w6', 'w1') then x := round(p * vat / n * mk * akc, 6);
    return jsonb_build_object('1', case when p_def = 'cig' then round(x) else ceil(x) end); end if;
  return null;
end $$;

-- власник: зберегти коефіцієнти (null — не змінювати) і отримати журнал змін
create or replace function public.zv_mk_sync(p_rules jsonb default null) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); e record; f record;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'no access'; end if;
  if p_rules is not null then
    if jsonb_typeof(p_rules) <> 'object' or length(p_rules::text) > 5000 then raise exception 'bad rules'; end if;
    for e in select * from jsonb_each(p_rules) loop
      if e.key not in ('alc', 'sweet', 'cig', 'w12', 'w6', 'w1', 'keg30', 'keg50', 'wine10', 'snack') or jsonb_typeof(e.value) <> 'object' then raise exception 'bad rules'; end if;
      for f in select * from jsonb_each(e.value) loop
        if f.key not in ('vat', 'mk', 'akc', 'n') or jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}')::numeric <= 0 or (f.value #>> '{}')::numeric > 1000 then raise exception 'bad rules'; end if;
      end loop;
    end loop;
    insert into public.zv_mk_cfg(owner, rules, updated_at) values (me, p_rules, now()) on conflict (owner) do update set rules = excluded.rules, updated_at = now();
  end if;
  return json_build_object('ok', true, 'rules', (select c.rules from public.zv_mk_cfg c where c.owner = me),
    'log', (select coalesce(json_agg(json_build_object('i', s.item, 'n', s.name, 'who', s.who, 'at', s.updated_at, 'st', s.st, 'def', s.def, 'inp', s.inp, 'was', s.was, 'goal', s.goal, 'cur', s.cur, 'err', s.err) order by s.id desc), '[]'::json)
      from (select * from public.zv_mk_sale x where x.owner = me and x.posts is not null order by x.id desc limit 200) s));
end $$;

-- перелік товарів для пошуку (без собівартості), коефіцієнти і що вже можна змінювати
create or replace function public.zv_mk_list(p_token text, p_owner uuid default null) returns json
language plpgsql stable security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); c public.zv_mk_cfg; r json;
begin
  select * into c from public.zv_mk_cfg x where x.owner = o;
  select json_build_object('at', min(a.at), 'items', coalesce(json_agg(q.x) filter (where q.x is not null), '[]'::json)) into r from public.zv_mk_accs_(o) a
    left join lateral (select jsonb_build_object('i', concat_ws('|', a.acc, y ->> 'product_id', w.mid)) || (public.zv_mk_item_(y, w.mid) - 'm' - 'sp' - 'base' - 'diff' - 'oth') x
      from jsonb_array_elements(a.prods) y left join lateral (select distinct q.m ->> 'modificator_id' mid from jsonb_array_elements(public.zv_mk_arr_(y -> 'modifications')) q(m) where q.m ->> 'modificator_id' ~ '^[0-9]{1,12}$') w on true where coalesce(y ->> 'hidden', '0') <> '1' and y ->> 'product_id' ~ '^[0-9]{1,12}$') q on true;
  return json_build_object('at', r -> 'at', 'items', r -> 'items', 'rules', c.rules, 'one', c.unit is not null, 'mod', c.vform is not null, 'ver', 3, 'vol', exists (select 1 from public.zv_keg_ok k where k.owner = o and k.form is not null));
end $$;

-- оновити перелік товарів з Poster (не частіше ніж раз на хвилину); pending — відповідь ще не прийшла
create or replace function public.zv_mk_refresh(p_token text, p_owner uuid default null, p_ask boolean default true) returns json
language plpgsql security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); t record;
begin
  perform pg_advisory_xact_lock(hashtext('zv_mk' || o::text));
  if p_ask and not exists (select 1 from public.zv_mk_cfg c where c.owner = o and c.asked_at > now() - interval '1 minute') then
    insert into public.zv_mk_cfg(owner, asked_at) values (o, now()) on conflict (owner) do update set asked_at = now();
    for t in select x.acc, x.token from public.zv_po_tok x where x.owner = o and coalesce(x.token, '') <> ''
             union select '', z.token from public.zv_po z where z.owner = o and coalesce(z.token, '') <> '' and not exists (select 1 from public.zv_po_tok y where y.owner = o and y.acc = '' and coalesce(y.token, '') <> '') loop
      perform public.zv_po_q_(o, t.acc, t.token, 'menu.getProducts', '{}'::jsonb); end loop;
  else perform public.zv_po_cache_collect(); end if;
  return json_build_object('pending', exists (select 1 from public.zv_po_cache x where x.owner = o and x.method = 'menu.getProducts' and x.prm = '{}'::jsonb and x.req is not null));
end $$;

-- вибрано товар: сервер починає читати теперішню ціну. У касі нічого не змінюється
create or replace function public.zv_mk_start(p_token text, p_item text, p_owner uuid default null) returns json
language plpgsql security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); a text := split_part(coalesce(p_item, ''), '|', 1); pid text := split_part(coalesce(p_item, ''), '|', 2); mid text := split_part(coalesce(p_item, ''), '|', 3); i bigint; w text;
begin
  if a !~ '^[a-z0-9]{0,12}$' or pid !~ '^[0-9]{1,12}$' or mid !~ '^[0-9]{0,12}$' or not exists (select 1 from public.zv_mk_accs_(o) x, jsonb_array_elements(x.prods) y where x.acc = a and y ->> 'product_id' = pid and (mid = '' or public.zv_mk_var_(y, mid) is not null)) then
    return json_build_object('err', 'Цього товару немає в переліку Poster. Натисніть «Оновити перелік».'); end if;
  perform pg_advisory_xact_lock(hashtext('zv_mk' || o::text));
  if (select count(*) from public.zv_mk_sale s where s.owner = o and s.created_at > now() - interval '1 minute') >= 20
     or (select count(*) from public.zv_mk_sale s where s.owner = o and s.created_at > now() - interval '1 day') >= 600 then return json_build_object('err', 'Забагато запитів. Спробуйте за хвилину.'); end if;
  w := case when coalesce(p_token, '') <> '' then 'продавець (за посиланням)' when auth.uid() = o then 'власник' else coalesce((select u.email from auth.users u where u.id = auth.uid()), 'працівник') end;
  insert into public.zv_mk_sale(owner, item, who, by_user, own, call_id) values (o, concat_ws('|', a, pid, nullif(mid, '')), w, auth.uid(), coalesce(p_token, '') = '' and auth.uid() = o, public.zv_keg_get_(o, a, 'menu.getProducts')) returning id into i;
  delete from public.zv_mk_sale s where s.owner = o and (s.created_at < now() - interval '400 days' or (s.posts is null and s.created_at < now() - interval '2 days'));
  return json_build_object('id', i, 'st', 'read');
end $$;

-- звичайна ціна напою, якщо в «Терміні КЕГ» на нього діє (чи не повернута) знижка: {об’єм: грн} або {}
create or replace function public.zv_mk_reg_(p_owner uuid, p_item text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a text := split_part(p_item, '|', 1); pid text := split_part(p_item, '|', 2); r jsonb; q jsonb; d text := to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'); k jsonb;
begin
  select e.x -> 'r' into r from public.zv_keg_ok z, jsonb_array_elements(z.items) e(x) where z.owner = p_owner and coalesce(e.x ->> 'acc', '') = a and e.x ->> 'p' = pid and e.x ->> 'from' <= d limit 1;
  begin
    select z.body::jsonb -> 'panWork' -> 'keg' into k from public.zv_data z where z.owner = p_owner and z.app = 'pan' and z.key = 'Pan BEERhoff/робоче.json';
    select k -> 'rg' -> e.key -> 'p' into q from jsonb_each(case when jsonb_typeof(k -> 'md') = 'object' then k -> 'md' else '{}'::jsonb end) e
      where split_part(e.key, '|', 1) = a and e.value ->> 'p' = pid and coalesce(k -> 'rg' -> e.key ->> 'h', '') <> '' limit 1;
  exception when others then q := null; end;
  return (select coalesce(jsonb_object_agg(z.v, z.x), '{}'::jsonb) from (select e.key v, max(public.zv_mk_num_(e.value)) x
    from (select * from jsonb_each_text(case when jsonb_typeof(r) = 'object' then r else '{}'::jsonb end) union all select * from jsonb_each_text(case when jsonb_typeof(q) = 'object' then q else '{}'::jsonb end)) e group by e.key) z where z.x > 0);
end $$;

-- від якої ціни рахувати зростання для продавця: ціна (чи звичайна ціна за знижки) перед першою його зміною за останні 24 години після останньої зміни власника; {} — таких змін не було
create or replace function public.zv_mk_day_(p_owner uuid, p_item text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select (select coalesce(jsonb_object_agg(y.key, greatest(public.zv_mk_num_(y.value), public.zv_mk_num_(s.reg ->> y.key))), '{}'::jsonb) from jsonb_each_text(s.was) y)
    from public.zv_mk_sale s where s.owner = p_owner and s.item = p_item and s.posts is not null and not s.own and s.was is not null and s.updated_at > now() - interval '24 hours'
      and s.id > coalesce((select max(z.id) from public.zv_mk_sale z where z.owner = p_owner and z.item = p_item and z.own and z.posts is not null and z.st <> 'error'), 0)
    order by s.id limit 1), '{}'::jsonb) $$;

create or replace function public.zv_mk_out_(s public.zv_mk_sale) returns json language sql stable set search_path = '' as $$
  select json_build_object('id', s.id, 'st', s.st, 'i', s.item, 'n', s.name, 'k', s.data ->> 'k', 'cur', s.cur, 'reg', s.reg, 'goal', s.goal, 'chg', s.chg, 'err', s.err, 'diff', (s.data ->> 'diff')::boolean, 'at', s.updated_at) $$;

-- звичайна ціна товару: один запит на кожну точку. Ціна варіанта — теж, у вигляді p_form: a — modificator_id поруч із товаром, b — масив modifications, c — товар і масив modifications
drop function if exists public.zv_mk_post_(uuid, text, jsonb, numeric);
create or replace function public.zv_mk_post_(p_owner uuid, p_item text, p_sp jsonb, p_price numeric, p_form text) returns bigint[]
language plpgsql security definer set search_path = '' as $$
declare a text := split_part(p_item, '|', 1); tok text; s text; rid bigint; i bigint; ids bigint[] := '{}'; mid bigint := coalesce(nullif(split_part(p_item, '|', 3), ''), '0')::bigint; pid bigint := split_part(p_item, '|', 2)::bigint; b jsonb;
begin
  tok := coalesce((select t.token from public.zv_po_tok t where t.owner = p_owner and t.acc = a and coalesce(t.token, '') <> ''), case when a = '' then (select z.token from public.zv_po z where z.owner = p_owner) end);
  if coalesce(tok, '') = '' then raise exception 'no poster token'; end if;
  if jsonb_array_length(p_sp) not between 1 and 20 then raise exception 'bad spots'; end if;
  for s in select jsonb_array_elements_text(p_sp) loop
    b := jsonb_build_object('modifications', jsonb_build_array(jsonb_build_object('id', mid, 'spot_id', s::bigint, 'price', trim_scale(p_price))));
    if mid = 0 or p_form = 'a' then b := jsonb_build_object('product_id', pid, 'spot_id', s::bigint, 'modificator_id', mid, 'price', trim_scale(p_price));
    elsif p_form = 'c' then b := b || jsonb_build_object('product_id', pid, 'spot_id', s::bigint);
    elsif p_form is distinct from 'b' then raise exception 'bad form'; end if;
    rid := net.http_post(url => 'https://joinposter.com/api/menu.updateProductPrice', body => b,
      params => jsonb_build_object('token', tok), headers => '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds => 60000);
    insert into public.zv_po_call(owner, method, req, by_user) values (p_owner, 'menu.updateProductPrice', rid, auth.uid()) returning id into i; ids := ids || i;
  end loop;
  return ids;
end $$;

-- людина підтвердила зміну у вікні. p_seen — ціни, які вона бачила: якщо сервер порахував інакше, нічого не змінюється
create or replace function public.zv_mk_go(p_token text, p_id bigint, p_def text, p_price numeric, p_weight numeric default null, p_seen jsonb default null, p_big boolean default false, p_owner uuid default null) returns json
language plpgsql security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); s public.zv_mk_sale; c public.zv_mk_cfg; g jsonb; v text; b numeric; x numeric; mx numeric := 0; up boolean := false; e text; own boolean; form jsonb; dy jsonb := '{}'::jsonb; d0 numeric; dx numeric := 0;
begin
  perform pg_advisory_xact_lock(hashtext('zv_mk' || o::text));
  select * into s from public.zv_mk_sale q where q.id = p_id and q.owner = o for update;
  if not found then raise exception 'not found'; end if;
  if s.st <> 'fresh' then return json_build_object('err', 'Цю зміну вже оброблено. Виберіть товар ще раз.'); end if;
  own := coalesce(p_token, '') = '' and auth.uid() = o;
  if s.own is distinct from own or s.by_user is distinct from auth.uid() then raise exception 'not found'; end if;
  if s.updated_at < now() - interval '30 minutes' then return json_build_object('err', 'Минуло понад 30 хвилин. Виберіть товар ще раз, щоб прочитати свіжу ціну.', 'old', true); end if;
  if exists (select 1 from public.zv_mk_sale q where q.owner = o and split_part(q.item, '|', 1) = split_part(s.item, '|', 1) and split_part(q.item, '|', 2) = split_part(s.item, '|', 2) and q.st in ('reread', 'sent', 'check') and q.updated_at > now() - interval '3 minutes') then return json_build_object('err', 'Ціну цього товару саме змінюють. Зачекайте хвилину.'); end if;
  select * into c from public.zv_mk_cfg q where q.owner = o;
  if c.rules -> p_def is null then return json_build_object('err', 'Для цього типу товару ще немає коефіцієнтів: власник має один раз відкрити «Націнку».'); end if;
  if p_price is null or p_price <= 0 or p_price > 1000000 or (p_weight is not null and (p_weight <= 0 or p_weight > 1000)) then return json_build_object('err', 'Перевірте ціну закупівлі.'); end if;
  g := public.zv_mk_calc_(p_def, c.rules -> p_def, p_price, p_weight, s.data);
  if g is null then return json_build_object('err', 'Це правило націнки не підходить до цього товару.'); end if;
  if p_seen is null or exists (select 1 from jsonb_each_text(g) y where abs(coalesce(public.zv_mk_num_(p_seen ->> y.key), 0) - y.value::numeric) >= 0.005) then
    return json_build_object('err', 'Коефіцієнти націнки щойно змінилися. Оновіть сторінку й перевірте нову ціну.'); end if;
  if (s.data ->> 'diff')::boolean and s.data ->> 'k' <> 'vol' then return json_build_object('err', 'У точках Poster різні ціни на цей товар. Змініть ціну в Poster.'); end if;
  s.chg := '{}'; if not own then dy := public.zv_mk_day_(o, s.item); end if;
  for v, x in select y.key, y.value::numeric from jsonb_each_text(g) y loop
    b := greatest(public.zv_mk_num_(s.cur ->> v), public.zv_mk_num_(s.reg ->> v));
    if b <= 0 then e := 'У Poster немає поточної ціни цього товару. Першу ціну поставте в Poster.'; exit; end if;
    if x < b - 0.005 then e := 'Нова ціна нижча за поточну. Змінити в Poster можна лише на вищу.'; exit; end if;
    if x > b + 0.005 then up := true; end if; mx := greatest(mx, x / b); d0 := public.zv_mk_num_(dy ->> v); if d0 > 0 then dx := greatest(dx, x / d0); end if;
    if abs(x - public.zv_mk_num_(s.cur ->> v)) >= 0.005 then s.chg := s.chg || v; end if;
  end loop;
  if e is null and not up then e := 'Нова ціна така сама, як поточна. Змінити в Poster можна лише на вищу.'; end if;
  if e is null and mx > 5 then e := 'Нова ціна більш ніж у 5 разів вища за поточну. Перевірте ціну закупівлі й тип товару.'; end if;
  if e is null and mx > 2 and not own then e := 'Нова ціна більш ніж удвічі вища за поточну. Перевірте ціну закупівлі; якщо все правильно, таку зміну робить власник.'; end if;
  if e is null and dx > 2 then e := 'За останню добу ціна цього товару зросла б більш ніж удвічі. Перевірте ціну закупівлі; якщо все правильно, таку зміну робить власник.'; end if;
  if e is null and greatest(mx, dx) > 1.2 and not coalesce(p_big, false) then e := case when mx > 1.2 then 'Ціна зростає більш ніж на 20%. Підтвердьте, що ціну закупівлі перевірено.' else 'Разом зі змінами за останню добу ціна зростає більш ніж на 20%. Підтвердьте, що ціну закупівлі перевірено.' end; end if;
  if e is null and s.data ->> 'k' = 'vol' then
    select z.form into form from public.zv_keg_ok z where z.owner = o;
    if form is null or coalesce(form ->> 'f', '') not in ('a', 'b', 's', 'q', 'p') then e := 'Програма ще не знає, як змінювати ціну розливу. Власник має один раз змінити ціну в «Термін КЕГ».';
    elsif (form ->> 'f' <> 'q' and jsonb_array_length(s.data -> 'sp') = 0) or (form ->> 'f' in ('a', 'b', 'p') and (s.data ->> 'base')::boolean) then e := 'Ціну цього напою можна змінити лише в Poster.'; end if;
  elsif e is null then
    if jsonb_array_length(s.data -> 'sp') = 0 then e := 'Ціну цього товару можна змінити лише в Poster.';
    elsif split_part(s.item, '|', 3) <> '' and c.vform is null and not own then e := 'Першу зміну ціни товару з варіантами має зробити власник: програма тоді перевірить, як Poster приймає ціни варіантів.';
    elsif split_part(s.item, '|', 3) = '' and c.unit is null and not own then e := 'Першу зміну ціни звичайного товару має зробити власник: програма тоді перевірить, як Poster приймає ціни.'; end if;
  end if;
  if e is not null then return json_build_object('err', e); end if;
  update public.zv_mk_sale q set st = 'reread', def = p_def, inp = jsonb_strip_nulls(jsonb_build_object('p', p_price, 'w', p_weight, 'c', c.rules -> p_def)), goal = g, chg = s.chg, was = s.cur, updated_at = now(),
    call_id = public.zv_keg_get_(o, split_part(s.item, '|', 1), 'menu.getProducts') where q.id = s.id returning * into s;
  return public.zv_mk_out_(s);
end $$;

-- наступний крок: забрати відповідь Poster і рухатися далі
create or replace function public.zv_mk_step(p_token text, p_id bigint, p_owner uuid default null) returns json
language plpgsql security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); s public.zv_mk_sale; c public.zv_po_call; p jsonb; d jsonb; e text; un int; was0 text; vf jsonb; mid text; ch text;
begin
  select * into s from public.zv_mk_sale x where x.id = p_id and x.owner = o for update;
  if not found then raise exception 'not found'; end if;
  was0 := s.st; mid := split_part(s.item, '|', 3);
  -- un — у чому Poster приймає ціну; vf — перевірений вигляд запиту для варіантів
  select case when mid = '' then x.unit else (x.vform ->> 'u')::int end, x.vform into un, vf from public.zv_mk_cfg x where x.owner = o;
  if s.st in ('read', 'reread', 'check') then
    perform public.zv_po_collect_(s.call_id); select * into c from public.zv_po_call x where x.id = s.call_id;
    if c.st = 'sent' then return public.zv_mk_out_(s); end if;
    if c.st is distinct from 'done' then e := 'Poster не відповів: ' || coalesce(c.err, 'помилка') || '.';
    else
      begin
        if jsonb_typeof(c.res::jsonb -> 'response') is distinct from 'array' then e := 'Poster не віддав перелік товарів' || coalesce(' (код ' || substring(c.res from '"error"\s*:\s*"?([0-9]+)') || ')', '') || '.';
        else select y into p from jsonb_array_elements(c.res::jsonb -> 'response') y where y ->> 'product_id' = split_part(s.item, '|', 2) limit 1;
          if p is null then e := 'У Poster не знайдено цей товар.'; else d := public.zv_mk_item_(p, mid); if d is null then e := 'У Poster більше немає цього варіанта товару. Натисніть «Оновити перелік».'; end if; end if; end if;
      exception when others then e := 'Не вдалося прочитати відповідь Poster.'; end;
    end if;
    if s.st = 'read' then
      if e is not null then s.st := 'error'; s.err := e; else s.st := 'fresh'; s.name := d ->> 'n'; s.data := d; s.cur := d -> 'cur';
        s.reg := (select coalesce(jsonb_object_agg(y.key, y.value), '{}'::jsonb) from jsonb_each(public.zv_mk_reg_(o, s.item)) y where d ->> 'k' = 'vol' and s.cur ? y.key and (y.value #>> '{}')::numeric > (s.cur ->> y.key)::numeric + 0.005); end if;
    elsif s.st = 'reread' then
      if e is not null then s.st := 'error'; s.err := e || ' У касі нічого не змінено.';
      elsif d -> 'cur' <> s.cur or d ->> 'k' <> s.data ->> 'k' or d -> 'm' <> s.data -> 'm' then s.st := 'error'; s.err := 'Поки ви рахували, ціна в Poster змінилася. Нічого не змінено: виберіть товар ще раз.'; s.cur := d -> 'cur';
      else s.data := d;
        if d ->> 'k' = 'vol' then s.posts := public.zv_keg_post_(o, jsonb_build_object('acc', split_part(s.item, '|', 1), 'p', split_part(s.item, '|', 2), 'm', d -> 'm'), (select z.form from public.zv_keg_ok z where z.owner = o), d -> 'sp', s.goal, s.chg);
        else s.u := coalesce(un, 1); s.f := coalesce(vf ->> 'f', 'a'); s.posts := public.zv_mk_post_(o, s.item, d -> 'sp', (s.goal ->> '1')::numeric * s.u, s.f); end if;
        s.st := 'sent'; end if;
    else
      if e is not null then s.st := 'error'; s.err := 'Ціну надіслано, але перевірити її не вдалося. ' || e;
      else s.cur := d -> 'cur';
        select string_agg(format('%s — було %s', y.value ->> 'n', (select string_agg(distinct replace(z.value, '.', ','), ' / ') || ' грн' from jsonb_each_text(y.value -> 'p') z)), '; ' order by y.value ->> 'n') into ch
          from jsonb_each(coalesce(s.data -> 'oth', '{}'::jsonb)) y where d -> 'oth' -> y.key -> 'p' is distinct from y.value -> 'p';
        if ch is not null then s.st := 'error'; s.err := 'Разом із цим варіантом у Poster змінилися ціни інших: ' || ch || '. Перевірте їх у Poster.';
        elsif not exists (select 1 from jsonb_each_text(s.goal) y where abs(public.zv_mk_num_(s.cur ->> y.key) - y.value::numeric) >= 0.005) and not (d ->> 'k' <> 'vol' and (d ->> 'diff')::boolean) then s.st := 'done'; s.err := null;
          if d ->> 'k' <> 'vol' and un is null then
            update public.zv_mk_cfg x set unit = case when mid = '' then s.u else x.unit end, vform = case when mid = '' then x.vform else jsonb_build_object('f', s.f, 'u', s.u) end, updated_at = now() where x.owner = o; end if;
        -- перша зміна звичайного товару: Poster сприйняв число як копійки — одразу надсилаємо в копійках
        elsif d ->> 'k' <> 'vol' and un is null and s.u = 1 and abs(public.zv_mk_num_(s.cur ->> '1') * 100 - (s.goal ->> '1')::numeric) < 1.01 then
          s.u := 100; s.posts := public.zv_mk_post_(o, s.item, d -> 'sp', (s.goal ->> '1')::numeric * 100, s.f); s.st := 'sent';
        -- перша зміна варіанта: Poster не прийняв цей вигляд запиту й нічого не змінив — пробуємо наступний
        elsif mid <> '' and vf is null and s.cur = s.was and s.f in ('a', 'b') then
          s.f := case s.f when 'a' then 'b' else 'c' end; s.u := 1; s.posts := public.zv_mk_post_(o, s.item, d -> 'sp', (s.goal ->> '1')::numeric, s.f); s.st := 'sent';
        else s.st := 'error'; s.err := coalesce(s.err || ' ', '') || case when s.cur = s.was then 'Ціна в касі не змінилася.' else 'Ціна в касі змінилася не так, як треба. Перевірте її в Poster.' end; end if; end if;
    end if;
  elsif s.st = 'sent' then
    perform public.zv_po_collect_(y) from unnest(s.posts) y;
    if exists (select 1 from public.zv_po_call x where x.id = any(s.posts) and x.st = 'sent') then return public.zv_mk_out_(s); end if;
    select 'Poster відповів помилкою (' || string_agg(distinct case when x.st = 'done' then 'код ' || coalesce(substring(x.res from '"error"\s*:\s*"?([0-9]+)'), '?') else x.err end, ', ') || ').' into s.err
      from public.zv_po_call x where x.id = any(s.posts) and (x.st <> 'done' or x.res ~ '"error"\s*:');
    s.call_id := public.zv_keg_get_(o, split_part(s.item, '|', 1), 'menu.getProducts'); s.st := 'check';
  end if;
  update public.zv_mk_sale x set st = s.st, name = s.name, data = s.data, call_id = s.call_id, posts = s.posts, u = s.u, f = s.f, cur = s.cur, reg = s.reg, err = s.err, updated_at = case when was0 = s.st then x.updated_at else now() end where x.id = s.id returning * into s;
  return public.zv_mk_out_(s);
end $$;

revoke all on function public.zv_mk_arr_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_mk_num_(text) from public, anon, authenticated;
revoke all on function public.zv_mk_prod_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_mk_accs_(uuid) from public, anon, authenticated;
revoke all on function public.zv_mk_calc_(text, jsonb, numeric, numeric, jsonb) from public, anon, authenticated;
revoke all on function public.zv_mk_reg_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_mk_out_(public.zv_mk_sale) from public, anon, authenticated;
revoke all on function public.zv_mk_day_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_mk_var_(jsonb, text) from public, anon, authenticated;
revoke all on function public.zv_mk_item_(jsonb, text) from public, anon, authenticated;
revoke all on function public.zv_mk_post_(uuid, text, jsonb, numeric, text) from public, anon, authenticated;
revoke all on function public.zv_mk_sync(jsonb) from public, anon;
revoke all on function public.zv_mk_list(text, uuid) from public;
revoke all on function public.zv_mk_refresh(text, uuid, boolean) from public;
revoke all on function public.zv_mk_start(text, text, uuid) from public;
revoke all on function public.zv_mk_go(text, bigint, text, numeric, numeric, jsonb, boolean, uuid) from public;
revoke all on function public.zv_mk_step(text, bigint, uuid) from public;
grant execute on function public.zv_mk_sync(jsonb) to authenticated;
grant execute on function public.zv_mk_list(text, uuid) to anon, authenticated;
grant execute on function public.zv_mk_refresh(text, uuid, boolean) to anon, authenticated;
grant execute on function public.zv_mk_start(text, text, uuid) to anon, authenticated;
grant execute on function public.zv_mk_go(text, bigint, text, numeric, numeric, jsonb, boolean, uuid) to anon, authenticated;
grant execute on function public.zv_mk_step(text, bigint, uuid) to anon, authenticated;
notify pgrst, 'reload schema';
