-- «Термін КЕГ» (Pan BEERhoff): продавці застосовують знижку 20 грн на 1 л (build 452).
-- Вставте весь текст у Supabase → SQL Editor → New query і натисніть Run. Повторний запуск безпечний.
-- Спершу мають бути запущені SQL Poster і SQL «Pan BEERhoff».
--
-- Навіщо: продавець заходить за секретним посиланням без входу, тому сервер не приймає від нього жодних цін.
-- Продавець передає лише «який напій». Решту робить сервер:
--   1) перелік дозволених напоїв (номер товару, номери об’ємів, звичайна ціна, з якої дати діє знижка) передає лише програма власника (zv_keg_sync);
--   2) сервер сам читає теперішню ціну з Poster і перевіряє, що товар із категорії «Панська книга пінних традицій», а ціна — звичайна;
--   3) нова ціна = звичайна мінус 20 грн × об’єм; після підтвердження сервер змінює її і перечитує, чи справді змінилася.
-- Повернути звичайну ціну, змінити іншу ціну чи повторити знижку продавець не може. Ключ Poster у браузер не потрапляє.
-- build 457, правило користувача: одночасно знижка діє щонайбільше на 2 напої, для власника й продавців однаково. Місце звільняється, коли КЕГ
-- зі знижкою перенесено в архів (або її продано за залишком Poster). Зайнятим вважається напій, що потребує уваги і чия ціна в Poster нижча за звичайну,
-- хоч би хто й де її знизив (zv_keg_busy_).
-- Кожна спроба записується (zv_keg_sale); журнал бачить власник.

