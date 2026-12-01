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
