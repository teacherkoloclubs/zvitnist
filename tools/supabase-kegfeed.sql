-- «Термін КЕГ» (Pan BEERhoff): сервер сам оновлює дані з Poster щогодини, навіть коли «Звітність» закрита (build 455).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
-- Спершу мають бути запущені SQL Poster і SQL знижок («Термін КЕГ»).
--
-- Як працює: розклад pg_cron щохвилини робить один короткий крок. Раз на годину починається новий збір: товари й категорії Poster →
-- (лише для акаунта, де є категорія «Панська книга пінних традицій») залишки й перелік постачань за 120 днів → рядки нових і змінених постачань → готовий знімок.
-- Сторінка «Термін КЕГ» (власника й продавця) бере знімок і застосовує його тим самим кодом, що й кнопка «Оновити з Poster».
-- Сервер не записує нічого в робочі дані сторінки: архів, строки, звичайні ціни й знижки він не змінює. Цін у Poster теж не змінює: усі запити лише читають.
-- У знімку для сторінки немає сум, закупівельних цін і постачальників; ключ Poster лишається на сервері.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- відповіді Poster, з яких складається знімок
create table if not exists public.zv_kf_src (
  owner uuid not null references auth.users(id) on delete cascade,
  acc text not null default '', kind text not null, id text not null default '',   -- kind: prod | cats | left | sups | sup (id — № постачання)
  sig text, d date, req bigint, asked_at timestamptz, at timestamptz,
  raw boolean not null default false,                                              -- sup: рядки ще не переведені в літри
  res jsonb, err text, tries int not null default 0,
  primary key (owner, acc, kind, id)
);
-- стан збору й готовий знімок для кожного акаунта Poster
create table if not exists public.zv_kf (
  owner uuid not null references auth.users(id) on delete cascade,
  acc text not null default '',
  st text not null default 'idle',        -- idle → menu → store → det → idle
  started_at timestamptz, step_at timestamptz,
  has boolean,                            -- чи є в акаунті потрібна категорія
  prods jsonb, cats jsonb,
  data jsonb, at timestamptz,             -- знімок і коли почато його збір
  err text,
  primary key (owner, acc)
);
alter table public.zv_kf_src enable row level security;
alter table public.zv_kf enable row level security;
revoke all on public.zv_kf_src from public, anon, authenticated;
revoke all on public.zv_kf from public, anon, authenticated;

create or replace function public.zv_kf_num_(t text) returns double precision language sql immutable set search_path = '' as $$
  select case when trim(t) ~ '^-?[0-9]+([.][0-9]*)?$' then trim(t)::double precision else 0 end $$;
-- масив або об’єкт із числовими ключами → рядки
create or replace function public.zv_kf_arr_(j jsonb) returns setof jsonb language sql immutable set search_path = '' as $$
  select e from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end) e
  union all select o.value from jsonb_each(case when jsonb_typeof(j) = 'object' then j else '{}'::jsonb end) o $$;
create or replace function public.zv_kf_date_(t text) returns date language plpgsql stable set search_path = '' as $$
begin
  if t ~ '^[0-9]{9,}$' then return (to_timestamp(case when t::numeric < 1e11 then t::numeric else t::numeric / 1000 end::double precision) at time zone 'Europe/Kyiv')::date; end if;
  return substring(t from '^[0-9]{4}-[0-9]{2}-[0-9]{2}')::date;
exception when others then return null;
end $$;
-- ознака «постачання змінилося» без самої суми; те саме рахує kegSig у програмі
create or replace function public.zv_kf_sig_(p_sum text) returns text language sql immutable set search_path = '' as $$
  select '#' || mod(round(public.zv_kf_num_(p_sum)::numeric * 100), 9973)::text $$;

