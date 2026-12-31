-- シフト管理の置き場所（Supabase）
-- Supabaseの SQL Editor に貼って Run するだけ。何度流しても大丈夫。
--
-- 考え方：表そのものは誰にも触らせない（RLSを有効にしてポリシーを作らない）。
-- 下の関数だけが表に触れて、関数の中で合言葉を確かめる。
-- だから、アプリに埋め込む anon キーが人目に触れても、合言葉が無ければ何もできない。
--
-- ★ 合言葉そのものは、このファイルには書きません。
--   このファイルは手順ページとしてインターネットに公開しているので、
--   ここに書くと誰でも読めてしまうためです。
--   本当の値は store_secret という表に入れます。入れ方はこのファイルの
--   いちばん下、「合言葉を入れる」のところを見てください。
--   合言葉を入れるまでは、どの関数も何も返しません（それで正しい動きです）。

-- ========================================================================
-- 合言葉のしまい場所
--   admin … 店長用のキー（売上・仕入れ値・お給料・発注）
--   staff … スタッフ用の共通の合言葉（シフト・報告）
-- この表も RLS を有効にしてポリシーを作らないので、外からは読めません。
-- 読めるのは下の admin_ok / code_ok の中だけです。
-- ========================================================================
create table if not exists store_secret (
  k          text primary key,
  v          text not null default '',
  updated_at timestamptz not null default now()
);
alter table store_secret enable row level security;

create or replace function secret_of(p_k text)
returns text language sql stable security definer set search_path = public as $$
  select v from store_secret where k = p_k;
$$;

-- 店長用のキーが合っているか
create or replace function admin_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(secret_of('admin'),'') <> ''
     and btrim(coalesce(p_key,'')) = secret_of('admin');
$$;

-- この2つはアプリからは呼べないようにする（中の関数からだけ呼ぶ）
revoke all on function secret_of(text) from public;
revoke all on function admin_ok(text)  from public;

create table if not exists shift_requests (
  month       text not null,
  name        text not null,
  days        jsonb not null default '{}'::jsonb,
  note        text  not null default '',
  updated_at  timestamptz not null default now(),
  primary key (month, name)
);

create table if not exists shift_published (
  month        text primary key,
  days         jsonb not null default '{}'::jsonb,
  closed       jsonb not null default '[]'::jsonb,
  published_at timestamptz not null default now()
);

alter table shift_requests  enable row level security;
alter table shift_published enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

create or replace function shift_ping()
returns jsonb language sql security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'));
$$;

-- スタッフ：希望を出す（同じ人・同じ月は上書き）
create or replace function shift_submit_request(p_code text, p_name text, p_month text, p_days jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_name text := btrim(coalesce(p_name,''));
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  if v_name = '' or p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  insert into shift_requests (month, name, days, note, updated_at)
  values (p_month, v_name, coalesce(p_days,'{}'::jsonb), coalesce(p_note,''), now())
  on conflict (month, name) do update
    set days = excluded.days, note = excluded.note, updated_at = now();
  return jsonb_build_object('ok', true,
    'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'));
end $$;

-- 店長：届いた希望をまとめて受け取る（p_month が空なら全部）
create or replace function shift_list_requests(p_key text, p_month text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'at',    to_char(r.updated_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'),
           'month', r.month, 'name', r.name, 'days', r.days, 'note', r.note
         ) order by r.month, r.name), '[]'::jsonb)
    into v_items
    from shift_requests r
   where p_month is null or p_month = '' or r.month = p_month;
  return jsonb_build_object('ok', true, 'items', v_items);
end $$;

-- 店長：確定したシフトをスタッフに出す
create or replace function shift_publish(p_key text, p_month text, p_days jsonb, p_closed jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  insert into shift_published (month, days, closed, published_at)
  values (p_month, coalesce(p_days,'{}'::jsonb), coalesce(p_closed,'[]'::jsonb), now())
  on conflict (month) do update
    set days = excluded.days, closed = excluded.closed, published_at = now();
  return jsonb_build_object('ok', true,
    'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'));
end $$;