create table if not exists public.zv_keg_ok (
  owner uuid primary key references auth.users(id) on delete cascade,
  items jsonb not null default '[]'::jsonb,
  form jsonb,
  updated_at timestamptz not null default now()
);
create table if not exists public.zv_keg_sale (
  id bigserial primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  item text not null, name text, who text, by_user uuid,
  st text not null default 'read',     -- read → ready → sent → check → done | error
  data jsonb not null,                 -- дозволений напій на мить натискання
  call_id bigint, cat_id bigint, posts bigint[],
  cur jsonb, goal jsonb, chg text[], same boolean not null default false, err text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists zv_keg_sale_owner on public.zv_keg_sale(owner, created_at);
alter table public.zv_keg_ok enable row level security;
alter table public.zv_keg_sale enable row level security;
revoke all on public.zv_keg_ok from anon, authenticated;
revoke all on public.zv_keg_sale from anon, authenticated;
revoke all on sequence public.zv_keg_sale_id_seq from anon, authenticated;

-- чиї дані: за посиланням працівника або за входом з доступом до «Pan BEERhoff»
create or replace function public.zv_keg_who_(p_token text, p_owner uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare o uuid;
begin
  if coalesce(p_token, '') <> '' then
    select l.owner into o from public.zv_pan_link l where length(p_token) >= 40 and l.token = p_token;
    if o is null then raise exception 'bad link'; end if;
    return o;
  end if;
  if auth.uid() is null or p_owner is null or not public.zv_can(p_owner::text, 'pan') then raise exception 'no access'; end if;
  return p_owner;
end $$;

-- програма власника: оновити перелік дозволених напоїв (null — не змінювати) і отримати журнал знижок продавців
create or replace function public.zv_keg_sync(p_items jsonb default null, p_form jsonb default null) returns json
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.zv_data d where d.owner = me and d.app = 'zv') then raise exception 'no access'; end if;
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or length(p_items::text) > 200000 then raise exception 'bad items'; end if;
    insert into public.zv_keg_ok(owner, items, form, updated_at) values (me, p_items, p_form, now())
      on conflict (owner) do update set items = excluded.items, form = excluded.form, updated_at = now();
  end if;
  return json_build_object('ok', true, 'v', 2, 'sales', (select coalesce(json_agg(json_build_object('i', s.item, 'n', s.name, 'who', s.who, 'at', s.updated_at, 'st', s.st, 'cur', s.cur, 'goal', s.goal, 'err', s.err) order by s.id desc), '[]'::json)
    from (select * from public.zv_keg_sale x where x.owner = me and not x.same and x.posts is not null order by x.id desc limit 50) s));
end $$;

-- які КЕГ ще в наявності: {ключ КЕГ: 1}; null — даних немає. Той самий розрахунок, що kegRows у програмі: залишок лягає на найновіші постачання, перенесене в архів — ні
create or replace function public.zv_keg_live_(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k jsonb;
begin
  select (d.body::jsonb -> 'panWork' -> 'keg') into k from public.zv_data d where d.owner = p_owner and d.app = 'pan' and d.key = 'Pan BEERhoff/робоче.json';
  if jsonb_typeof(k -> 'b') is distinct from 'object' then return null; end if;
  return (select coalesce(jsonb_object_agg(q.key, 1), '{}'::jsonb) from (
    select b.key, k -> 'done' -> b.key dn, least((b.value ->> 'q')::numeric, coalesce((k -> 'left' ->> (b.value ->> 'i'))::numeric, 0)
      - coalesce(sum((b.value ->> 'q')::numeric) over (partition by b.value ->> 'i' order by b.value ->> 'd' desc, b.key desc rows between unbounded preceding and 1 preceding), 0)) rest
    from jsonb_each(k -> 'b') b) q where case when jsonb_typeof(q.dn) = 'object' then q.dn ? 'on' else q.rest > 0.05 end);
exception when others then return null;
end $$;

-- чи потребує напій уваги сьогодні: є КЕГ у наявності, для якої настала дата нагадування
create or replace function public.zv_keg_need_(p_item jsonb, p_live jsonb) returns boolean
language sql stable set search_path = '' as $$
  select case when jsonb_typeof(p_item -> 'k') = 'object' and p_live is not null
    then exists (select 1 from jsonb_each_text(p_item -> 'k') e where e.value <= to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD') and p_live ? e.key)
    else coalesce(p_item ->> 'from' <= to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM-DD'), false) end $$;

-- напої, на які зараз діє знижка (за щойно прочитаними цінами Poster), крім p_skip: [{i, n}]
create or replace function public.zv_keg_busy_(p_owner uuid, p_acc text, p_res text, p_skip text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with live as materialized (select public.zv_keg_live_(p_owner) l),
  px as materialized (select z ->> 'dish_modification_id' mid, (z ->> 'price')::numeric pr
    from jsonb_array_elements(p_res::jsonb -> 'response') y,
      jsonb_array_elements(case when jsonb_typeof(y -> 'group_modifications') = 'array' then y -> 'group_modifications' else '[]'::jsonb end) g,
      jsonb_array_elements(case when jsonb_typeof(g -> 'modifications') = 'array' then g -> 'modifications' else '[]'::jsonb end) z
    where coalesce(z ->> 'price', '') ~ '^[0-9]+([.][0-9]+)?$')
  select coalesce(jsonb_agg(jsonb_build_object('i', e.x ->> 'i', 'n', left(e.x ->> 'n', 200)) order by e.x ->> 'n'), '[]'::jsonb)
    from public.zv_keg_ok k cross join live, jsonb_array_elements(k.items) e(x)
    where k.owner = p_owner and coalesce(e.x ->> 'acc', '') = p_acc and e.x ->> 'i' <> p_skip and public.zv_keg_need_(e.x, live.l)
      and exists (select 1 from jsonb_each_text(e.x -> 'm') m join px on px.mid = m.value
        where case when px.pr / m.key::numeric > 1000 then px.pr / 100 else px.pr end < (e.x -> 'r' ->> m.key)::numeric - 0.5) $$;

create or replace function public.zv_keg_full_(p_busy jsonb) returns text language sql immutable set search_path = '' as $$
  select 'Знижка вже діє на 2 напої: ' || (select string_agg(y ->> 'n', '; ') from jsonb_array_elements(p_busy) y) || '. Нова стане доступна, коли КЕГ одного з них перенесуть в архів.' $$;

-- продавець: які напої зараз дозволено (лише номери, без цін)
create or replace function public.zv_keg_list(p_token text, p_owner uuid default null) returns json
language plpgsql stable security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); l jsonb := public.zv_keg_live_(o);
begin
  return coalesce((select json_agg(e.x ->> 'i') from public.zv_keg_ok k, jsonb_array_elements(k.items) e(x)
    where k.owner = o and k.form is not null and public.zv_keg_need_(e.x, l)), '[]'::json);
end $$;

-- один запит читання до Poster від імені власника
create or replace function public.zv_keg_get_(p_owner uuid, p_acc text, p_method text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare tok text; rid bigint; i bigint;
begin
  tok := coalesce((select t.token from public.zv_po_tok t where t.owner = p_owner and t.acc = p_acc and coalesce(t.token, '') <> ''),
                  case when p_acc = '' then (select z.token from public.zv_po z where z.owner = p_owner) end);
  if coalesce(tok, '') = '' then raise exception 'no poster token'; end if;
  rid := net.http_get(url => 'https://joinposter.com/api/' || p_method, params => jsonb_build_object('token', tok), timeout_milliseconds => 60000);
  insert into public.zv_po_call(owner, method, req, by_user) values (p_owner, p_method, rid, auth.uid()) returning id into i;
  return i;
end $$;

-- продавець натиснув кнопку: сервер починає читати теперішню ціну. У касі ще нічого не змінюється
create or replace function public.zv_keg_start(p_token text, p_item text, p_owner uuid default null) returns json
language plpgsql security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); it jsonb; l jsonb := public.zv_keg_live_(o); i bigint; w text;
begin
  perform pg_advisory_xact_lock(hashtext('zv_keg' || o::text));
  select e.x into it from public.zv_keg_ok k, jsonb_array_elements(k.items) e(x) where k.owner = o and k.form is not null and e.x ->> 'i' = p_item and public.zv_keg_need_(e.x, l) limit 1;
  if it is null then return json_build_object('err', 'Для цього напою знижка зараз не дозволена. Попросіть власника відкрити «Термін КЕГ» і оновити дані.'); end if;
  if exists (select 1 from public.zv_keg_sale s where s.owner = o and s.item = p_item and s.st in ('sent', 'check') and s.updated_at > now() - interval '3 minutes') then
    return json_build_object('err', 'Ціну цього напою саме змінюють. Зачекайте хвилину.'); end if;
  if (select count(*) from public.zv_keg_sale s where s.owner = o and s.created_at > now() - interval '1 minute') >= 6
     or (select count(*) from public.zv_keg_sale s where s.owner = o and s.created_at > now() - interval '1 day') >= 100 then
    return json_build_object('err', 'Забагато спроб. Спробуйте за хвилину.'); end if;
  w := case when coalesce(p_token, '') <> '' then 'продавець (за посиланням)' when auth.uid() = o then 'власник' else coalesce((select u.email from auth.users u where u.id = auth.uid()), 'працівник') end;
  insert into public.zv_keg_sale(owner, item, name, who, by_user, data, call_id, cat_id)
    values (o, p_item, left(it ->> 'n', 200), w, auth.uid(), it, public.zv_keg_get_(o, coalesce(it ->> 'acc', ''), 'menu.getProducts'), public.zv_keg_get_(o, coalesce(it ->> 'acc', ''), 'menu.getCategories'))
    returning id into i;
  delete from public.zv_keg_sale s where s.owner = o and s.created_at < now() - interval '400 days';
  return json_build_object('id', i, 'st', 'read');
end $$;

create or replace function public.zv_keg_norm_(t text) returns text language sql immutable set search_path = '' as $$
  select trim(regexp_replace(translate(lower(coalesce(t, '')), '«»"“”„''’`ʼ', ''), '\s+', ' ', 'g')) $$;

-- товар Poster → {ok: товар з потрібної категорії, base: основна ціна картки не 0, sp: [точки], cur: {об’єм: ціна, грн}} або {err}
create or replace function public.zv_keg_read_(p_res text, p_cats text, p_data jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare g jsonb; p jsonb; c jsonb := '[]'::jsonb; cur jsonb := '{}'::jsonb; sp jsonb; base boolean; v text; mid text; m jsonb; x numeric; nm text; nv numeric; cat constant text := 'панська книга пінних традицій';
begin
  g := p_res::jsonb;
  if jsonb_typeof(g -> 'response') is distinct from 'array' then return jsonb_build_object('err', 'Poster не віддав перелік товарів' || coalesce(' (код ' || (g ->> 'error') || ')', '') || '.'); end if;
  select y into p from jsonb_array_elements(g -> 'response') y where y ->> 'product_id' = p_data ->> 'p' limit 1;
  if p is null then return jsonb_build_object('err', 'У Poster не знайдено цей товар.'); end if;
  if p_cats is not null then c := p_cats::jsonb -> 'response'; end if;
  if jsonb_typeof(c) is distinct from 'array' then c := '[]'::jsonb; end if;
  if position(cat in public.zv_keg_norm_(p ->> 'category_name')) = 0 and not exists (
    with recursive t(id) as (select y ->> 'category_id' from jsonb_array_elements(c) y where position(cat in public.zv_keg_norm_(y ->> 'category_name')) > 0
      union select y ->> 'category_id' from jsonb_array_elements(c) y join t on y ->> 'parent_category' = t.id)
    select 1 from t where t.id = p ->> 'menu_category_id') then return jsonb_build_object('err', 'Цей товар не з категорії «Панська книга пінних традицій».'); end if;
  select coalesce(jsonb_agg(q.s), '[]'::jsonb), coalesce(bool_or(q.pr <> 0), true) into sp, base from (
    select substring(y ->> 'spot_id' from '[0-9]+$') s, case when y ->> 'price' ~ '^[0-9]+([.][0-9]+)?$' then (y ->> 'price')::numeric else 0 end pr
      from jsonb_array_elements(case when jsonb_typeof(p -> 'spots') = 'array' then p -> 'spots' else '[]'::jsonb end) y) q where q.s is not null;
  for v, mid in select * from jsonb_each_text(p_data -> 'm') loop
    if v !~ '^[0-9]{1,2}([.][0-9]{1,2})?$' or v::numeric <= 0 or mid !~ '^[0-9]{1,12}$' then return jsonb_build_object('err', 'Неправильний об’єм.'); end if;
    select z into m from jsonb_array_elements(case when jsonb_typeof(p -> 'group_modifications') = 'array' then p -> 'group_modifications' else '[]'::jsonb end) y,
      jsonb_array_elements(case when jsonb_typeof(y -> 'modifications') = 'array' then y -> 'modifications' else '[]'::jsonb end) z
      where coalesce(y ->> 'is_deleted', '0') <> '1' and z ->> 'dish_modification_id' = mid limit 1;
    if m is null or coalesce(m ->> 'price', '') !~ '^[0-9]+([.][0-9]+)?$' then return jsonb_build_object('err', 'У Poster змінилися об’єми цього напою. Попросіть власника натиснути «Оновити з Poster».'); end if;
    -- об’єм звіряється з назвою в Poster («0.5л», «1,5 л», «500 мл»)
    nm := replace(lower(coalesce(m ->> 'name', '')), ',', '.'); nv := substring(nm from '([0-9]+([.][0-9]+)?)\s*(мл|ml|л|l)')::numeric;
    if nm ~ '[0-9]\s*(мл|ml)' then nv := nv / 1000; end if;
    if nv is null or abs(nv - v::numeric) > 0.01 then return jsonb_build_object('err', 'Об’єм у Poster не збігається з об’ємом на сторінці.'); end if;
    x := (m ->> 'price')::numeric; if x / v::numeric > 1000 then x := x / 100; end if;
    cur := cur || jsonb_build_object(v, round(x, 2));
  end loop;
  if cur = '{}'::jsonb then return jsonb_build_object('err', 'Для цього напою немає цін за об’ємом.'); end if;
  return jsonb_build_object('ok', true, 'base', base, 'sp', sp, 'cur', cur);
exception when others then return jsonb_build_object('err', 'Не вдалося прочитати відповідь Poster.');
end $$;

-- запити зміни ціни в тому вигляді, який уже спрацював у власника (keg.pw: f — вигляд, u — множник ціни)
create or replace function public.zv_keg_post_(p_owner uuid, p_data jsonb, p_form jsonb, p_sp jsonb, p_goal jsonb, p_chg text[]) returns bigint[]
language plpgsql security definer set search_path = '' as $$
declare f text := p_form ->> 'f'; u numeric := case when p_form ->> 'u' = '100' then 100 else 1 end; acc text := coalesce(p_data ->> 'acc', ''); tok text; ls jsonb; pid bigint := (p_data ->> 'p')::bigint;
  bodies jsonb[] := '{}'; prm jsonb := '{}'::jsonb; s text; b jsonb; rid bigint; i bigint; ids bigint[] := '{}';
begin
  tok := coalesce((select t.token from public.zv_po_tok t where t.owner = p_owner and t.acc = p_data ->> 'acc' and coalesce(t.token, '') <> ''),
                  case when acc = '' then (select z.token from public.zv_po z where z.owner = p_owner) end);
  if coalesce(tok, '') = '' then raise exception 'no poster token'; end if;
  select jsonb_agg(jsonb_build_object('id', (p_data -> 'm' ->> v)::bigint, 'price', trim_scale(round((p_goal ->> v)::numeric * u, 2))) order by v::numeric) into ls from unnest(p_chg) v;
  if f in ('a', 'b') then
    for s in select jsonb_array_elements_text(p_sp) loop
      bodies := bodies || jsonb_build_object('product_id', pid, 'spot_id', s::bigint, 'price', 0, 'modifications',
        case when f = 'a' then ls else (select jsonb_agg(y || jsonb_build_object('spot_id', s::bigint)) from jsonb_array_elements(ls) y) end);
    end loop;
  elsif f = 's' then
    bodies := array[jsonb_build_object('modifications', (select jsonb_agg(jsonb_build_object('id', y ->> 'id', 'spot_id', q.sp, 'price', y ->> 'price')) from jsonb_array_elements_text(p_sp) q(sp), jsonb_array_elements(ls) y))];
  elsif f = 'q' then
    bodies := array['{}'::jsonb];
    select jsonb_object_agg(k.k, k.x) into prm from jsonb_array_elements(ls) with ordinality y(e, n),
      lateral (values (format('modifications[%s][id]', y.n - 1), y.e ->> 'id'), (format('modifications[%s][price]', y.n - 1), y.e ->> 'price'),
        (case when jsonb_array_length(p_sp) = 1 then format('modifications[%s][spot_id]', y.n - 1) end, p_sp ->> 0)) k(k, x) where k.k is not null;
  elsif f = 'p' then
    select array_agg(jsonb_build_object('product_id', pid, 'spot_id', q.sp::bigint, 'modificator_id', y -> 'id', 'price', y -> 'price')) into bodies from jsonb_array_elements_text(p_sp) q(sp), jsonb_array_elements(ls) y;
  else raise exception 'bad form'; end if;
  if coalesce(array_length(bodies, 1), 0) not between 1 and 20 then raise exception 'bad spots'; end if;
  foreach b in array bodies loop
    rid := net.http_post(url => 'https://joinposter.com/api/menu.updateProductPrice', body => b, params => prm || jsonb_build_object('token', tok), headers => '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds => 60000);
    insert into public.zv_po_call(owner, method, req, by_user) values (p_owner, 'menu.updateProductPrice', rid, auth.uid()) returning id into i;
    ids := ids || i;
  end loop;
  return ids;
end $$;

-- наступний крок. p_go = true — продавець підтвердив у вікні; лише тоді ціна змінюється
create or replace function public.zv_keg_step(p_token text, p_id bigint, p_go boolean default false, p_owner uuid default null) returns json
language plpgsql security definer set search_path = '' as $$
declare o uuid := public.zv_keg_who_(p_token, p_owner); s public.zv_keg_sale; c public.zv_po_call; k public.zv_po_call; r jsonb; v text; reg numeric; now_ numeric; g numeric; e text; form jsonb; low boolean := false; busy jsonb;
begin
  select * into s from public.zv_keg_sale x where x.id = p_id and x.owner = o for update;
  if not found then raise exception 'not found'; end if;
  if s.st in ('read', 'check') then
    perform public.zv_po_collect_(s.call_id); perform public.zv_po_collect_(s.cat_id);
    select * into c from public.zv_po_call x where x.id = s.call_id; select * into k from public.zv_po_call x where x.id = s.cat_id;
    if c.st = 'sent' or k.st = 'sent' then return json_build_object('id', s.id, 'st', s.st); end if;
    if c.st is distinct from 'done' then r := jsonb_build_object('err', 'Poster не відповів: ' || coalesce(c.err, 'помилка') || '.'); else r := public.zv_keg_read_(c.res, k.res, s.data); end if;
    if s.st = 'check' then
      -- після зміни: ціна має стати саме такою, як у вікні
      if r ? 'err' then s.st := 'error'; s.err := 'Ціну надіслано, але перевірити її не вдалося. ' || (r ->> 'err');
      else s.cur := r -> 'cur';
        if not exists (select 1 from jsonb_each_text(s.goal) y where abs((s.cur ->> y.key)::numeric - y.value::numeric) >= 0.5) then s.st := 'done'; s.err := null;
        else s.st := 'error'; s.err := coalesce(s.err || ' ', '') || 'Ціна в касі не змінилася або змінилася не повністю.'; end if; end if;
    elsif r ? 'err' then s.st := 'error'; s.err := r ->> 'err';
    else
      s.cur := r -> 'cur'; s.goal := '{}'::jsonb; s.chg := '{}'; s.data := s.data || jsonb_build_object('sp', r -> 'sp', 'base', r -> 'base');
      for v in select jsonb_object_keys(s.cur) loop
        if coalesce(s.data -> 'r' ->> v, '') !~ '^[0-9]+([.][0-9]+)?$' then e := 'Немає звичайної ціни для цього напою. Попросіть власника натиснути «Оновити з Poster».'; exit; end if;
        reg := (s.data -> 'r' ->> v)::numeric; now_ := (s.cur ->> v)::numeric; g := round(reg - 20 * v::numeric, 2); s.goal := s.goal || jsonb_build_object(v, g);
        if g < 1 or g > 5000 then e := 'Нова ціна виходить за розумні межі.'; exit; end if;
        if now_ < reg - 0.5 then low := true; end if;
        if abs(now_ - g) < 0.5 then continue; end if;
        if abs(now_ - reg) >= 0.5 then e := 'Ціна в Poster інша, ніж звичайна на сторінці. Її має перевірити власник.'; exit; end if;
        s.chg := s.chg || v;
      end loop;
      -- «звичайна» ціна дорівнює ціні після попередньої знижки продавця: це була б знижка на знижку
      if e is null and s.chg <> '{}' and not (coalesce(p_token, '') = '' and auth.uid() = o) and exists (select 1 from (select x.goal from public.zv_keg_sale x where x.owner = o and x.item = s.item and x.posts is not null order by x.id desc limit 1) l, unnest(s.chg) y
        where abs((l.goal ->> y)::numeric - (s.cur ->> y)::numeric) < 0.5) then e := 'На цей напій уже діє знижка. Другу знижку поспіль може зробити лише власник.'; end if;
      -- не більше двох знижок одночасно; завершити неповну знижку на цей самий напій можна завжди
      if e is null and s.chg <> '{}' and not low then busy := public.zv_keg_busy_(o, coalesce(s.data ->> 'acc', ''), c.res, s.item); s.data := s.data || jsonb_build_object('busy', busy);
        if jsonb_array_length(busy) >= 2 then e := public.zv_keg_full_(busy); end if; end if;
      if e is not null then s.st := 'error'; s.err := e; elsif s.chg = '{}' then s.st := 'done'; s.same := true; else s.st := 'ready'; end if;
    end if;
  elsif s.st = 'ready' and p_go then
    select z.form into form from public.zv_keg_ok z where z.owner = o;
    if s.updated_at < now() - interval '5 minutes' then s.st := 'error'; s.err := 'Минуло понад 5 хвилин. Натисніть кнопку ще раз.';
    elsif form is null or coalesce(form ->> 'f', '') not in ('a', 'b', 's', 'q', 'p') or (form ->> 'f' <> 'q' and jsonb_array_length(s.data -> 'sp') = 0) or (form ->> 'f' in ('a', 'b', 'p') and (s.data ->> 'base')::boolean) then
      s.st := 'error'; s.err := 'Ціну цього напою може змінити лише власник.';
    else
      perform pg_advisory_xact_lock(hashtext('zv_keg' || o::text));
      if exists (select 1 from public.zv_keg_sale x where x.owner = o and x.item = s.item and x.id <> s.id and x.posts is not null and x.updated_at > s.created_at) then
        s.st := 'error'; s.err := 'Ціну цього напою щойно змінив інший продавець.';
      end if;
      -- за час, поки було відкрите вікно, знижку могли застосувати до іншого напою; спільний замок не дає зробити третю одночасно
      if s.st = 'ready' and s.data ? 'busy' then
        select coalesce(jsonb_agg(q.y), '[]'::jsonb) into busy from (select distinct on (y ->> 'i') y from (
          select y from jsonb_array_elements(s.data -> 'busy') y union all
          select jsonb_build_object('i', x.item, 'n', x.name) from public.zv_keg_sale x where x.owner = o and x.item <> s.item and x.posts is not null and x.st <> 'error' and x.updated_at > s.created_at) u(y)) q;
        if jsonb_array_length(busy) >= 2 then s.st := 'error'; s.err := public.zv_keg_full_(busy); end if; end if;
      if s.st = 'ready' then s.posts := public.zv_keg_post_(o, s.data, form, s.data -> 'sp', s.goal, s.chg); s.st := 'sent'; end if;
    end if;
  elsif s.st = 'sent' then
    perform public.zv_po_collect_(y) from unnest(s.posts) y;
    if exists (select 1 from public.zv_po_call x where x.id = any(s.posts) and x.st = 'sent') then return json_build_object('id', s.id, 'st', s.st); end if;
    select 'Poster відповів помилкою (' || string_agg(distinct case when x.st = 'done' then 'код ' || substring(x.res from '"error"\s*:\s*"?([0-9]+)') else x.err end, ', ') || ').' into s.err
      from public.zv_po_call x where x.id = any(s.posts) and (x.st <> 'done' or x.res ~ '"error"\s*:');
    s.call_id := public.zv_keg_get_(o, coalesce(s.data ->> 'acc', ''), 'menu.getProducts'); s.st := 'check';
  end if;
  update public.zv_keg_sale x set st = s.st, data = s.data, call_id = s.call_id, posts = s.posts, cur = s.cur, goal = s.goal, chg = s.chg, same = s.same, err = s.err,
    updated_at = case when x.st = s.st then x.updated_at else now() end where x.id = s.id;
  return json_build_object('id', s.id, 'st', s.st, 'n', s.name, 'cur', s.cur, 'goal', s.goal, 'chg', s.chg, 'same', s.same, 'err', s.err);
end $$;

revoke all on function public.zv_keg_who_(text, uuid) from public, anon, authenticated;
revoke all on function public.zv_keg_live_(uuid) from public, anon, authenticated;
revoke all on function public.zv_keg_need_(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.zv_keg_busy_(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.zv_keg_full_(jsonb) from public, anon, authenticated;
revoke all on function public.zv_keg_get_(uuid, text, text) from public, anon, authenticated;
revoke all on function public.zv_keg_norm_(text) from public, anon, authenticated;
revoke all on function public.zv_keg_read_(text, text, jsonb) from public, anon, authenticated;
revoke all on function public.zv_keg_post_(uuid, jsonb, jsonb, jsonb, jsonb, text[]) from public, anon, authenticated;
revoke all on function public.zv_keg_sync(jsonb, jsonb) from public, anon;
revoke all on function public.zv_keg_list(text, uuid) from public;
revoke all on function public.zv_keg_start(text, text, uuid) from public;
revoke all on function public.zv_keg_step(text, bigint, boolean, uuid) from public;
grant execute on function public.zv_keg_sync(jsonb, jsonb) to authenticated;
grant execute on function public.zv_keg_list(text, uuid) to anon, authenticated;
grant execute on function public.zv_keg_start(text, text, uuid) to anon, authenticated;
grant execute on function public.zv_keg_step(text, bigint, boolean, uuid) to anon, authenticated;
notify pgrst, 'reload schema';