-- рядки постачання: упаковки → літри (те саме, що kegLiters у програмі); суми далі не зберігаються
create or replace function public.zv_kf_lines_(p_det jsonb, p_sum text, p_cost jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare d jsonb := case when jsonb_typeof(p_det) = 'array' then p_det -> 0 else p_det end; x jsonb; f double precision; q double precision; s double precision; c double precision; r double precision; k double precision; o jsonb := '[]'::jsonb;
begin
  f := case when d ->> 'supply_sum' is not null and abs(public.zv_kf_num_(d ->> 'supply_sum') * 100 - public.zv_kf_num_(p_sum)) < 1 then 100 else 1 end;
  for x in select * from public.zv_kf_arr_(d -> 'ingredients') loop
    q := public.zv_kf_num_(x ->> 'supply_ingredient_num');
    if q <= 0 then continue; end if;
    if x ->> 'ingredient_unit' = 'l' then
      s := public.zv_kf_num_(x ->> 'supply_ingredient_sum'); c := public.zv_kf_num_(p_cost ->> (x ->> 'ingredient_id'));
      r := case when s > 0 then s * f / q / (case when c > 0 then c else 4500 end) else 1 end;
      if r >= 4 then select b into k from unnest(array[10, 20, 30, 50]::double precision[]) b order by abs(ln(b / r)), b limit 1; q := q * k; end if;
    end if;
    o := o || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('ingredient_id', x ->> 'ingredient_id', 'product_id', x ->> 'product_id', 'type', x ->> 'type',
      'ingredient_name', x ->> 'ingredient_name', 'ingredient_unit', x ->> 'ingredient_unit', 'supply_ingredient_num', q)));
  end loop;
  return o;
end $$;

-- товари лише потрібної категорії (з підкатегоріями) і лише потрібні поля
create or replace function public.zv_kf_menu_(p_prods jsonb, p_cats jsonb, out prods jsonb, out cats jsonb)
language plpgsql stable set search_path = '' as $$
declare cat constant text := 'панська книга пінних традицій'; ids text[];
begin
  with recursive t(id) as (
    select y ->> 'category_id' from public.zv_kf_arr_(p_cats) y where position(cat in public.zv_keg_norm_(y ->> 'category_name')) > 0
    union select y ->> 'category_id' from public.zv_kf_arr_(p_cats) y join t on y ->> 'parent_category' = t.id and t.id <> '0')
  select coalesce(array_agg(t.id), '{}') into ids from t;
  select coalesce(jsonb_agg(jsonb_build_object('category_id', y ->> 'category_id', 'category_name', y ->> 'category_name', 'parent_category', y ->> 'parent_category')), '[]'::jsonb) into cats
    from public.zv_kf_arr_(p_cats) y where y ->> 'category_id' = any(ids);
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('product_id', p ->> 'product_id', 'product_name', p ->> 'product_name', 'category_name', p ->> 'category_name', 'menu_category_id', p ->> 'menu_category_id',
      'type', p ->> 'type', 'hidden', p ->> 'hidden', 'ingredient_id', p ->> 'ingredient_id',
      'spots', (select jsonb_agg(jsonb_build_object('spot_id', s ->> 'spot_id', 'price', s ->> 'price')) from public.zv_kf_arr_(p -> 'spots') s),
      'ingredients', (select jsonb_agg(jsonb_build_object('ingredient_id', g ->> 'ingredient_id')) from public.zv_kf_arr_(p -> 'ingredients') g),
      'modifications', (select jsonb_agg(jsonb_build_object('ingredient_id', m ->> 'ingredient_id', 'modificator_name', m ->> 'modificator_name',
          'spots', (select jsonb_agg(jsonb_build_object('spot_id', s ->> 'spot_id', 'price', s ->> 'price')) from public.zv_kf_arr_(m -> 'spots') s))) from public.zv_kf_arr_(p -> 'modifications') m),
      'group_modifications', (select jsonb_agg(jsonb_build_object('is_deleted', g ->> 'is_deleted', 'modifications', (select jsonb_agg(jsonb_build_object('dish_modification_id', m ->> 'dish_modification_id', 'ingredient_id', m ->> 'ingredient_id',
          'type', m ->> 'type', 'name', m ->> 'name', 'brutto', m ->> 'brutto', 'price', m ->> 'price')) from public.zv_kf_arr_(g -> 'modifications') m))) from public.zv_kf_arr_(p -> 'group_modifications') g)))), '[]'::jsonb) into prods
    from public.zv_kf_arr_(p_prods) p where position(cat in public.zv_keg_norm_(p ->> 'category_name')) > 0 or p ->> 'menu_category_id' = any(ids);