-- スタッフ：確定したシフトを見る
create or replace function shift_get(p_code text, p_month text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row shift_published%rowtype;
begin
  if not code_ok(p_code) and not admin_ok(p_code) then raise exception 'bad_code'; end if;
  select * into v_row from shift_published where month = p_month;
  if not found then
    return jsonb_build_object('ok', true, 'month', p_month, 'days', null, 'closed', '[]'::jsonb, 'publishedAt', '');
  end if;
  return jsonb_build_object('ok', true, 'month', v_row.month, 'days', v_row.days, 'closed', v_row.closed,
    'publishedAt', to_char(v_row.published_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'));
end $$;

-- アプリ（anonキー）から、この5つの関数だけ呼べるようにする
grant execute on function shift_ping()                                              to anon, authenticated;
grant execute on function shift_submit_request(text, text, text, jsonb, text)       to anon, authenticated;
grant execute on function shift_list_requests(text, text)                           to anon, authenticated;
grant execute on function shift_publish(text, text, jsonb, jsonb)                   to anon, authenticated;
grant execute on function shift_get(text, text)                                     to anon, authenticated;

-- ========================================================================
-- 商品リスト（店舗管理の「設定 → 商品」）
-- 店長用キーだけが触れる。スタッフ用の合言葉では読めないので、
-- 仕入れ値や原価率がスタッフのURLから見えることはない。
-- ========================================================================

create table if not exists store_items (
  id         text primary key,
  no         text    not null default '',
  name       text    not null default '',
  cat        text    not null default '',
  price      integer,
  cost       integer,
  stock      integer,
  alert      integer,
  deleted    boolean not null default false,   -- 消した印。ほかの端末にも消したことを伝えるため残す
  updated_at timestamptz not null default now()
);
create index if not exists store_items_upd on store_items (updated_at);

-- 発注のために足した列（あとから足したので alter で足す）
--   vendor … どこから仕入れるか（store_vendors.id）
--   vno    … その仕入先での商品番号（注文のときはこれを書く）
--   par    … いつも置いておきたい数。注文の数はここまで戻すように決める
--   lot    … 1箱の入り数。注文は箱の単位に切り上げる（1なら1個ずつ頼める）
alter table store_items add column if not exists vendor text    not null default '';
alter table store_items add column if not exists vno    text    not null default '';
alter table store_items add column if not exists par    integer;
alter table store_items add column if not exists lot    integer;

-- カテゴリーの並びなど、商品以外のちょっとしたもの
create table if not exists store_meta (
  k          text primary key,
  v          jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table store_items enable row level security;
alter table store_meta  enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：商品を受け取る（p_since より後に変わったものだけ。空なら全部）
create or replace function store_items_get(p_key text, p_since text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb; v_cats jsonb; v_since timestamptz;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_since := case when coalesce(p_since,'') = '' then null else p_since::timestamptz end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'no', i.no, 'name', i.name, 'cat', i.cat,
           'price', i.price, 'cost', i.cost, 'stock', i.stock, 'alert', i.alert,
           'vendor', i.vendor, 'vno', i.vno, 'par', i.par, 'lot', i.lot,
           'deleted', i.deleted,
           'upd', to_char(i.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) order by i.updated_at), '[]'::jsonb)
    into v_items
    from store_items i
   where v_since is null or i.updated_at > v_since;
  select v into v_cats from store_meta where k = 'cats';
  -- 5秒だけ手前を返す。ちょうど同じ瞬間に書かれたものを取りこぼさないため。
  return jsonb_build_object('ok', true, 'items', v_items,
    'cats', coalesce(v_cats, '[]'::jsonb),
    'now', to_char((now() - interval '5 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

-- 店長：商品を書き込む（同じ id は上書き）
create or replace function store_items_put(p_key text, p_items jsonb, p_cats jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_items is not null and jsonb_typeof(p_items) = 'array' then
    insert into store_items (id, no, name, cat, price, cost, stock, alert,
                             vendor, vno, par, lot, deleted, updated_at)
    select x->>'id',
           coalesce(x->>'no',''), coalesce(x->>'name',''), coalesce(x->>'cat',''),
           nullif(x->>'price','')::integer, nullif(x->>'cost','')::integer,
           nullif(x->>'stock','')::integer, nullif(x->>'alert','')::integer,
           coalesce(x->>'vendor',''), coalesce(x->>'vno',''),
           nullif(x->>'par','')::integer, nullif(x->>'lot','')::integer,
           coalesce((x->>'deleted')::boolean, false), now()
      from jsonb_array_elements(p_items) x
     where coalesce(x->>'id','') <> ''
    on conflict (id) do update
      set no = excluded.no, name = excluded.name, cat = excluded.cat,
          price = excluded.price, cost = excluded.cost,
          stock = excluded.stock, alert = excluded.alert,
          vendor = excluded.vendor, vno = excluded.vno,
          par = excluded.par, lot = excluded.lot,
          deleted = excluded.deleted, updated_at = now();
  end if;
  if p_cats is not null and jsonb_typeof(p_cats) = 'array' then
    insert into store_meta (k, v, updated_at) values ('cats', p_cats, now())
    on conflict (k) do update set v = excluded.v, updated_at = now();
  end if;
  return jsonb_build_object('ok', true,
    'now', to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

grant execute on function store_items_get(text, text)        to anon, authenticated;
grant execute on function store_items_put(text, jsonb, jsonb) to anon, authenticated;

-- ========================================================================
-- 発注（仕入先と、出した注文）
-- 頼み方は2つある。
--   web  … 仕入先のホームページで注文する。アプリは注文する中身を作るところまで。
--   mail … メールで注文する。アプリが文面を作り、iPadのメールアプリを開く。
-- どちらも「送った」を押したときに1件できて、「届いた」で在庫に足す。
-- 仕入れ値が入っているので、店長用キーだけが触れる。
-- ========================================================================

create table if not exists store_vendors (
  id         text primary key,
  name       text    not null default '',
  how        text    not null default 'mail',   -- 'web' か 'mail'
  url        text    not null default '',       -- web のときの注文ページ
  mail       text    not null default '',       -- mail のときの宛先
  subject    text    not null default '',       -- メールの件名のひな形
  body       text    not null default '',       -- メールの本文のひな形（{明細} に一覧が入る）
  note       text    not null default '',
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists store_vendors_upd on store_vendors (updated_at);

-- 1回の注文を1行で持つ。中身（何をいくつ）は lines にまとめて入れる。
--   lines … [{id, no, vno, name, qty, lot, boxes, cost}]
--   status … 'sent'（出した）／'done'（届いた）／'void'（取り消した）
create table if not exists store_orders (
  id         text primary key,
  at         timestamptz not null default now(),
  vendor     text    not null default '',
  vname      text    not null default '',       -- そのときの仕入先の名前（あとで変わっても残す）
  how        text    not null default '',
  lines      jsonb   not null default '[]'::jsonb,
  status     text    not null default 'sent',
  got_at     timestamptz,
  note       text    not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists store_orders_at  on store_orders (at);
create index if not exists store_orders_st  on store_orders (status);

alter table store_vendors enable row level security;
alter table store_orders  enable row level security;

-- 店長：仕入先を受け取る
create or replace function vendors_get(p_key text, p_since text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb; v_since timestamptz;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_since := case when coalesce(p_since,'') = '' then null else p_since::timestamptz end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'name', v.name, 'how', v.how, 'url', v.url, 'mail', v.mail,
           'subject', v.subject, 'body', v.body, 'note', v.note, 'deleted', v.deleted,
           'upd', to_char(v.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ) order by v.updated_at), '[]'::jsonb)
    into v_rows
    from store_vendors v
   where v_since is null or v.updated_at > v_since;
  return jsonb_build_object('ok', true, 'items', v_rows,
    'now', to_char((now() - interval '5 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

-- 店長：仕入先を書き込む
create or replace function vendor_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  insert into store_vendors (id, name, how, url, mail, subject, body, note, deleted, updated_at)
  select x->>'id',
         coalesce(x->>'name',''),
         case when x->>'how' = 'web' then 'web' else 'mail' end,
         coalesce(x->>'url',''), coalesce(x->>'mail',''),
         coalesce(x->>'subject',''), coalesce(x->>'body',''), coalesce(x->>'note',''),
         coalesce((x->>'deleted')::boolean, false), now()
    from jsonb_array_elements(p_rows) x
   where coalesce(x->>'id','') <> ''
  on conflict (id) do update
    set name = excluded.name, how = excluded.how, url = excluded.url, mail = excluded.mail,
        subject = excluded.subject, body = excluded.body, note = excluded.note,
        deleted = excluded.deleted, updated_at = now();
  return jsonb_build_object('ok', true,
    'now', to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

-- 店長：注文を出した（「送った」を押したとき）。同じ id は入れ直さない
create or replace function order_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  with ins as (
    insert into store_orders (id, at, vendor, vname, how, lines, status, note, updated_at)
    select x->>'id',
           coalesce(nullif(x->>'at','')::timestamptz, now()),
           coalesce(x->>'vendor',''), coalesce(x->>'vname',''), coalesce(x->>'how',''),
           case when jsonb_typeof(x->'lines') = 'array' then x->'lines' else '[]'::jsonb end,
           'sent', coalesce(x->>'note',''), now()
      from jsonb_array_elements(p_rows) x
     where coalesce(x->>'id','') <> ''
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_n from ins;
  return jsonb_build_object('ok', true, 'n', v_n);
end $$;

-- 店長：注文の一覧（期間で絞る。空なら出したまま届いていないものだけ）
create or replace function orders_get(p_key text, p_from text default null, p_to text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb; v_from date; v_to date;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_from := case when coalesce(p_from,'') = '' then null else p_from::date end;
  v_to   := case when coalesce(p_to,'')   = '' then null else p_to::date   end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id,
           'at', to_char(o.at at time zone 'Asia/Tokyo','YYYY-MM-DD"T"HH24:MI:SS'),
           'vendor', o.vendor, 'vname', o.vname, 'how', o.how,
           'lines', o.lines, 'status', o.status,
           'got', case when o.got_at is null then null
                  else to_char(o.got_at at time zone 'Asia/Tokyo','YYYY-MM-DD"T"HH24:MI:SS') end,
           'note', o.note
         ) order by o.at desc), '[]'::jsonb)
    into v_rows
    from store_orders o
   where (v_from is null and v_to is null and o.status = 'sent')
      or ((v_from is null or (o.at at time zone 'Asia/Tokyo')::date >= v_from)
      and (v_to   is null or (o.at at time zone 'Asia/Tokyo')::date <= v_to));
  return jsonb_build_object('ok', true, 'items', v_rows);
end $$;

-- 店長：届いた。受け取った数を在庫に足して、その注文を終わりにする
--   p_lines … [{id, qty}] 実際に届いた数。省くと注文した数がそのまま入る
create or replace function order_recv(p_key text, p_id text, p_lines jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lines jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select lines into v_lines from store_orders where id = p_id and status = 'sent';
  if v_lines is null then raise exception 'bad_input'; end if;   -- 無いか、もう終わっている
  if p_lines is not null and jsonb_typeof(p_lines) = 'array' then
    -- 届いた数を、注文の中身に書き戻す
    select coalesce(jsonb_agg(
             case when g.q is null then l
                  else jsonb_set(l, '{qty}', to_jsonb(g.q)) end), '[]'::jsonb)
      into v_lines
      from jsonb_array_elements(v_lines) l
      left join lateral (
        select coalesce(nullif(y->>'qty','')::int, 0) as q
          from jsonb_array_elements(p_lines) y
         where y->>'id' = l->>'id'
         limit 1
      ) g on true;
  end if;
  -- 在庫に足す
  update store_items i
     set stock = coalesce(i.stock,0) + t.q, updated_at = now()
    from (
      select l->>'id' as id, sum(coalesce(nullif(l->>'qty','')::int, 0))::int as q
        from jsonb_array_elements(v_lines) l
       where coalesce(l->>'id','') <> ''
       group by 1
    ) t
   where i.id = t.id and t.q > 0;
  update store_orders
     set lines = v_lines, status = 'done', got_at = now(), updated_at = now()
   where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- 店長：注文を取り消す（まだ届いていないものだけ）
create or replace function order_void(p_key text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  update store_orders set status = 'void', updated_at = now()
   where id = p_id and status = 'sent';
  if not found then raise exception 'bad_input'; end if;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function vendors_get(text, text)        to anon, authenticated;
grant execute on function vendor_put(text, jsonb)        to anon, authenticated;
grant execute on function order_put(text, jsonb)         to anon, authenticated;
grant execute on function orders_get(text, text, text)   to anon, authenticated;
grant execute on function order_recv(text, text, jsonb)  to anon, authenticated;
grant execute on function order_void(text, text)         to anon, authenticated;

-- ========================================================================
-- 帳簿（店舗管理の「経費」と「収支表」）
-- 変動費・固定費・人件費を1つの表にまとめて入れる。kind で見分ける。
--   exp   … 変動費（day＝使った日。data に 科目・支払い方法・金額・メモ）
--   fix   … 固定費（day は空。data に 名称・月額・支払い方法・メモ）
--   labor … 人件費（day＝働いた日。data に スタッフ・始まり・終わり・その時の時給・交通費）
-- お給料や経費はスタッフに見せないので、店長用キーだけが触れる。
-- ========================================================================

create table if not exists store_books (
  id         text primary key,
  kind       text    not null default '',
  day        text    not null default '',
  data       jsonb   not null default '{}'::jsonb,
  deleted    boolean not null default false,   -- 消した印。ほかの端末にも消したことを伝えるため残す
  updated_at timestamptz not null default now()
);
create index if not exists store_books_upd on store_books (updated_at);

alter table store_books enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：帳簿を受け取る（p_since より後に変わったものだけ。空なら全部）
create or replace function store_books_get(p_key text, p_since text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb; v_since timestamptz;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_since := case when coalesce(p_since,'') = '' then null else p_since::timestamptz end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'kind', b.kind, 'day', b.day, 'data', b.data, 'deleted', b.deleted
         ) order by b.updated_at), '[]'::jsonb)
    into v_rows
    from store_books b
   where v_since is null or b.updated_at > v_since;
  -- 5秒だけ手前を返す。ちょうど同じ瞬間に書かれたものを取りこぼさないため。
  return jsonb_build_object('ok', true, 'rows', v_rows,
    'now', to_char((now() - interval '5 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

-- 店長：帳簿を書き込む（同じ id は上書き）
create or replace function store_books_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is not null and jsonb_typeof(p_rows) = 'array' then
    insert into store_books (id, kind, day, data, deleted, updated_at)
    select x->>'id', coalesce(x->>'kind',''), coalesce(x->>'day',''),
           coalesce(x->'data','{}'::jsonb), coalesce((x->>'deleted')::boolean, false), now()
      from jsonb_array_elements(p_rows) x
     where coalesce(x->>'id','') <> ''
    on conflict (id) do update
      set kind = excluded.kind, day = excluded.day, data = excluded.data,
          deleted = excluded.deleted, updated_at = now();
  end if;
  return jsonb_build_object('ok', true,
    'now', to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

grant execute on function store_books_get(text, text)  to anon, authenticated;
grant execute on function store_books_put(text, jsonb) to anon, authenticated;

-- ========================================================================
-- 店長へ報告（スタッフ用アプリ）と、ご意見箱（店長の画面）
-- 送るのはスタッフ用の合言葉。読むのと返すのは店長用キー。
-- 返事を書くと replied が立ち、店長のご意見箱からは消える。
-- スタッフは、自分の端末に控えてあるID ぶんだけ見られる。
-- （合言葉はみんな同じなので、名前で引くと人の報告も読めてしまうため）
-- ========================================================================

create table if not exists store_reports (
  id         text primary key,
  name       text    not null default '',
  title      text    not null default '',
  body       text    not null default '',
  reply      text    not null default '',
  replied    boolean not null default false,
  created_at timestamptz not null default now(),
  replied_at timestamptz
);
create index if not exists store_reports_open on store_reports (replied, created_at);

-- あとから足した「種類」。要望・在庫の不足…を入れる。
-- 入っていない古い報告は '' のまま＝未分類として出る。
alter table store_reports add column if not exists cat text not null default '';

alter table store_reports enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- スタッフ：報告を送る
-- 「種類」を足したぶん引数が1つ増えたので、前の形（5つ）は捨ててから作り直す。
drop function if exists report_submit(text, text, text, text, text);
create or replace function report_submit(p_code text, p_id text, p_name text, p_title text, p_body text,
                                          p_cat text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id text := btrim(coalesce(p_id,''));
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  if v_id = '' or btrim(coalesce(p_body,'')) = '' then raise exception 'bad_input'; end if;
  insert into store_reports (id, name, title, body, cat, created_at)
  values (v_id, btrim(coalesce(p_name,'')), btrim(coalesce(p_title,'')), p_body,
          btrim(coalesce(p_cat,'')), now())
  on conflict (id) do nothing;       -- 二重送信はそのまま受け流す
  return jsonb_build_object('ok', true,
    'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI'));
end $$;

-- スタッフ：自分が出した報告と、店長からの返事を見る
create or replace function report_list_mine(p_code text, p_ids jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb;
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  if p_ids is null or jsonb_typeof(p_ids) <> 'array' then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'title', r.title, 'body', r.body, 'cat', r.cat,
           'reply', r.reply, 'replied', r.replied,
           'at', to_char(r.created_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI'),
           'replyAt', case when r.replied_at is null then ''
                      else to_char(r.replied_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI') end
         ) order by r.created_at desc), '[]'::jsonb)
    into v_items
    from store_reports r
   where r.id in (select jsonb_array_elements_text(p_ids));
  return jsonb_build_object('ok', true, 'items', v_items);
end $$;

-- 店長：まだ返事をしていない報告を受け取る
create or replace function report_list(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'name', r.name, 'title', r.title, 'body', r.body, 'cat', r.cat,
           'at', to_char(r.created_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI')
         ) order by r.created_at), '[]'::jsonb)
    into v_items
    from store_reports r
   where r.replied = false;
  return jsonb_build_object('ok', true, 'items', v_items);
end $$;

-- 店長：返事を書く（書いたらご意見箱からは消える）
create or replace function report_reply(p_key text, p_id text, p_reply text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if btrim(coalesce(p_reply,'')) = '' then raise exception 'bad_input'; end if;
  update store_reports
     set reply = p_reply, replied = true, replied_at = now()
   where id = p_id;
  if not found then raise exception 'bad_input'; end if;
  return jsonb_build_object('ok', true,
    'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI'));
end $$;

-- スタッフ：送ったものを取り消す（店長がまだ返事を書いていないときだけ）
create or replace function report_cancel(p_code text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  delete from store_reports where id = p_id and replied = false;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'already_replied'; end if;   -- 返事ずみか、もう無い
  return jsonb_build_object('ok', true);
end $$;

grant execute on function report_submit(text, text, text, text, text, text) to anon, authenticated;
grant execute on function report_cancel(text, text)                   to anon, authenticated;
grant execute on function report_list_mine(text, jsonb)               to anon, authenticated;
grant execute on function report_list(text)                           to anon, authenticated;
grant execute on function report_reply(text, text, text)              to anon, authenticated;

-- ========================================================================
-- スタッフ名簿（時給）
-- 店長の「設定 → スタッフ」で入れた時給を、スタッフ用アプリの
-- 「ステータス」に出すためだけの置き場所。
-- 名前は空白を取り除いたもので引く。
-- ========================================================================

create table if not exists store_staff (
  name       text primary key,          -- 空白を取り除いた名前
  disp       text not null default '',  -- 表示用の名前
  wage       integer,
  updated_at timestamptz not null default now()
);

alter table store_staff enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：名簿をまるごと出す（ここに無い人は消える）
create or replace function staff_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  delete from store_staff
   where name not in (select coalesce(x->>'name','') from jsonb_array_elements(p_rows) x);
  insert into store_staff (name, disp, wage, updated_at)
  select x->>'name', coalesce(x->>'disp',''), nullif(x->>'wage','')::integer, now()
    from jsonb_array_elements(p_rows) x
   where coalesce(x->>'name','') <> ''
  on conflict (name) do update
    set disp = excluded.disp, wage = excluded.wage, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- スタッフ：自分の時給を見る
create or replace function staff_me(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row store_staff%rowtype;
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  select * into v_row from store_staff where name = btrim(coalesce(p_name,''));
  if not found then return jsonb_build_object('ok', true, 'found', false); end if;
  return jsonb_build_object('ok', true, 'found', true,
    'disp', v_row.disp, 'wage', v_row.wage);
end $$;

grant execute on function staff_put(text, jsonb) to anon, authenticated;
grant execute on function staff_me(text, text)   to anon, authenticated;

-- ========================================================================
-- スタッフひとりひとりの合言葉（個人用リンク）
-- これまでは全員が同じ合言葉だったので、名前を入れ替えれば人の時給も
-- 見られてしまった。ひとりに1つ合言葉を持たせて、そこから本人を引く。
-- 店長が名簿に追加すると自動で作られ、個人用のURLに入る。
-- ========================================================================

alter table store_staff add column if not exists tok text not null default '';
create unique index if not exists store_staff_tok on store_staff (tok) where tok <> '';

-- 合言葉として通すかどうか（みんな共通の合言葉か、誰かの個人用か）
create or replace function code_ok(p_code text)
returns boolean language sql stable security definer set search_path = public as $$
  select (coalesce(secret_of('staff'),'') <> ''
          and btrim(coalesce(p_code,'')) = secret_of('staff'))
      or exists (select 1 from store_staff s
                  where s.tok <> '' and s.tok = btrim(coalesce(p_code,'')));
$$;
-- この関数はアプリには公開しない（中の関数からだけ呼ぶ）。

-- スタッフ：自分の時給を見る（個人用の合言葉だけ。名前では引けない）
drop function if exists staff_me(text, text);
create or replace function staff_me(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row store_staff%rowtype;
begin
  select * into v_row from store_staff
   where tok <> '' and tok = btrim(coalesce(p_code,''));
  if not found then
    -- 個人用のリンクではない（昔の共通リンク）
    return jsonb_build_object('ok', true, 'personal', false, 'found', false);
  end if;
  return jsonb_build_object('ok', true, 'personal', true, 'found', true,
    'disp', v_row.disp, 'wage', v_row.wage);
end $$;

-- 個人用の合言葉でも通るようにする（共通の合言葉もしばらく使える）
create or replace function shift_submit_request(p_code text, p_name text, p_month text, p_days jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_name text := btrim(coalesce(p_name,''));
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  if v_name = '' or p_month !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  insert into shift_requests (month, name, days, note, updated_at)
  values (p_month, v_name, coalesce(p_days,'{}'::jsonb), coalesce(p_note,''), now())
  on conflict (month, name) do update
    set days = excluded.days, note = excluded.note, updated_at = now();
  return jsonb_build_object('ok', true,
    'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'));
end $$;

create or replace function shift_get(p_code text, p_month text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row shift_published%rowtype;
begin
  if not code_ok(p_code) and not admin_ok(p_code) then
    raise exception 'bad_code';
  end if;
  select * into v_row from shift_published where month = p_month;
  if not found then
    return jsonb_build_object('ok', true, 'month', p_month, 'days', null, 'closed', '[]'::jsonb, 'publishedAt', '');
  end if;
  return jsonb_build_object('ok', true, 'month', v_row.month, 'days', v_row.days, 'closed', v_row.closed,
    'publishedAt', to_char(v_row.published_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI:SS'));
end $$;

create or replace function report_submit(p_code text, p_id text, p_name text, p_title text, p_body text,
                                          p_cat text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id text := btrim(coalesce(p_id,''));
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  if v_id = '' or btrim(coalesce(p_body,'')) = '' then raise exception 'bad_input'; end if;
  insert into store_reports (id, name, title, body, cat, created_at)
  values (v_id, btrim(coalesce(p_name,'')), btrim(coalesce(p_title,'')), p_body,
          btrim(coalesce(p_cat,'')), now())
  on conflict (id) do nothing;
  return jsonb_build_object('ok', true,
    'at', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI'));
end $$;

create or replace function report_list_mine(p_code text, p_ids jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb;
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  if p_ids is null or jsonb_typeof(p_ids) <> 'array' then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'title', r.title, 'body', r.body, 'cat', r.cat,
           'reply', r.reply, 'replied', r.replied,
           'at', to_char(r.created_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI'),
           'replyAt', case when r.replied_at is null then ''
                      else to_char(r.replied_at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI') end
         ) order by r.created_at desc), '[]'::jsonb)
    into v_items
    from store_reports r
   where r.id in (select jsonb_array_elements_text(p_ids));
  return jsonb_build_object('ok', true, 'items', v_items);
end $$;

create or replace function report_cancel(p_code text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not code_ok(p_code) then raise exception 'bad_code'; end if;
  delete from store_reports where id = p_id and replied = false;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'already_replied'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 店長：名簿を出す（個人用の合言葉もいっしょに預ける）
create or replace function staff_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  delete from store_staff
   where name not in (select coalesce(x->>'name','') from jsonb_array_elements(p_rows) x);
  insert into store_staff (name, disp, wage, tok, updated_at)
  select x->>'name', coalesce(x->>'disp',''), nullif(x->>'wage','')::integer,
         coalesce(x->>'tok',''), now()
    from jsonb_array_elements(p_rows) x
   where coalesce(x->>'name','') <> ''
  on conflict (name) do update
    set disp = excluded.disp, wage = excluded.wage,
        tok = case when excluded.tok <> '' then excluded.tok else store_staff.tok end,
        updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

grant execute on function staff_me(text) to anon, authenticated;

-- ========================================================================
-- スマホへの通知（プッシュ通知）
-- 通知を受け取る端末を覚えておくための表。
-- 実際に送るのは Supabase の Edge Function（server/notify/index.ts）。
-- 秘密のかぎは Edge Function の Secrets にだけ置く。ここには書かない。
-- ========================================================================

create table if not exists store_push (
  endpoint   text primary key,
  p256dh     text not null default '',
  auth       text not null default '',
  label      text not null default '',
  created_at timestamptz not null default now()
);

alter table store_push enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：この端末に通知を出すよう登録する
create or replace function push_put(p_key text, p_endpoint text, p_p256dh text, p_auth text, p_label text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if btrim(coalesce(p_endpoint,'')) = '' then raise exception 'bad_input'; end if;
  insert into store_push (endpoint, p256dh, auth, label, created_at)
  values (p_endpoint, coalesce(p_p256dh,''), coalesce(p_auth,''), coalesce(p_label,''), now())
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label;
  return jsonb_build_object('ok', true);
end $$;

-- 店長：この端末への通知をやめる
create or replace function push_del(p_key text, p_endpoint text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  delete from store_push where endpoint = p_endpoint;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function push_put(text, text, text, text, text) to anon, authenticated;
grant execute on function push_del(text, text)                   to anon, authenticated;

-- 通知を送る Edge Function は、この表だけを直接読む（ほかの表はすべて関数ごし）。
-- 既定では service_role に権限が無く、42501（権限がありません）で止まるので与えておく。
grant select, delete on table store_push to service_role;

-- ========================================================================
-- レジ（会計の記録）
-- 1回の会計を1行で持つ。中身（何がいくつ）は lines にまとめて入れる。
-- 売価も仕入れ値も「売った時点の値」を写して残す。あとから原価表を直しても、
-- 過去の利益が変わらないようにするため。金額はすべて税込。
-- 店長用キーだけが触れる。レジは店舗管理アプリの中にあるので同じキーでよい。
-- ========================================================================

create table if not exists store_sales (
  id         text primary key,                   -- 端末で作る。二度送っても増えない
  at         timestamptz not null default now(), -- 会計した時刻
  staff      text    not null default '',        -- 誰が売ったか
  guest      text    not null default '',        -- お客様の種類（設定で足した言葉がそのまま入る）
  pay        text    not null default 'cash',    -- cash（現金）／card（カード）／paypay（PayPay）
  subtotal   integer not null default 0,         -- 値引き前
  discount   integer not null default 0,         -- 値引き
  total      integer not null default 0,         -- 受け取った額（subtotal - discount）
  cost       integer not null default 0,         -- 売った時点の仕入れ値の合計
  qty        integer not null default 0,         -- 点数
  lines      jsonb   not null default '[]'::jsonb,
  note       text    not null default '',
  voided     boolean not null default false,     -- 打ち消した会計
  created_at timestamptz not null default now()
);
create index if not exists store_sales_at on store_sales (at);

-- あとから足した列。前に作ってあっても足りるようにしておく。
alter table store_sales add column if not exists guest text not null default '';
-- 会計にも来店と同じ区分を持たせる（west／asia／jp）。
-- そろえておかないと「欧米への販売力＝欧米の購入 ÷ 欧米の来店」が出せない。
alter table store_sales add column if not exists area text not null default '';

alter table store_sales enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：会計を記録する（まとめて送れる。つながらなかったぶんを後から流すため）
-- 新しく入った会計のぶんだけ、商品の在庫を減らす。
create or replace function sale_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_new int := 0; v_stock int := 0;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;

  with ins as (
    insert into store_sales (id, at, staff, guest, area, pay, subtotal, discount, total, cost, qty, lines, note)
    select x->>'id',
           coalesce(nullif(x->>'at','')::timestamptz, now()),
           btrim(coalesce(x->>'staff','')),
           btrim(coalesce(x->>'guest','')),
           btrim(coalesce(x->>'area','')),
           case when x->>'pay' in ('card','paypay') then x->>'pay' else 'cash' end,
           coalesce(nullif(x->>'subtotal','')::integer, 0),
           coalesce(nullif(x->>'discount','')::integer, 0),
           coalesce(nullif(x->>'total','')::integer, 0),
           coalesce(nullif(x->>'cost','')::integer, 0),
           coalesce(nullif(x->>'qty','')::integer, 0),
           case when jsonb_typeof(x->'lines') = 'array' then x->'lines' else '[]'::jsonb end,
           coalesce(x->>'note','')
      from jsonb_array_elements(p_rows) x
     where coalesce(x->>'id','') <> ''
    on conflict (id) do nothing          -- 同じ会計を二度送っても増えない
    returning id, lines
  ), sold as (
    select l->>'id' as item_id, sum(coalesce(nullif(l->>'qty','')::integer, 0)) as n
      from ins, jsonb_array_elements(ins.lines) l
     where coalesce(l->>'id','') <> ''
     group by 1
  ), upd as (
    -- 在庫を入れていない商品（stock が空）は、そのまま空にしておく
    update store_items i
       set stock = i.stock - s.n, updated_at = now()
      from sold s
     where i.id = s.item_id and i.stock is not null
    returning i.id
  )
  select (select count(*) from ins), (select count(*) from upd) into v_new, v_stock;

  return jsonb_build_object('ok', true, 'added', v_new, 'stock', v_stock);
end $$;

-- 店長：会計を受け取る（p_from / p_to は "2026-10-01" の形。両端を含む）
create or replace function sales_get(p_key text, p_from text default null, p_to text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb; v_from date; v_to date;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_from := case when coalesce(p_from,'') = '' then null else p_from::date end;
  v_to   := case when coalesce(p_to,'')   = '' then null else p_to::date   end;
  -- 日付は日本時間で見る（サーバーのUTCで切ると、夜の会計が前の日に入ってしまう）
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'staff', s.staff, 'guest', s.guest, 'area', s.area, 'pay', s.pay,
           'subtotal', s.subtotal, 'discount', s.discount, 'total', s.total,
           'cost', s.cost, 'qty', s.qty, 'lines', s.lines, 'note', s.note,
           'voided', s.voided,
           'day', to_char(s.at at time zone 'Asia/Tokyo','YYYY-MM-DD'),
           'at',  to_char(s.at at time zone 'Asia/Tokyo','YYYY-MM-DD HH24:MI')
         ) order by s.at desc), '[]'::jsonb)
    into v_items
    from store_sales s
   where (v_from is null or (s.at at time zone 'Asia/Tokyo')::date >= v_from)
     and (v_to   is null or (s.at at time zone 'Asia/Tokyo')::date <= v_to);
  return jsonb_build_object('ok', true, 'items', v_items);
end $$;

-- 店長：打ち間違えた会計を取り消す（在庫は戻す）
create or replace function sale_void(p_key text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lines jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  update store_sales set voided = true where id = p_id and voided = false
  returning lines into v_lines;
  if v_lines is null then raise exception 'bad_input'; end if;   -- もう無いか、取り消しずみ
  update store_items i
     set stock = i.stock + s.n, updated_at = now()
    from (select l->>'id' as item_id, sum(coalesce(nullif(l->>'qty','')::integer, 0)) as n
            from jsonb_array_elements(v_lines) l
           where coalesce(l->>'id','') <> ''
           group by 1) s
   where i.id = s.item_id and i.stock is not null;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function sale_put(text, jsonb)       to anon, authenticated;
grant execute on function sales_get(text, text, text) to anon, authenticated;
grant execute on function sale_void(text, text)       to anon, authenticated;

-- 店長：ちょっとした設定を置いておく（お客様の種類の一覧など）
-- 表は store_items のところで作った store_meta をそのまま使う。
create or replace function meta_get(p_key text, p_k text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select store_meta.v into v from store_meta where k = p_k;
  return jsonb_build_object('ok', true, 'v', coalesce(v, 'null'::jsonb));
end $$;

create or replace function meta_put(p_key text, p_k text, p_v jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if btrim(coalesce(p_k,'')) = '' then raise exception 'bad_input'; end if;
  insert into store_meta (k, v, updated_at) values (p_k, coalesce(p_v,'null'::jsonb), now())
  on conflict (k) do update set v = excluded.v, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

grant execute on function meta_get(text, text)        to anon, authenticated;
grant execute on function meta_put(text, text, jsonb) to anon, authenticated;

-- ========================================================================
-- 来店（紙で数えていたカウント）
-- 欧米／アジア／日本人 × 男／女／子供 の9つ。押すたびに1行入る。
-- 押した時刻と、そのときの担当を残すので、出勤した時間内の来店数が出せる。
-- 購入のほうは store_sales の会計件数をそのまま使う（別に数えない）。
-- ========================================================================

create table if not exists store_visits (
  id         text primary key,                   -- 端末で作る。二度送っても増えない
  at         timestamptz not null default now(), -- 押した時刻
  staff      text    not null default '',        -- そのときの担当
  area       text    not null default '',        -- west（欧米）／asia（アジア）／jp（日本人）
  kind       text    not null default '',        -- m（男）／f（女）／kid（子供）
  n          integer not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists store_visits_at on store_visits (at);

alter table store_visits enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：来店を記録する（まとめて送れる。つながらなかったぶんを後から流すため）
create or replace function visit_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_new int := 0;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  with ins as (
    insert into store_visits (id, at, staff, area, kind, n)
    select x->>'id',
           coalesce(nullif(x->>'at','')::timestamptz, now()),
           btrim(coalesce(x->>'staff','')),
           btrim(coalesce(x->>'area','')),
           btrim(coalesce(x->>'kind','')),
           greatest(1, coalesce(nullif(x->>'n','')::integer, 1))
      from jsonb_array_elements(p_rows) x
     where coalesce(x->>'id','') <> ''
       -- 締めた日ぶんは受け取らない（その日の数は確定している）
       and not exists (
         select 1 from store_day_close c
          where c.day = (coalesce(nullif(x->>'at','')::timestamptz, now())
                         at time zone 'Asia/Tokyo')::date)
    on conflict (id) do nothing
    returning id
  )
  select count(*) into v_new from ins;
  return jsonb_build_object('ok', true, 'added', v_new);
end $$;

-- 店長：押し間違えを1つ消す
create or replace function visit_del(p_key text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  delete from store_visits where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- 店長：来店を受け取る（日・時間帯・担当・区分でまとめて返す。1件ずつ返すと量が多いため）
create or replace function visits_get(p_key text, p_from text default null, p_to text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb; v_from date; v_to date;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_from := case when coalesce(p_from,'') = '' then null else p_from::date end;
  v_to   := case when coalesce(p_to,'')   = '' then null else p_to::date   end;
  select coalesce(jsonb_agg(jsonb_build_object(
           'day', t.d, 'hour', t.h, 'staff', t.st, 'area', t.a, 'kind', t.k, 'n', t.cnt
         )), '[]'::jsonb)
    into v_items
    from (
      select to_char(v.at at time zone 'Asia/Tokyo','YYYY-MM-DD') as d,
             extract(hour from v.at at time zone 'Asia/Tokyo')::int as h,
             v.staff as st, v.area as a, v.kind as k, sum(v.n)::int as cnt
        from store_visits v
       where (v_from is null or (v.at at time zone 'Asia/Tokyo')::date >= v_from)
         and (v_to   is null or (v.at at time zone 'Asia/Tokyo')::date <= v_to)
       group by 1,2,3,4,5
    ) t;
  return jsonb_build_object('ok', true, 'items', v_items);
end $$;

grant execute on function visit_put(text, jsonb)       to anon, authenticated;
grant execute on function visit_del(text, text)        to anon, authenticated;
grant execute on function visits_get(text, text, text) to anon, authenticated;

-- ========================================================================
-- 販売力（スタッフ用アプリのステータス）
-- 自分が担当になっていた時間の「来店」と「会計」を、日ごとに返す。
-- 個人用のリンク（自分だけの合言葉）でしか呼べない。ほかの人のぶんは出ない。
-- 金額は返さない（売上の総額はスタッフに見せない）。
-- ========================================================================

create or replace function me_power(p_code text, p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row store_staff%rowtype; v_who text; v_days jsonb;
        v_from date; v_to date;
begin
  select * into v_row from store_staff
   where tok <> '' and tok = btrim(coalesce(p_code,''));
  if not found then
    -- 個人用のリンクではない（昔の共通リンク）
    return jsonb_build_object('ok', true, 'personal', false, 'days', '[]'::jsonb);
  end if;
  v_who := coalesce(nullif(btrim(v_row.disp),''), v_row.name);
  v_from := case when coalesce(p_from,'') = '' then null else p_from::date end;
  v_to   := case when coalesce(p_to,'')   = '' then null else p_to::date   end;

  with v as (
    select to_char(at at time zone 'Asia/Tokyo','YYYY-MM-DD') as d, sum(n)::int as vis
      from store_visits
     where staff = v_who
       and (v_from is null or (at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (at at time zone 'Asia/Tokyo')::date <= v_to)
     group by 1
  ), s as (
    select to_char(at at time zone 'Asia/Tokyo','YYYY-MM-DD') as d,
           count(*)::int as buy, sum(qty)::int as qty
      from store_sales
     where staff = v_who and voided = false
       and (v_from is null or (at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (at at time zone 'Asia/Tokyo')::date <= v_to)
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'day', d, 'vis', coalesce(vis,0), 'buy', coalesce(buy,0), 'qty', coalesce(qty,0)
         ) order by d), '[]'::jsonb)
    into v_days
    from (select coalesce(v.d, s.d) as d, v.vis, s.buy, s.qty
            from v full outer join s on s.d = v.d) t;

  return jsonb_build_object('ok', true, 'personal', true, 'disp', v_who, 'days', v_days);
end $$;

grant execute on function me_power(text, text, text) to anon, authenticated;

-- ========================================================================
-- ランキング（スタッフ用アプリのステータス）
-- 全員ぶんの「来店・お買い上げ・点数・高単価の点数」を、区分ごとに返す。
-- 個人用のリンクでしか呼べない。金額はいっさい返さない（売上はスタッフに見せない）。
-- 順位のつけ方はアプリ側で決める（あとから変えやすいように）。
-- ========================================================================

create or replace function power_board(p_code text, p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_row store_staff%rowtype; v_me text; v_hi int; v_rows jsonb; v_cats jsonb;
        v_from date; v_to date;
begin
  select * into v_row from store_staff
   where tok <> '' and tok = btrim(coalesce(p_code,''));
  if not found then
    return jsonb_build_object('ok', true, 'personal', false, 'rows', '[]'::jsonb);
  end if;
  v_me := coalesce(nullif(btrim(v_row.disp),''), v_row.name);

  -- 高単価のライン（1点いくら以上を「高単価」と数えるか）。店長が設定で決める。
  select coalesce(nullif(v->>'hiprice','')::int, 3000) into v_hi from store_meta where k = 'reg';
  if v_hi is null then v_hi := 3000; end if;

  v_from := case when coalesce(p_from,'') = '' then null else p_from::date end;
  v_to   := case when coalesce(p_to,'')   = '' then null else p_to::date   end;

  with vis as (
    select staff, area, sum(n)::int as n
      from store_visits
     where (v_from is null or (at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (at at time zone 'Asia/Tokyo')::date <= v_to)
     group by 1,2
  ), sal as (
    select staff, area, count(*)::int as buy, coalesce(sum(qty),0)::int as qty
      from store_sales
     where voided = false
       and (v_from is null or (at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (at at time zone 'Asia/Tokyo')::date <= v_to)
     group by 1,2
  ), hi as (
    select s.staff, sum(coalesce(nullif(l->>'qty','')::int, 0))::int as hiqty
      from store_sales s, jsonb_array_elements(s.lines) l
     where s.voided = false
       and (v_from is null or (s.at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (s.at at time zone 'Asia/Tokyo')::date <= v_to)
       and coalesce(nullif(l->>'price','')::int, 0) >= v_hi
     group by 1
  ), cts as (
    -- カテゴリーごとの点数。会計の中身には種類が入っていないので、商品台帳とつないで数える
    select s.staff, coalesce(nullif(btrim(i.cat),''), 'その他') as cat,
           sum(coalesce(nullif(l->>'qty','')::int, 0))::int as q
      from store_sales s
           cross join lateral jsonb_array_elements(s.lines) l
           left join store_items i on i.id = l->>'id'
     where s.voided = false
       and (v_from is null or (s.at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (s.at at time zone 'Asia/Tokyo')::date <= v_to)
     group by 1,2
  ), lab as (
    -- 2026-12-13 竹本さんの指示：来店数は自己申告でウソがつけるので、
    -- 「働いた時間あたりに売った数」を1番のKPIにする。
    -- 働いた時間は人件費の記録（シフトから自動で入る）。本人には盛れない。
    -- 名前は人件費側が「名簿の名前」、レジ側が「表示名」なので、名簿でつなぎ直す。
    -- 日付は text のまま端をくらべる（おかしな値が1件でもあると
    --   ::date でこの関数ごと落ちるため。to_date は落ちない）
    select coalesce(nullif(btrim(st.disp),''), st.name, b.data->>'name') as staff,
           to_date(b.day, 'YYYY-MM-DD') as d,
           (split_part(b.data->>'start',':',1))::int*60
             + (split_part(b.data->>'start',':',2))::int as sm,
           (split_part(b.data->>'end',':',1))::int*60
             + (split_part(b.data->>'end',':',2))::int as em,
           -- 休憩の分（2026-12-13）。何時に休んだかは持っていないので、
           -- あとでコマごとに同じ割合で薄めて引く
           case when coalesce(b.data->>'rest','') ~ '^[0-9]+$'
                then (b.data->>'rest')::numeric else 0 end as rs
      from store_books b
      left join store_staff st on st.name = b.data->>'name'
     where b.kind = 'labor' and not b.deleted
       and b.day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and coalesce(b.data->>'start','') ~ '^[0-9]{1,2}:[0-9]{2}$'
       and coalesce(b.data->>'end','')   ~ '^[0-9]{1,2}:[0-9]{2}$'
       and (v_from is null or b.day >= to_char(v_from, 'YYYY-MM-DD'))
       and (v_to   is null or b.day <= to_char(v_to,   'YYYY-MM-DD'))
  ), slot as (
    -- 働いた時間を1時間ごとのコマに割る（9:10〜13:00 なら 9時に50分、10〜12時に60分ずつ…）
    -- 休憩があれば、その割合だけコマを薄める（実働ぶんだけ数える）
    select l.staff,
           (extract(dow from l.d)::int in (0,6)) as wk,   -- 土日かどうか
           g.h,
           greatest(0, least(l.em, (g.h+1)*60) - greatest(l.sm, g.h*60))::numeric
             * ((l.em - l.sm) - least(l.rs, (l.em - l.sm)))::numeric
             / nullif(l.em - l.sm, 0) as mins
      from lab l cross join generate_series(0,23) as g(h)
     where l.em > l.sm and coalesce(nullif(l.staff,''),'') <> ''
  ), slot2 as (
    select staff, wk, h, sum(mins) as mins from slot where mins > 0 group by 1,2,3
  ), salh as (
    select s.staff,
           (extract(dow from (s.at at time zone 'Asia/Tokyo'))::int in (0,6)) as wk,
           extract(hour from (s.at at time zone 'Asia/Tokyo'))::int as h,
           count(*)::numeric as buy, coalesce(sum(s.qty),0)::numeric as qty
      from store_sales s
     where s.voided = false
       and (v_from is null or (s.at at time zone 'Asia/Tokyo')::date >= v_from)
       and (v_to   is null or (s.at at time zone 'Asia/Tokyo')::date <= v_to)
     group by 1,2,3
  ), base as (
    -- その曜日区分・その時間帯に、お店ぜんぶで売れた数
    select wk, h, sum(qty) as qty, sum(buy) as buy from salh group by 1,2
  ), bhr as (
    -- 同じコマに、お店ぜんぶで何人時ぶん立っていたか
    select wk, h, sum(mins)/60.0 as hrs from slot2 group by 1,2
  ), rate as (
    -- お店の平均「1人時あたり何点・何件」。ひまな時間帯はここが小さくなる
    select b.wk, b.h,
           case when coalesce(hr.hrs,0) > 0 then b.qty/hr.hrs end as rq,
           case when coalesce(hr.hrs,0) > 0 then b.buy/hr.hrs end as rb
      from base b left join bhr hr on hr.wk = b.wk and hr.h = b.h
  ), ex as (
    -- その人が立っていたコマで、お店の平均どおりなら何点・何件売れたはずか
    select s.staff,
           round(sum(s.mins))::int as mins,
           sum(s.mins/60.0 * coalesce(r.rq,0)) as exq,
           sum(s.mins/60.0 * coalesce(r.rb,0)) as exb
      from slot2 s left join rate r on r.wk = s.wk and r.h = s.h
     group by 1
  ), who as (
    select staff from vis union select staff from sal union select staff from ex
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', w.staff,
           'vis',   coalesce((select sum(n)   from vis v where v.staff = w.staff), 0),
           'buy',   coalesce((select sum(buy) from sal a where a.staff = w.staff), 0),
           'qty',   coalesce((select sum(qty) from sal a where a.staff = w.staff), 0),
           'hiqty', coalesce((select hiqty from hi h where h.staff = w.staff), 0),
           'visA', jsonb_build_object(
             'west', coalesce((select n from vis v where v.staff=w.staff and v.area='west'), 0),
             'asia', coalesce((select n from vis v where v.staff=w.staff and v.area='asia'), 0),
             'jp',   coalesce((select n from vis v where v.staff=w.staff and v.area='jp'),   0)),
           'buyA', jsonb_build_object(
             'west', coalesce((select buy from sal a where a.staff=w.staff and a.area='west'), 0),
             'asia', coalesce((select buy from sal a where a.staff=w.staff and a.area='asia'), 0),
             'jp',   coalesce((select buy from sal a where a.staff=w.staff and a.area='jp'),   0)),
           'cats', coalesce((select jsonb_object_agg(c.cat, c.q) from cts c where c.staff = w.staff),
                            '{}'::jsonb),
           -- min  … 働いた分数   exq/exb … お店の平均どおりなら売れたはずの点数・件数
           'min',  coalesce((select mins from ex e where e.staff = w.staff), 0),
           'exq',  round(coalesce((select exq from ex e where e.staff = w.staff), 0)::numeric, 2),
           'exb',  round(coalesce((select exb from ex e where e.staff = w.staff), 0)::numeric, 2)
         ) order by w.staff), '[]'::jsonb)
    into v_rows
    from who w
   where coalesce(w.staff,'') <> '';

  -- お店で使っている商品の種類の一覧（「商品のはば」を出すのに使う）
  select coalesce(v, '[]'::jsonb) into v_cats from store_meta where k = 'cats';
  if v_cats is null or jsonb_typeof(v_cats) <> 'array' then v_cats := '[]'::jsonb; end if;

  return jsonb_build_object('ok', true, 'personal', true, 'me', v_me, 'hi', v_hi,
                            'allcats', v_cats, 'rows', v_rows);
end $$;

grant execute on function power_board(text, text, text) to anon, authenticated;

-- 店長：来店を1つ減らす（押し間違えの直し）
-- その日・その区分の、いちばん新しい1件を消す。
-- 「ひとつ戻す」と違って、ほかの端末で押したぶんや、あとから気づいたぶんも直せる。
create or replace function visit_minus(p_key text, p_day text, p_area text, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id text;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if coalesce(p_day,'') = '' then raise exception 'bad_input'; end if;
  if exists (select 1 from store_day_close c where c.day = p_day::date) then
    raise exception 'closed';          -- 締めた日は直せない（締めを戻してから）
  end if;
  select id into v_id from store_visits
   where (at at time zone 'Asia/Tokyo')::date = p_day::date
     and area = btrim(coalesce(p_area,''))
     and kind = btrim(coalesce(p_kind,''))
   order by at desc
   limit 1;
  if v_id is null then
    return jsonb_build_object('ok', true, 'removed', 0);   -- もう無い
  end if;
  delete from store_visits where id = v_id;
  return jsonb_build_object('ok', true, 'removed', 1);
end $$;

grant execute on function visit_minus(text, text, text, text) to anon, authenticated;

-- ========================================================================
-- 来店の締め（18時でその日の数を確定する）
-- 締めた日は、もう足したり減らしたりできない。
-- 締めたときの人数も残すので、あとから見ても「その日の数」が動かない。
-- ========================================================================

create table if not exists store_day_close (
  day       date primary key,
  visits    integer not null default 0,
  closed_at timestamptz not null default now()
);

alter table store_day_close enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 1日ぶんを締める（中で使う。人数を数えて記録する）
create or replace function day_close_one(p_day date)
returns void language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  select coalesce(sum(n),0)::int into v_n from store_visits
   where (at at time zone 'Asia/Tokyo')::date = p_day;
  insert into store_day_close (day, visits, closed_at) values (p_day, v_n, now())
  on conflict (day) do nothing;      -- 一度締めた日は、締め直さない
end $$;

-- 店長：締めるべき日を締める
--   ・今日より前で、まだ締めていない日（来店のある日）は、まとめて締める
--   ・p_close_today が true なら、今日も締める（18時を過ぎたら呼ぶ）
create or replace function day_close(p_key text, p_today text, p_close_today boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_today date; v_d date; v_closed boolean; v_n int;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  v_today := coalesce(nullif(p_today,'')::date, (now() at time zone 'Asia/Tokyo')::date);

  for v_d in
    select distinct (at at time zone 'Asia/Tokyo')::date as d
      from store_visits
     where (at at time zone 'Asia/Tokyo')::date < v_today
  loop
    if not exists (select 1 from store_day_close c where c.day = v_d) then
      perform day_close_one(v_d);
    end if;
  end loop;

  if coalesce(p_close_today,false) then
    perform day_close_one(v_today);
  end if;

  select exists (select 1 from store_day_close c where c.day = v_today) into v_closed;
  select visits into v_n from store_day_close where day = v_today;
  return jsonb_build_object('ok', true, 'closed', v_closed, 'visits', coalesce(v_n,0));
end $$;

-- 店長：締めを戻す（あとから直したいときだけ）
create or replace function day_open(p_key text, p_day text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  delete from store_day_close where day = p_day::date;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function day_close(text, text, boolean) to anon, authenticated;
grant execute on function day_open(text, text)           to anon, authenticated;


-- ========================================================================
-- 経費のレシート写真（2026-12-02）
-- 写真はアプリで小さくして（1枚 約150KB）、文字（base64）にしてこの表に入れる。
-- id は経費の id と同じ。1つの経費に写真1枚。
-- 店長用キーが要る関数だけを通すので、スタッフのURLからは見えない。
-- 保存期間（決算の年度が終わってから7年など）を過ぎたら、アプリが知らせて、
-- まとめて保存したあとに photo_del_range で消す。勝手には消さない。
-- ========================================================================

create table if not exists store_photos (
  id         text primary key,
  day        text    not null default '',        -- 経費の日付 YYYY-MM-DD
  mime       text    not null default 'image/jpeg',
  data       text    not null default '',        -- 写真（base64）
  bytes      int     not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists store_photos_day on store_photos (day);

alter table store_photos enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 写真を入れる（同じ id なら入れ替える）
create or replace function photo_put(p_key text, p_id text, p_day text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if btrim(coalesce(p_id,'')) = '' or coalesce(p_data,'') = '' then raise exception 'bad_input'; end if;
  if length(p_data) > 4000000 then raise exception 'bad_input'; end if;   -- 3MBより大きい写真は入れない
  insert into store_photos (id, day, data, bytes, updated_at)
  values (p_id, coalesce(p_day,''), p_data, (length(p_data) * 3 / 4)::int, now())
  on conflict (id) do update
    set day = excluded.day, data = excluded.data, bytes = excluded.bytes, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 写真を1枚見る
create or replace function photo_get(p_key text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select id, day, mime, data into r from store_photos where id = p_id;
  if not found then return jsonb_build_object('ok', true, 'data', null); end if;
  return jsonb_build_object('ok', true, 'id', r.id, 'day', r.day, 'mime', r.mime, 'data', r.data);
end $$;

-- 写真を1枚消す（経費を消したとき）
create or replace function photo_del(p_key text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  delete from store_photos where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- 月ごとの枚数と大きさ（写真そのものは返さない）
create or replace function photo_stats(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('ym', ym, 'n', n, 'bytes', b) order by ym), '[]'::jsonb)
    into v
    from (select left(day, 7) as ym, count(*)::int as n, coalesce(sum(bytes),0)::bigint as b
            from store_photos group by 1) t;
  return jsonb_build_object('ok', true, 'items', v);
end $$;

-- 期間の写真を少しずつ受け取る（まとめて保存するとき）。p_after より後の id から20枚
create or replace function photo_page(p_key text, p_from text, p_to text, p_after text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'day', day, 'mime', mime, 'data', data) order by id), '[]'::jsonb)
    into v
    from (select id, day, mime, data from store_photos
           where day >= coalesce(p_from,'') and day <= coalesce(p_to,'')
             and id > coalesce(p_after,'')
           order by id limit 20) t;
  return jsonb_build_object('ok', true, 'items', v);
end $$;

-- 期間の写真をまとめて消す（保存期間を過ぎたもの）
create or replace function photo_del_range(p_key text, p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if coalesce(p_from,'') = '' or coalesce(p_to,'') = '' then raise exception 'bad_input'; end if;
  delete from store_photos where day >= p_from and day <= p_to;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'n', v_n);
end $$;

grant execute on function photo_put(text, text, text, text)       to anon, authenticated;
grant execute on function photo_get(text, text)                   to anon, authenticated;
grant execute on function photo_del(text, text)                   to anon, authenticated;
grant execute on function photo_stats(text)                       to anon, authenticated;
grant execute on function photo_page(text, text, text, text)      to anon, authenticated;
grant execute on function photo_del_range(text, text, text)       to anon, authenticated;


-- ========================================================================
-- 給与明細（2026-12-10）
-- 店長が月ごとに作って「スタッフに渡す」と、その人の個人用リンクでだけ見られる。
-- 人は個人用の合言葉（store_staff.tok）で決める。名前を直しても明細はついてくる。
-- みんな共通の合言葉では見られない（誰の明細か決まらないため）。
-- 名簿から外した人（やめた人）も、リンクがあれば自分の明細は見られる。
--
-- 明細をデータで渡すには、先に本人の承諾が要る（所得税法231条）。
-- 承諾した／紙を希望した日時は store_payslip_ok に残る（history に全部）。
-- 承諾していない人には明細の中身を返さない（届いている件数だけ返す）。
-- ========================================================================

create table if not exists store_payslips (
  id         text primary key,
  tok        text not null,
  month      text not null,                        -- 2026-12
  name       text not null default '',
  data       jsonb not null default '{}'::jsonb,    -- 明細の中身（アプリが作る）
  published  boolean not null default false,       -- スタッフに渡したか
  deleted    boolean not null default false,
  pub_at     timestamptz,                          -- はじめて渡した日時
  seen_at    timestamptz,                          -- 本人がはじめて開いた日時
  updated_at timestamptz not null default now()
);
create index if not exists store_payslips_tok on store_payslips (tok, month);
alter table store_payslips enable row level security;

create table if not exists store_payslip_ok (
  tok     text primary key,
  name    text not null default '',
  ok      boolean not null default true,           -- false ＝ 紙で受け取りたい
  at      timestamptz not null default now(),
  history jsonb not null default '[]'::jsonb       -- [{ok, at}] 変えた記録
);
alter table store_payslip_ok enable row level security;
-- どちらもポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 店長：明細を出す・直す・消す（id ごと。ここに無いものはそのまま）
create or replace function payslip_put(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  insert into store_payslips (id, tok, month, name, data, published, deleted, pub_at, updated_at)
  select x->>'id', x->>'tok', x->>'month', coalesce(x->>'name',''),
         coalesce(x->'data','{}'::jsonb),
         coalesce((x->>'published')::boolean, false),
         coalesce((x->>'deleted')::boolean, false),
         case when coalesce((x->>'published')::boolean, false) then now() end,
         now()
    from jsonb_array_elements(p_rows) x
   where coalesce(x->>'id','') <> '' and coalesce(x->>'tok','') <> ''
     and coalesce(x->>'month','') ~ '^[0-9]{4}-[0-9]{2}$'
  on conflict (id) do update
    set tok = excluded.tok, month = excluded.month, name = excluded.name,
        data = excluded.data, published = excluded.published, deleted = excluded.deleted,
        pub_at = case when excluded.published then coalesce(store_payslips.pub_at, now())
                      else store_payslips.pub_at end,
        updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- 店長：その月の明細と、みんなの受け取り方
create or replace function payslip_list(p_key text, p_month text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  return jsonb_build_object('ok', true,
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'tok', p.tok, 'month', p.month, 'name', p.name, 'data', p.data,
        'published', p.published, 'pub_at', p.pub_at, 'seen_at', p.seen_at,
        'updated_at', p.updated_at) order by p.name)
      from store_payslips p
     where not p.deleted and (coalesce(p_month,'') = '' or p.month = p_month)), '[]'::jsonb),
    'agree', coalesce((select jsonb_agg(jsonb_build_object(
        'tok', a.tok, 'name', a.name, 'ok', a.ok, 'at', a.at))
      from store_payslip_ok a), '[]'::jsonb));
end $$;

-- スタッフ：自分の明細（渡されたものだけ）。承諾していなければ件数だけ
create or replace function payslip_mine(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_tok text := btrim(coalesce(p_code,''));
  v_ok  store_payslip_ok%rowtype;
  v_has boolean;
begin
  if length(v_tok) < 8 then raise exception 'bad_code'; end if;
  if not exists (select 1 from store_staff where tok = v_tok)
     and not exists (select 1 from store_payslips where tok = v_tok) then
    -- 個人用のリンクではない（昔の共通リンク）か、知らない合言葉
    return jsonb_build_object('ok', true, 'personal', false);
  end if;
  select * into v_ok from store_payslip_ok where tok = v_tok;
  v_has := found;
  return jsonb_build_object('ok', true, 'personal', true,
    'agree', case when v_has then jsonb_build_object('ok', v_ok.ok, 'at', v_ok.at) end,
    'count', (select count(*) from store_payslips
               where tok = v_tok and published and not deleted),
    'rows', case when v_has and v_ok.ok then coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'month', p.month, 'name', p.name, 'data', p.data,
        'pub_at', p.pub_at, 'updated_at', p.updated_at) order by p.month desc)
      from store_payslips p
     where p.tok = v_tok and p.published and not p.deleted), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;

-- スタッフ：アプリで受け取る（p_ok=true）／紙で受け取りたい（false）
create or replace function payslip_agree(p_code text, p_ok boolean, p_name text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_tok text := btrim(coalesce(p_code,''));
begin
  if length(v_tok) < 8 or not exists (select 1 from store_staff where tok = v_tok) then
    raise exception 'bad_code';
  end if;
  insert into store_payslip_ok (tok, name, ok, at, history)
  values (v_tok, coalesce(p_name,''), coalesce(p_ok,false), now(),
          jsonb_build_array(jsonb_build_object('ok', coalesce(p_ok,false), 'at', now())))
  on conflict (tok) do update
    set name = excluded.name, ok = excluded.ok, at = now(),
        history = store_payslip_ok.history || excluded.history;
  return jsonb_build_object('ok', true, 'agree', coalesce(p_ok,false));
end $$;

-- スタッフ：開いた印（店長の画面に「見た」と出す）
create or replace function payslip_seen(p_code text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update store_payslips set seen_at = now()
   where id = p_id and tok = btrim(coalesce(p_code,'')) and length(tok) >= 8
     and published and seen_at is null;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function payslip_put(text, jsonb)               to anon, authenticated;
grant execute on function payslip_list(text, text)               to anon, authenticated;
grant execute on function payslip_mine(text)                     to anon, authenticated;
grant execute on function payslip_agree(text, boolean, text)     to anon, authenticated;
grant execute on function payslip_seen(text, text)               to anon, authenticated;


-- ========================================================================
-- 棚卸し（2026-12-11 竹本さんの指示：スタッフの携帯から・3人同時・すぐ在庫へ）
--
-- これまでは店の iPad だけで、店長用キーで meta_get / meta_put を
-- 読み書きしていた。スタッフの携帯（個人用リンク）からも打てるように、
-- 合言葉（tok）で通る関数を用意する。
--   ・スタッフには 仕入れ値 も 帳簿の在庫数 も返さない（番号・名前・カテゴリーだけ）
--   ・数えた数は、この関数の中で「その場で在庫に書き込む」（竹本さんの指示）
--     営業中に数えるので、数えた瞬間の棚の数＝在庫。あとで売れたぶんは
--     レジが引くので、そのまま合い続ける
--   ・3人が同時に送っても消えないように、月の記録を行ごと取り置いて（for update）
--     サーバーの中で混ぜる。同じ商品は at が新しいほうが勝つ
--   ・同じ数を2回送っても在庫は1回しか動かない（at が新しくないものは何もしない）
--
-- 月の記録 store_meta の "tana:2026-12"
--   { v:1, c:{ 商品id:{n,by,at,bk,d,ap} }, re:{ 商品id:{on,at} } }
--     n … 数えた数（null は消した）   by … 数えた人   at … 打った時刻（ミリ秒）
--     bk … 書きかえる前の在庫        d  … 帳簿とのズレの合計（数え直しても足していく）
--     ap … 在庫に入れた印
-- ========================================================================

-- スタッフ：数えるための商品リスト（仕入れ値・在庫数は返さない）
create or replace function tana_items(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_items jsonb; v_cats jsonb;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'no', i.no, 'name', i.name, 'cat', i.cat) order by i.no, i.name), '[]'::jsonb)
    into v_items from store_items i where not i.deleted;
  select v into v_cats from store_meta where k = 'cats';
  return jsonb_build_object('ok', true, 'items', v_items, 'cats', coalesce(v_cats, '[]'::jsonb));
end $$;

-- スタッフ・店長：その月の棚卸しの記録を受け取る
create or replace function tana_get(p_code text, p_ym text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  if coalesce(p_ym,'') !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  select store_meta.v into v from store_meta where k = 'tana:' || p_ym;
  return jsonb_build_object('ok', true, 'v', coalesce(v, 'null'::jsonb));
end $$;

-- スタッフ・店長：数えた数を送る。そのまま在庫に入れて、混ぜた記録を返す
--   p_rows = [{id, n（null で消す）, by, at}]
create or replace function tana_count(p_code text, p_ym text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_k text; v_doc jsonb; v_c jsonb; v_x jsonb; v_cur jsonb;
  v_id text; v_at bigint; v_n int; v_bk int; v_by text; v_d int; v_hit int := 0;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  if coalesce(p_ym,'') !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  v_k := 'tana:' || p_ym;

  -- 3台から同時に送られても消えないように、この月の行を取り置いてから混ぜる
  insert into store_meta (k, v) values (v_k, jsonb_build_object('v', 1, 'c', '{}'::jsonb, 're', '{}'::jsonb))
    on conflict (k) do nothing;
  select store_meta.v into v_doc from store_meta where k = v_k for update;
  if v_doc is null or jsonb_typeof(v_doc) <> 'object' then v_doc := jsonb_build_object('v', 1); end if;
  v_c := v_doc->'c';
  if v_c is null or jsonb_typeof(v_c) <> 'object' then v_c := '{}'::jsonb; end if;

  for v_x in select e.value from jsonb_array_elements(p_rows) e loop
    v_id := coalesce(v_x->>'id', '');
    v_at := coalesce((v_x->>'at')::bigint, 0);
    if v_id = '' or v_at <= 0 then continue; end if;
    v_cur := v_c->v_id;
    -- 古いもの・送り直しは何もしない（在庫を二度動かさないため）
    if v_cur is not null and coalesce((v_cur->>'at')::bigint, 0) >= v_at then continue; end if;
    v_by := left(btrim(coalesce(v_x->>'by', '')), 30);
    v_d  := coalesce((v_cur->>'d')::int, 0);

    if v_x->>'n' is null then
      -- 打った数を消した（在庫はさわらない）
      v_c := v_c || jsonb_build_object(v_id,
        jsonb_build_object('n', null, 'by', v_by, 'at', v_at, 'd', v_d));
      v_hit := v_hit + 1;
      continue;
    end if;

    v_n := greatest(0, least(99999, floor((v_x->>'n')::numeric)::int));
    select i.stock into v_bk from store_items i where i.id = v_id and not i.deleted;
    if not found then continue; end if;
    -- 数えた今の棚の数が本当の在庫。そのまま書きかえる
    update store_items set stock = v_n, updated_at = now() where id = v_id;
    v_c := v_c || jsonb_build_object(v_id, jsonb_build_object(
      'n', v_n, 'by', v_by, 'at', v_at, 'bk', v_bk,
      'd', v_d + (v_n - coalesce(v_bk, v_n)), 'ap', true));
    v_hit := v_hit + 1;
  end loop;

  if v_hit > 0 then
    v_doc := (v_doc || jsonb_build_object('v', 1)) || jsonb_build_object('c', v_c);
    update store_meta set v = v_doc, updated_at = now() where k = v_k;
  end if;
  return jsonb_build_object('ok', true, 'n', v_hit, 'v', v_doc);
end $$;

-- 店長：数え直しを頼む・取り消す（数えた数とぶつからないように、同じ行の中で直す）
create or replace function tana_recount(p_key text, p_ym text, p_ids jsonb, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_k text; v_doc jsonb; v_re jsonb; v_id text; v_at bigint;
begin
  if not admin_ok(p_key) then raise exception 'bad_key'; end if;
  if coalesce(p_ym,'') !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  if p_ids is null or jsonb_typeof(p_ids) <> 'array' then raise exception 'bad_input'; end if;
  v_k := 'tana:' || p_ym;
  v_at := (extract(epoch from now()) * 1000)::bigint;

  insert into store_meta (k, v) values (v_k, jsonb_build_object('v', 1, 'c', '{}'::jsonb, 're', '{}'::jsonb))
    on conflict (k) do nothing;
  select store_meta.v into v_doc from store_meta where k = v_k for update;
  if v_doc is null or jsonb_typeof(v_doc) <> 'object' then v_doc := jsonb_build_object('v', 1); end if;
  v_re := v_doc->'re';
  if v_re is null or jsonb_typeof(v_re) <> 'object' then v_re := '{}'::jsonb; end if;

  for v_id in select e.value #>> '{}' from jsonb_array_elements(p_ids) e loop
    if coalesce(v_id,'') = '' then continue; end if;
    v_re := v_re || jsonb_build_object(v_id, jsonb_build_object('on', coalesce(p_on, true), 'at', v_at));
  end loop;

  v_doc := (v_doc || jsonb_build_object('v', 1)) || jsonb_build_object('re', v_re);
  update store_meta set v = v_doc, updated_at = now() where k = v_k;
  return jsonb_build_object('ok', true, 'v', v_doc);
end $$;

grant execute on function tana_items(text)                      to anon, authenticated;
grant execute on function tana_get(text, text)                  to anon, authenticated;
grant execute on function tana_count(text, text, jsonb)         to anon, authenticated;
grant execute on function tana_recount(text, text, jsonb, boolean) to anon, authenticated;


-- ========================================================================
-- 店内の図面と、商品の棚（2026-12-31 竹本さんの指示：図面をタップすると、そこの在庫が見える）
--
-- store_meta の
--   "map" … 図面。{ v:1, at, p:[{i:棚のid, k:番号, c:ひとこと, t:"u"売り場／"s"ストック／"o"図だけ, x,y,w,h, tri}] }
--           直すのは店長だけ（meta_put）。無ければアプリの中の、はじめの図面を使う
--   "loc" … 商品の棚。{ v:1, m:{ 商品id:[棚のid, …] } }
-- 月の棚卸し "tana:2026-12" には、棚ごとの数 s を足した
--   s:{ 商品id:{ 棚のid:{n,by,at,u,b,j} } }
--     u … 売り場か   b … 数えたときの帳簿の在庫   j … 数えたあとに売れたぶん（マイナス）
-- ========================================================================

-- スタッフ・店長：図面と、商品の棚を受け取る
create or replace function map_get(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_map jsonb; v_loc jsonb;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  select v into v_map from store_meta where k = 'map';
  select v into v_loc from store_meta where k = 'loc';
  return jsonb_build_object('ok', true, 'map', coalesce(v_map, 'null'::jsonb), 'loc', coalesce(v_loc, 'null'::jsonb));
end $$;

-- スタッフ・店長：商品を棚に入れる・外す。p_rows = [{id:商品, l:棚, on:true/false}]
--   何台から同時に送っても消えないように、行を取り置いてから混ぜる。同じものを2回送っても同じ
create or replace function loc_put(p_code text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_doc jsonb; v_m jsonb; v_x jsonb; v_id text; v_l text; v_a jsonb;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 4000 then raise exception 'bad_input'; end if;
  insert into store_meta (k, v) values ('loc', jsonb_build_object('v', 1, 'm', '{}'::jsonb)) on conflict (k) do nothing;
  select store_meta.v into v_doc from store_meta where k = 'loc' for update;
  if v_doc is null or jsonb_typeof(v_doc) <> 'object' then v_doc := jsonb_build_object('v', 1); end if;
  v_m := v_doc->'m';
  if v_m is null or jsonb_typeof(v_m) <> 'object' then v_m := '{}'::jsonb; end if;

  for v_x in select e.value from jsonb_array_elements(p_rows) e loop
    v_id := coalesce(v_x->>'id', ''); v_l := coalesce(v_x->>'l', '');
    if v_id = '' or v_l = '' or length(v_l) > 40 then continue; end if;
    v_a := v_m->v_id;
    if v_a is null or jsonb_typeof(v_a) <> 'array' then v_a := '[]'::jsonb; end if;
    v_a := v_a - v_l;
    if coalesce((v_x->>'on')::boolean, false)
       and exists (select 1 from store_items i where i.id = v_id and not i.deleted) then
      v_a := v_a || to_jsonb(v_l);
    end if;
    if jsonb_array_length(v_a) = 0 then v_m := v_m - v_id;
    else v_m := v_m || jsonb_build_object(v_id, v_a); end if;
  end loop;

  v_doc := jsonb_build_object('v', 1, 'm', v_m);
  update store_meta set v = v_doc, updated_at = now() where k = 'loc';
  return jsonb_build_object('ok', true, 'loc', v_doc);
end $$;

-- スタッフ・店長：棚ごとに数えた数を送る。p_rows = [{id, l:棚, n（null で消す）, by, at, u:売り場か}]
--   その商品の棚をぜんぶ数えおわったときに、足した数を在庫に入れる。途中では在庫をさわらない。
--   ・売り場を数えてからストックを数えるまでに売れたぶんは、引いてから入れる
--   ・あとから合計で打ち直された（tana_count）・店長が数え直しを頼んだときは、
--     それより前の棚の数は使わない
create or replace function tana_shelf(p_code text, p_ym text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_k text; v_doc jsonb; v_c jsonb; v_s jsonb; v_m jsonb; v_x jsonb; v_e jsonb; v_o jsonb; v_cur jsonb; v_a jsonb; v_st jsonb := '{}'::jsonb;
  v_id text; v_l text; v_q text; v_by text; v_dk text; v_at bigint; v_min bigint; v_dat bigint;
  v_n int; v_bk int; v_sum int; v_base int; v_adj int; v_t int; v_all boolean; v_hit int := 0;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  if coalesce(p_ym,'') !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'bad_input'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 4000 then raise exception 'bad_input'; end if;
  v_k := 'tana:' || p_ym;
  insert into store_meta (k, v) values (v_k, jsonb_build_object('v', 1, 'c', '{}'::jsonb, 're', '{}'::jsonb))
    on conflict (k) do nothing;
  select store_meta.v into v_doc from store_meta where k = v_k for update;
  if v_doc is null or jsonb_typeof(v_doc) <> 'object' then v_doc := jsonb_build_object('v', 1); end if;
  v_c := v_doc->'c'; if v_c is null or jsonb_typeof(v_c) <> 'object' then v_c := '{}'::jsonb; end if;
  v_s := v_doc->'s'; if v_s is null or jsonb_typeof(v_s) <> 'object' then v_s := '{}'::jsonb; end if;
  select store_meta.v->'m' into v_m from store_meta where k = 'loc';

  for v_x in select e.value from jsonb_array_elements(p_rows) e loop
    v_id := coalesce(v_x->>'id', ''); v_l := coalesce(v_x->>'l', '');
    v_at := coalesce((v_x->>'at')::bigint, 0);
    if v_id = '' or v_l = '' or length(v_l) > 40 or v_at <= 0 then continue; end if;
    v_e := coalesce(v_s->v_id, '{}'::jsonb);
    if coalesce((v_e->v_l->>'at')::bigint, 0) >= v_at then continue; end if;   -- 送り直しは何もしない
    select i.stock into v_bk from store_items i where i.id = v_id and not i.deleted for update;
    if not found then continue; end if;
    v_by := left(btrim(coalesce(v_x->>'by', '')), 30);
    v_n  := case when v_x->>'n' is null then null
                 else greatest(0, least(99999, floor((v_x->>'n')::numeric)::int)) end;
    v_e := v_e || jsonb_build_object(v_l, jsonb_build_object('n', v_n, 'by', v_by, 'at', v_at,
             'u', coalesce((v_x->>'u')::boolean, false), 'b', v_bk, 'j', 0));
    v_s := v_s || jsonb_build_object(v_id, v_e);
    v_hit := v_hit + 1;
    if v_n is null then continue; end if;

    -- これより前の棚の数は使わない
    v_cur := v_c->v_id; v_min := 0;
    if v_cur is not null and not coalesce((v_cur->>'sh')::boolean, false) then v_min := coalesce((v_cur->>'at')::bigint, 0); end if;
    if coalesce((v_doc->'re'->v_id->>'on')::boolean, false) then
      v_min := greatest(v_min, coalesce((v_doc->'re'->v_id->>'at')::bigint, 0));
    end if;

    v_a := coalesce(v_m->v_id, '[]'::jsonb);
    if not (v_a ? v_l) then v_a := v_a || to_jsonb(v_l); end if;
    v_all := true; v_sum := 0; v_dk := null; v_dat := 0;
    for v_q in select e.value from jsonb_array_elements_text(v_a) e loop
      v_o := v_e->v_q;
      if v_o is null or v_o->>'n' is null or (v_o->>'at')::bigint < v_min then v_all := false; exit; end if;
      v_sum := v_sum + (v_o->>'n')::int + coalesce((v_o->>'j')::int, 0);
      -- 売れるのは売り場から。いちばんあとに数えた売り場を基準にする
      if (v_o->>'u')::boolean and (v_o->>'at')::bigint > v_dat then v_dk := v_q; v_dat := (v_o->>'at')::bigint; end if;
    end loop;
    if not v_all then continue; end if;

    v_adj := 0;
    if v_dk is not null then
      v_base := (v_e->v_dk->>'b')::int;
      if v_base is not null and v_bk is not null then v_adj := least(0, v_bk - v_base); end if;
    end if;
    v_t := greatest(0, v_sum + v_adj);
    update store_items set stock = v_t, updated_at = now() where id = v_id;
    -- 帳簿が変わったので、どの棚の基準も新しい数に合わせておく
    for v_q in select e.value from jsonb_array_elements_text(v_a) e loop
      v_o := v_e->v_q || jsonb_build_object('b', v_t);
      if v_q = v_dk then v_o := v_o || jsonb_build_object('j', coalesce((v_o->>'j')::int, 0) + v_adj); end if;
      v_e := v_e || jsonb_build_object(v_q, v_o);
    end loop;
    v_s := v_s || jsonb_build_object(v_id, v_e);
    v_c := v_c || jsonb_build_object(v_id, jsonb_build_object(
      'n', v_t, 'by', v_by, 'at', greatest(v_at, coalesce((v_cur->>'at')::bigint, 0) + 1), 'bk', v_bk,
      'd', coalesce((v_cur->>'d')::int, 0) + (v_t - coalesce(v_bk, v_t)), 'ap', true, 'sh', true));
    v_st := v_st || jsonb_build_object(v_id, v_t);
  end loop;

  if v_hit > 0 then
    v_doc := (v_doc || jsonb_build_object('v', 1)) || jsonb_build_object('c', v_c, 's', v_s);
    update store_meta set v = v_doc, updated_at = now() where k = v_k;
  end if;
  return jsonb_build_object('ok', true, 'n', v_hit, 'st', v_st, 'v', v_doc);
end $$;

grant execute on function map_get(text)                  to anon, authenticated;
grant execute on function loc_put(text, jsonb)           to anon, authenticated;
grant execute on function tana_shelf(text, text, jsonb)  to anon, authenticated;


-- ========================================================================
-- 伝言板（2026-12-21 竹本さんの指示：出勤した人が、次に入る人たちへ伝言を残す）
--
-- ご意見箱（スタッフ→店長だけ）とは別のもの。こちらは全員が読めて、全員が書ける。
--   ・スタッフの携帯は個人用の合言葉で通す。名前は名簿から引くので、なりすませない
--   ・店の iPad は店長用キーで通す。iPad はみんなで使うので、名前は画面で選んでもらう
--   ・7日たつと出なくなる。「大事」を付けたものは消すまで残る
--   ・消せるのは書いた本人と店長（店の iPad）
--   ・だれが読んだかの名前は、店の iPad と、書いた本人にだけ返す（ほかの人には人数だけ）
-- seen … { 名簿の名前: {n:表示の名前, at:時刻} }
-- ========================================================================
create table if not exists store_dengon (
  id         text primary key,
  by_key     text not null default '',      -- 名簿の名前（空白なし）。本人かどうかはこれで見る
  by_name    text not null default '',      -- 表示の名前
  body       text not null default '',
  urgent     boolean not null default false,
  seen       jsonb not null default '{}'::jsonb,
  deleted    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists store_dengon_at on store_dengon (created_at);
alter table store_dengon enable row level security;
-- ポリシーは作らない ＝ 表への直接の読み書きは全部拒否される。

-- 伝言に付けた写真（2026-12-24）。1つの伝言に4枚まで。アプリで小さくしてから入れる（1枚 約200KB）
create table if not exists store_den_photos (
  den_id     text not null,
  idx        int  not null,
  by_key     text not null default '',
  data       text not null default '',
  created_at timestamptz not null default now(),
  primary key (den_id, idx)
);
alter table store_den_photos enable row level security;

-- だれが使っているか（中の関数からだけ呼ぶ）
--   個人用の合言葉 … 名簿から本人を引く。p_name は見ない
--   共通の合言葉・店長用キー … 画面で選んだ名前を使う
create or replace function den_who(p_code text, p_name text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_row store_staff%rowtype; v_n text := left(btrim(coalesce(p_name,'')), 30); v_k text; v_admin boolean;
begin
  select * into v_row from store_staff where tok <> '' and tok = btrim(coalesce(p_code,'')) limit 1;
  if found then
    return jsonb_build_object('k', v_row.name, 'n', coalesce(nullif(v_row.disp,''), v_row.name), 'admin', false);
  end if;
  v_admin := admin_ok(p_code);
  if not v_admin and not code_ok(p_code) then raise exception 'bad_code'; end if;
  v_k := replace(regexp_replace(v_n, '\s', '', 'g'), '　', '');
  select * into v_row from store_staff
   where v_n <> '' and (name = v_k or disp = v_n) order by (name = v_k) desc limit 1;
  if found then
    return jsonb_build_object('k', v_row.name, 'n', coalesce(nullif(v_row.disp,''), v_row.name), 'admin', v_admin);
  end if;
  return jsonb_build_object('k', v_k, 'n', v_n, 'admin', v_admin);
end $$;

-- いま出ている伝言を受け取る（大事なものが上、あとは新しい順）
create or replace function den_list(p_code text, p_name text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_w jsonb := den_who(p_code, p_name); v_k text := v_w->>'k'; v_admin boolean := (v_w->>'admin')::boolean;
begin
  return jsonb_build_object('ok', true, 'me', v_w->>'n',
    'staff', case when v_admin then
      (select coalesce(jsonb_agg(coalesce(nullif(s.disp,''), s.name) order by s.name), '[]'::jsonb) from store_staff s)
      else '[]'::jsonb end,
    'items', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', d.id, 'by', d.by_name, 'body', d.body, 'urgent', d.urgent,
        'at', floor(extract(epoch from d.created_at) * 1000)::bigint,
        'mine', (v_k <> '' and d.by_key = v_k),
        'seen', (v_k <> '' and (d.by_key = v_k or d.seen ? v_k)),
        'n', (select count(*) from jsonb_object_keys(d.seen) x where x <> d.by_key),
        'ph', (select count(*) from store_den_photos p where p.den_id = d.id),
        'yn', (select count(*) from store_staff s where s.name <> d.by_key and not (d.seen ? s.name)),
        'names', case when v_admin or (v_k <> '' and d.by_key = v_k) then
           (select coalesce(jsonb_agg(e.value->>'n' order by (e.value->>'at')::bigint), '[]'::jsonb)
              from jsonb_each(d.seen) e where e.key <> d.by_key) end,
        'yet', case when v_admin or (v_k <> '' and d.by_key = v_k) then
           (select coalesce(jsonb_agg(coalesce(nullif(s.disp,''), s.name) order by s.name), '[]'::jsonb)
              from store_staff s where s.name <> d.by_key and not (d.seen ? s.name)) end
      )) order by d.urgent desc, d.created_at desc), '[]'::jsonb)
      from store_dengon d
     where not d.deleted and (d.urgent or d.created_at > now() - interval '7 days')));
end $$;

-- 伝言を書く。同じ id は二度入らない（電波が悪くて送り直しても1つだけ）
create or replace function den_put(p_code text, p_id text, p_name text, p_body text, p_urgent boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_w jsonb := den_who(p_code, p_name); v_b text := btrim(coalesce(p_body,''));
begin
  if coalesce(p_id,'') = '' or length(p_id) > 40 or length(v_b) > 500 or (v_w->>'n') = '' then
    raise exception 'bad_input';
  end if;
  -- 写真だけの伝言もよい。文も写真も無いものは断る
  if v_b = '' and not exists (select 1 from store_den_photos where den_id = p_id) then
    raise exception 'bad_input';
  end if;
  insert into store_dengon (id, by_key, by_name, body, urgent)
  values (p_id, v_w->>'k', v_w->>'n', v_b, coalesce(p_urgent,false))
  on conflict (id) do nothing;
  -- 出なくなって30日たったものは、置き場所からも片づける
  delete from store_dengon
   where created_at < now() - interval '37 days' and (deleted or not urgent);
  -- 伝言が無くなった写真（送りかけでやめたものも）を片づける
  delete from store_den_photos p
   where p.created_at < now() - interval '1 day'
     and not exists (select 1 from store_dengon d where d.id = p.den_id);
  return jsonb_build_object('ok', true);
end $$;

-- 「読みました」を付ける・外す
create or replace function den_seen(p_code text, p_id text, p_name text default '', p_on boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_w jsonb := den_who(p_code, p_name); v_k text := v_w->>'k';
begin
  if v_k = '' then raise exception 'bad_input'; end if;
  if coalesce(p_on,true) then
    update store_dengon
       set seen = seen || jsonb_build_object(v_k, jsonb_build_object('n', v_w->>'n',
                    'at', floor(extract(epoch from now()) * 1000)::bigint))
     where id = p_id and not deleted and by_key <> v_k and not (seen ? v_k);
  else
    update store_dengon set seen = seen - v_k where id = p_id and not deleted;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 消す。本人の個人用リンクか、店の iPad（店長用キー）だけ
create or replace function den_del(p_code text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_k text;
begin
  if admin_ok(p_code) then
    update store_dengon set deleted = true where id = p_id;
  else
    select name into v_k from store_staff where tok <> '' and tok = btrim(coalesce(p_code,'')) limit 1;
    if not found then raise exception 'bad_code'; end if;
    update store_dengon set deleted = true where id = p_id and by_key = v_k;
  end if;
  if not found then raise exception 'bad_input'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- 写真を1枚入れる。伝言を出す前に1枚ずつ送る（送り直しても二重にならない）
create or replace function den_photo_put(p_code text, p_den text, p_idx int, p_name text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_w jsonb := den_who(p_code, p_name); v_by text;
begin
  if coalesce(p_den,'') = '' or length(p_den) > 40 or coalesce(p_idx,-1) not between 0 and 3
     or coalesce(p_data,'') !~ '^[A-Za-z0-9+/=]+$' or length(p_data) > 600000 then
    raise exception 'bad_input';
  end if;
  -- もう出ている伝言に、ほかの人が写真を足すことはできない
  select by_key into v_by from store_dengon where id = p_den;
  if found and v_by <> (v_w->>'k') then raise exception 'bad_input'; end if;
  insert into store_den_photos (den_id, idx, by_key, data)
  values (p_den, p_idx, v_w->>'k', p_data)
  on conflict (den_id, idx) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- 写真を1枚見る（消した伝言の写真は返さない）
create or replace function den_photo(p_code text, p_den text, p_idx int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v text;
begin
  perform den_who(p_code, '');
  select p.data into v from store_den_photos p join store_dengon d on d.id = p.den_id
   where p.den_id = p_den and p.idx = p_idx and not d.deleted;
  if v is null then raise exception 'bad_input'; end if;
  return jsonb_build_object('ok', true, 'data', v);
end $$;

grant execute on function den_photo_put(text, text, int, text, text) to anon, authenticated;
grant execute on function den_photo(text, text, int)                 to anon, authenticated;
grant execute on function den_list(text, text)                      to anon, authenticated;
grant execute on function den_put(text, text, text, text, boolean)  to anon, authenticated;
grant execute on function den_seen(text, text, text, boolean)       to anon, authenticated;
grant execute on function den_del(text, text)                       to anon, authenticated;


-- ========================================================================
-- 納品（2026-12-24）。在庫管理の「納品」タブから、届いた数を在庫に足す
--   1回の納品 = 1行。同じ id を2回送っても、在庫は1回しか足さない（電波が悪くて送り直したとき）
--   「取り消す」と、足したぶんを在庫から引いて、取り消した印を付ける（行は残す）
--   lines = [{id, name, no, q}]  name / no は納品したときの名前（あとで商品名を変えても記録は変わらない）
--   店のiPad（店長用キー）からも、合言葉からも使える（棚卸しと同じ）
-- ========================================================================
create table if not exists store_nohin (
  id         text primary key,
  by_name    text not null default '',
  lines      jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  undone_at  timestamptz,
  undone_by  text not null default ''
);
create index if not exists store_nohin_at on store_nohin (created_at);
alter table store_nohin enable row level security;

-- 納品を入れて、在庫に足す
create or replace function nohin_put(p_code text, p_id text, p_by text, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_by text := left(btrim(coalesce(p_by,'')), 30); v_lines jsonb; v_n int; v_ok int;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  if coalesce(p_id,'') = '' or length(p_id) > 40 or v_by = '' then raise exception 'bad_input'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'bad_input'; end if;
  v_n := jsonb_array_length(p_lines);
  if v_n < 1 or v_n > 200 then raise exception 'bad_input'; end if;
  -- 数は 1〜9999 の整数だけ。同じ商品が2行あれば足してまとめる
  if exists (select 1 from jsonb_array_elements(p_lines) x
              where coalesce(x->>'q','') !~ '^[0-9]{1,4}$' or (x->>'q')::int < 1) then
    raise exception 'bad_input';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'no', i.no, 'q', t.q) order by i.no, i.name), '[]'::jsonb),
         count(*)
    into v_lines, v_ok
    from (select x->>'id' as id, sum((x->>'q')::int)::int as q
            from jsonb_array_elements(p_lines) x group by 1) t
    join store_items i on i.id = t.id and not i.deleted;
  -- 消された商品が混じっていたら、全部やめる（足したつもりで足りていない、を防ぐ）
  if v_ok <> (select count(distinct x->>'id') from jsonb_array_elements(p_lines) x) then
    raise exception 'bad_input';
  end if;
  insert into store_nohin (id, by_name, lines) values (p_id, v_by, v_lines)
    on conflict (id) do nothing;
  if not found then return jsonb_build_object('ok', true, 'dup', true); end if;
  update store_items i
     set stock = coalesce(i.stock, 0) + (l->>'q')::int, updated_at = now()
    from jsonb_array_elements(v_lines) l
   where i.id = l->>'id';
  return jsonb_build_object('ok', true);
end $$;

-- 最近の納品（新しい順に100件まで）
create or replace function nohin_list(p_code text, p_days int default 31)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  select coalesce(jsonb_agg(r.o order by r.at desc), '[]'::jsonb) into v from (
    select n.created_at as at, jsonb_build_object(
             'id', n.id, 'by', n.by_name, 'lines', n.lines,
             'at', (extract(epoch from n.created_at) * 1000)::bigint,
             'undone', case when n.undone_at is null then null
                       else (extract(epoch from n.undone_at) * 1000)::bigint end,
             'undone_by', n.undone_by) as o
      from store_nohin n
     where n.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 31), 1), 400))
     order by n.created_at desc
     limit 100) r;
  return jsonb_build_object('ok', true, 'items', v);
end $$;

-- 納品を取り消す。足したぶんを在庫から引く（2回押しても1回しか引かない）
create or replace function nohin_undo(p_code text, p_id text, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lines jsonb;
begin
  if not (code_ok(p_code) or admin_ok(p_code)) then raise exception 'bad_code'; end if;
  select lines into v_lines from store_nohin where id = p_id and undone_at is null for update;
  if v_lines is null then raise exception 'bad_input'; end if;   -- 無いか、もう取り消してある
  update store_nohin set undone_at = now(), undone_by = left(btrim(coalesce(p_by,'')), 30) where id = p_id;
  update store_items i
     set stock = coalesce(i.stock, 0) - (l->>'q')::int, updated_at = now()
    from jsonb_array_elements(v_lines) l
   where i.id = l->>'id';
  return jsonb_build_object('ok', true);
end $$;

grant execute on function nohin_put(text, text, text, jsonb) to anon, authenticated;
grant execute on function nohin_list(text, int)               to anon, authenticated;
grant execute on function nohin_undo(text, text, text)        to anon, authenticated;


-- ========================================================================
-- 中だけで使う関数を、外から呼べないようにする（2026-12-21）
-- Supabase は、新しく作った関数を anon / authenticated に自動で開放する。
-- 上のほうの「from public」だけでは、その自動のぶんが残ってしまうので、
-- 名指しで外す。アプリが使う関数は security definer なので、これまでどおり動く。
-- 中だけで使う関数を足したら、ここにも1行足すこと。
-- ========================================================================
revoke all on function secret_of(text)      from public, anon, authenticated;
revoke all on function admin_ok(text)       from public, anon, authenticated;
revoke all on function code_ok(text)        from public, anon, authenticated;
revoke all on function day_close_one(date)  from public, anon, authenticated;
revoke all on function den_who(text, text)  from public, anon, authenticated;


-- ========================================================================
-- ★ 合言葉を入れる（ここだけは自分の値に書き換えてから実行）
-- ========================================================================
-- 下の2行の『 』の中を、自分で決めた合言葉に書き換えて実行してください。
-- 合言葉はスタッフ用アプリの手順ページ（setup.html）で作れます。
--
-- ここで入れた値は、この画面とSupabaseの中だけにあります。
-- 公開しているファイルには残りません。
--
-- ※ 入れ忘れると、アプリから何も読み書きできません。
-- ※ あとから変えるときも、この2行をもう一度実行するだけです。
--    変えたら、店舗管理アプリの「設定 → 置き場所」も入れ直してください。

-- insert into store_secret (k, v) values ('admin', 'ここに店長用のキー')
--   on conflict (k) do update set v = excluded.v, updated_at = now();

-- insert into store_secret (k, v) values ('staff', 'ここにスタッフ用の合言葉')
--   on conflict (k) do update set v = excluded.v, updated_at = now();

-- いま入っているか確かめる（合言葉そのものは出さず、長さだけ出します）
--   select k, length(v) as 文字数, updated_at from store_secret order by k;