end $$;

-- один запит до Poster
create or replace function public.zv_kf_ask_(p_owner uuid, p_acc text, p_tok text, p_kind text, p_id text, p_method text, p_prm jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare rid bigint;
begin
  rid := net.http_get(url => 'https://joinposter.com/api/' || p_method, params => p_prm || jsonb_build_object('token', p_tok), timeout_milliseconds => 60000);
  insert into public.zv_kf_src(owner, acc, kind, id, req, asked_at) values (p_owner, p_acc, p_kind, p_id, rid, now())
    on conflict (owner, acc, kind, id) do update set req = excluded.req, asked_at = now(), err = null;
end $$;

-- забрати відповіді, що прийшли. Стара відповідь постачання лишається, доки не прийде нова
create or replace function public.zv_kf_collect_(p_owner uuid, p_acc text) returns void
language plpgsql security definer set search_path = '' as $$
declare c record; r record; j jsonb; e text;
begin
  for c in select x.kind, x.id, x.req, x.asked_at from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.req is not null loop
    select h.status_code, h.content, h.timed_out, h.error_msg into r from net._http_response h where h.id = c.req;
    j := null; e := null;
    if not found then
      if c.asked_at > now() - interval '3 minutes' then continue; end if;
      e := 'Poster не відповів вчасно';
    elsif r.status_code between 200 and 299 and r.content is not null then
      begin j := r.content::jsonb; exception when others then e := 'Poster віддав незрозумілу відповідь'; end;
      if e is null and (j ? 'error' or coalesce(jsonb_typeof(j -> 'response'), 'null') not in ('array', 'object')) then e := 'Poster відповів помилкою' || coalesce(' (код ' || left(j ->> 'error', 20) || ')', ''); end if;
      if e is null and c.kind <> 'sup' and jsonb_typeof(j -> 'response') <> 'array' then e := 'Poster віддав незрозумілу відповідь'; end if;
    else e := case when r.timed_out then 'Poster не відповів вчасно' when r.status_code is not null then 'HTTP ' || r.status_code else 'Немає зв’язку з Poster' end; end if;
    update public.zv_kf_src x set req = null, err = e, tries = case when e is null then 0 else x.tries + 1 end,
      res = case when e is null then j -> 'response' when x.kind = 'sup' then x.res end, raw = case when e is null then x.kind = 'sup' else x.raw end, at = case when e is null then x.asked_at else x.at end
      where x.owner = p_owner and x.acc = p_acc and x.kind = c.kind and x.id = c.id;
  end loop;
end $$;

-- готовий знімок: лише напої категорії. Рядків інших товарів, сум і цін закупівлі в ньому немає
create or replace function public.zv_kf_build_(p_owner uuid, p_acc text, p_prods jsonb, p_cats jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  with ids as (select q.i from (
      select p ->> 'ingredient_id' i from public.zv_kf_arr_(p_prods) p
      union select m ->> 'ingredient_id' from public.zv_kf_arr_(p_prods) p, public.zv_kf_arr_(p -> 'modifications') m
      union select g ->> 'ingredient_id' from public.zv_kf_arr_(p_prods) p, public.zv_kf_arr_(p -> 'ingredients') g
      union select m ->> 'ingredient_id' from public.zv_kf_arr_(p_prods) p, public.zv_kf_arr_(p -> 'group_modifications') g, public.zv_kf_arr_(g -> 'modifications') m) q
      where coalesce(q.i, '0') not in ('', '0')),
    pn as (select p ->> 'product_id' id, public.zv_keg_norm_(p ->> 'product_name') n from public.zv_kf_arr_(p_prods) p),
    src as (select x.kind, x.id, x.sig, x.raw, x.res from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc),
    ln as materialized (select src.id, l from src, public.zv_kf_arr_(src.res) l where src.kind = 'sup' and not src.raw
      and (l ->> 'ingredient_id' in (select i from ids) or l ->> 'product_id' in (select id from pn) or public.zv_keg_norm_(l ->> 'ingredient_name') in (select n from pn))),
    sups as (select s ->> 'supply_id' id, s ->> 'date' d, public.zv_kf_sig_(s ->> 'supply_sum') sig from src, public.zv_kf_arr_(src.res) s
      where src.kind = 'sups' and coalesce(s ->> 'supply_id', '') <> '' and coalesce(s ->> 'delete', '0') <> '1')
  select jsonb_build_object('prods', p_prods, 'cats', p_cats,
    'sups', (select coalesce(jsonb_agg(jsonb_build_object('supply_id', s.id, 'date', s.d, 'sig', s.sig)), '[]'::jsonb) from sups s),
    'det', (select coalesce(jsonb_object_agg(s.id, (select coalesce(jsonb_agg(ln.l), '[]'::jsonb) from ln where ln.id = s.id)), '{}'::jsonb)
      from sups s join src on src.kind = 'sup' and src.id = s.id and not src.raw and src.res is not null and src.sig = s.sig),
    'left', (select coalesce(jsonb_agg(jsonb_build_object('ingredient_id', f ->> 'ingredient_id', 'ingredient_left', f ->> 'ingredient_left')), '[]'::jsonb) from src, public.zv_kf_arr_(src.res) f
      where src.kind = 'left' and (f ->> 'ingredient_id' in (select i from ids) or f ->> 'ingredient_id' in (select ln.l ->> 'ingredient_id' from ln))))
$$;

-- один крок одного акаунта
create or replace function public.zv_kf_step_(p_owner uuid, p_acc text, p_tok text) returns void
language plpgsql security definer set search_path = '' as $$
declare z public.zv_kf; td date := (now() at time zone 'Europe/Kyiv')::date; e text; m record; cost jsonb; sups jsonb; n int := 0; s record; px timestamptz;
begin
  insert into public.zv_kf(owner, acc) values (p_owner, p_acc) on conflict do nothing;
  select * into z from public.zv_kf x where x.owner = p_owner and x.acc = p_acc for update;
  if z.st = 'idle' then
    -- акаунт без цієї категорії перевіряється рідше; після зміни ціни в Poster знімок збирається одразу
    if z.started_at is not null and z.started_at > now() - (case when z.has is false then interval '6 hours' when z.err is not null then interval '10 minutes' else interval '59 minutes' end) then
      select max(c.created_at) into px from public.zv_po_call c where c.owner = p_owner and c.method = 'menu.updateProductPrice';
      if z.has is distinct from true or px is null or px < z.started_at - interval '30 seconds' or px > now() - interval '40 seconds' or z.started_at > now() - interval '3 minutes' then return; end if;
    end if;
    perform public.zv_kf_ask_(p_owner, p_acc, p_tok, 'prod', '', 'menu.getProducts', '{}'::jsonb);
    perform public.zv_kf_ask_(p_owner, p_acc, p_tok, 'cats', '', 'menu.getCategories', '{}'::jsonb);
    update public.zv_kf x set st = 'menu', started_at = now(), step_at = now() where x.owner = p_owner and x.acc = p_acc;
    return;
  end if;
  perform public.zv_kf_collect_(p_owner, p_acc);
  if exists (select 1 from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.req is not null) then return; end if;
  select max(x.err) into e from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.kind = any(case when z.st = 'menu' then array['prod', 'cats'] else array['left', 'sups'] end) and (x.err is not null or x.res is null);
  if e is not null or z.started_at < now() - interval '50 minutes' then
    -- невдалий збір нічого не змінює: на сторінці лишається попередній знімок
    update public.zv_kf x set st = 'idle', err = coalesce(e, 'Збір даних тривав надто довго') where x.owner = p_owner and x.acc = p_acc; return;
  end if;
  if z.st = 'menu' then
    select f.prods, f.cats into m from public.zv_kf_menu_((select x.res from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.kind = 'prod'),
                                                          (select x.res from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.kind = 'cats')) f;
    update public.zv_kf_src x set res = null where x.owner = p_owner and x.acc = p_acc and x.kind in ('prod', 'cats');
    if m.prods = '[]'::jsonb then
      update public.zv_kf x set st = 'idle', has = false, err = null, data = null, at = null, prods = null, cats = null where x.owner = p_owner and x.acc = p_acc; return;
    end if;
    perform public.zv_kf_ask_(p_owner, p_acc, p_tok, 'left', '', 'storage.getStorageLeftovers', '{"zero_leftovers": "true"}'::jsonb);
    perform public.zv_kf_ask_(p_owner, p_acc, p_tok, 'sups', '', 'storage.getSupplies', jsonb_build_object('dateFrom', to_char(td - 120, 'YYYYMMDD'), 'dateTo', to_char(td, 'YYYYMMDD')));
    update public.zv_kf x set st = 'store', step_at = now(), has = true, prods = m.prods, cats = m.cats where x.owner = p_owner and x.acc = p_acc;
    return;
  end if;
  select x.res into sups from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.kind = 'sups';
  if exists (select 1 from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.kind = 'sup' and x.raw) then
    select coalesce(jsonb_object_agg(f ->> 'ingredient_id', f -> 'prime_cost'), '{}'::jsonb) into cost from public.zv_kf_src x, public.zv_kf_arr_(x.res) f
      where x.owner = p_owner and x.acc = p_acc and x.kind = 'left' and f ->> 'ingredient_id' is not null;
    update public.zv_kf_src x set res = public.zv_kf_lines_(x.res, l.sm, cost), raw = false, sig = public.zv_kf_sig_(l.sm), d = public.zv_kf_date_(l.dt)
      from (select y ->> 'supply_id' id, y ->> 'supply_sum' sm, y ->> 'date' dt from public.zv_kf_arr_(sups) y) l
      where x.owner = p_owner and x.acc = p_acc and x.kind = 'sup' and x.raw and x.id = l.id;
  end if;
  -- нові й змінені постачання; за останні 14 днів — ще й раз на добу (рядки могли виправити, не змінивши суми). До 30 за крок
  for s in select l.id from (select y ->> 'supply_id' id, public.zv_kf_sig_(y ->> 'supply_sum') sig, public.zv_kf_date_(y ->> 'date') dt from public.zv_kf_arr_(sups) y
        where coalesce(y ->> 'supply_id', '') ~ '^[0-9]+$' and coalesce(y ->> 'delete', '0') <> '1') l
      left join public.zv_kf_src x on x.owner = p_owner and x.acc = p_acc and x.kind = 'sup' and x.id = l.id
      where (x.id is null or x.res is null or x.sig is distinct from l.sig or (l.dt >= td - 14 and x.at < now() - interval '20 hours'))
        and (x.asked_at is null or x.asked_at < z.started_at or (x.err is not null and x.tries < 3)) order by l.dt desc nulls last, l.id limit 30 loop
    perform public.zv_kf_ask_(p_owner, p_acc, p_tok, 'sup', s.id, 'storage.getSupply', jsonb_build_object('supply_id', s.id)); n := n + 1;
  end loop;
  if n > 0 then update public.zv_kf x set st = 'det', step_at = now() where x.owner = p_owner and x.acc = p_acc; return; end if;
  update public.zv_kf x set st = 'idle', err = null, at = z.started_at, data = public.zv_kf_build_(p_owner, p_acc, z.prods, z.cats) where x.owner = p_owner and x.acc = p_acc;
  update public.zv_kf_src x set res = null where x.owner = p_owner and x.acc = p_acc and x.kind in ('left', 'sups');
  delete from public.zv_kf_src x where x.owner = p_owner and x.acc = p_acc and x.kind = 'sup' and x.d < td - 210;
end $$;

-- щохвилини: по одному кроку для кожного токена Poster (той самий токен під двома номерами рахується раз)
create or replace function public.zv_kf_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  if not pg_try_advisory_xact_lock(hashtext('zv_kf_tick')) then return; end if;
  for t in select distinct on (q.owner, q.token) q.owner, q.acc, q.token from (
        select x.owner, x.acc, x.token, x.updated_at from public.zv_po_tok x where coalesce(x.token, '') <> ''
        union all select z.owner, '', z.token, z.updated_at from public.zv_po z where coalesce(z.token, '') <> ''
          and not exists (select 1 from public.zv_po_tok y where y.owner = z.owner and y.acc = '' and coalesce(y.token, '') <> '')) q
      order by q.owner, q.token, q.updated_at desc, q.acc loop
    begin perform public.zv_kf_step_(t.owner, t.acc, t.token);
    exception when others then
      insert into public.zv_kf(owner, acc, st, started_at, err) values (t.owner, t.acc, 'idle', now(), left(sqlerrm, 200))
        on conflict (owner, acc) do update set st = 'idle', started_at = now(), err = excluded.err;
    end;
  end loop;
end $$;

-- для сторінки: знімки, новіші за вже застосовані. p_since = {номер акаунта: час знімка}.
-- px = true — після початку збору ціну в Poster змінили кнопкою: ціни з цього знімка вже старі, сторінка їх не бере
create or replace function public.zv_kf_get(p_token text, p_owner uuid default null, p_since jsonb default '{}'::jsonb) returns json
language plpgsql stable security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); f constant text := 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'; px timestamptz;
begin
  select max(c.created_at) into px from public.zv_po_call c where c.owner = o and c.method = 'menu.updateProductPrice';
  return json_build_object('v', 1,
    'accs', (select coalesce(json_agg(json_build_object('acc', q.acc, 'at', q.at, 'px', coalesce(px > q.t - interval '30 seconds', false), 'data', case when q.at > coalesce(p_since ->> q.acc, '') then q.data end) order by q.acc), '[]'::json)
      from (select z.acc, z.at t, to_char(z.at at time zone 'UTC', f) at, z.data from public.zv_kf z where z.owner = o and z.data is not null) q),
    'err', (select z.err from public.zv_kf z where z.owner = o and z.err is not null order by z.has desc nulls last limit 1),
    'busy', exists (select 1 from public.zv_kf z where z.owner = o and z.st <> 'idle' and z.data is null));
end $$;

revoke all on function public.zv_kf_num_(text) from public, anon, authenticated;
revoke all on function public.zv_kf_arr_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_kf_date_(text) from public, anon, authenticated;
revoke all on function public.zv_kf_sig_(text) from public, anon, authenticated;
revoke all on function public.zv_kf_lines_(jsonb, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_kf_menu_(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.zv_kf_ask_(uuid, text, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_kf_collect_(uuid, text) from public, anon, authenticated;
revoke all on function public.zv_kf_build_(uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.zv_kf_step_(uuid, text, text) from public, anon, authenticated;
revoke all on function public.zv_kf_tick() from public, anon, authenticated;
revoke all on function public.zv_kf_get(text, uuid, jsonb) from public;
grant execute on function public.zv_kf_get(text, uuid, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';

select cron.schedule('zv-keg-feed', '* * * * *', $$select public.zv_kf_tick()$$);
select public.zv_kf_tick();
