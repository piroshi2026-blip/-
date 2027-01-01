-- 【適用用】ブラウザ（anon / authenticated）から DB を直接書き換えられないようにする。
--
-- 実行順を守ること：
--   1. security_check.sql を実行し、結果を保存しておく（元のポリシーの控えになる）
--   2. 新しい管理画面（/api/admin/data を使う版）を本番へデプロイする
--   3. このファイルを実行する（2 より先に実行すると、古い管理画面が動かなくなる）
--
-- 全体が1つのトランザクションなので、途中でエラーが出た場合は何も変わらない。
-- 何度実行してもよい。

begin;

-- 投票：本人確認・金額・受付中かどうかを確かめてから記録する。
-- （以前の版は、マイナスの金額で残高を増やせ、締切後や未ログインでも実行できた）
create or replace function public.place_bet(market_id_input bigint, option_id_input bigint, amount_input integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'ログインが必要です'; end if;
  if amount_input is null or amount_input < 1 then raise exception 'ポイントは1以上で指定してください'; end if;

  -- 判定と同時に投票が入らないよう、問いを先に押さえる
  perform 1 from public.markets
  where id = market_id_input and is_resolved is not true and end_date > now() for update;
  if not found then raise exception 'この問いは受付を終了しました'; end if;
  perform 1 from public.market_options where id = option_id_input and market_id = market_id_input;
  if not found then raise exception 'この問いの選択肢ではありません'; end if;

  -- 残高の確認と差し引きを同時に行う（連打しても残高を超えない）
  update public.profiles set point_balance = point_balance - amount_input
  where id = uid and point_balance >= amount_input;
  if not found then raise exception '残高が不足しています'; end if;

  insert into public.bets (user_id, market_id, market_option_id, amount)
  values (uid, market_id_input, option_id_input, amount_input);
  update public.market_options set pool = pool + amount_input where id = option_id_input;
  update public.markets set total_pool = total_pool + amount_input where id = market_id_input;
end;
$$;

-- 判定の公開処理から resolve_market を呼べるようにする（先に ai100_judge.sql を実行済みの場合の修正）
do $$
begin
  if to_regprocedure('public.publish_judgment(bigint)') is not null then
    alter function public.publish_judgment(bigint) set search_path = public, pg_temp;
  end if;
end $$;

-- 既存ポリシーを消し、RLS を有効にして、直接の書き込み権限を外す
do $$
declare
  t text;
  p record;
begin
  foreach t in array array['markets', 'market_options', 'categories', 'site_config', 'profiles', 'bets', 'page_views'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'skip: % は存在しません', t;
      continue;
    end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke insert, update, delete, truncate on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- サーバー専用の記録：ポリシーがないので読めないが、書き込み権限も外しておく
do $$
declare t text;
begin
  foreach t in array array['pdca_runs', 'pdca_daily_slots', 'x_posts', 'x_analysis'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on public.%I from public, anon, authenticated', t);
    end if;
  end loop;
end $$;

-- 画像の追加はサーバーが発行する署名付き URL だけにする
do $$
begin
  drop policy if exists "Public Upload" on storage.objects;
exception when insufficient_privilege then
  raise warning '画像のポリシーは権限不足で変更できませんでした';
end $$;

-- 公開データは誰でも閲覧のみ
create policy "public_read" on public.markets        for select to anon, authenticated using (true);
create policy "public_read" on public.market_options for select to anon, authenticated using (true);
create policy "public_read" on public.categories     for select to anon, authenticated using (true);
create policy "public_read" on public.site_config    for select to anon, authenticated using (true);

-- プロフィール：ランキングに出ている人と自分だけ閲覧でき、変更できるのは自分の名前だけ
create policy "read_ranked_or_own" on public.profiles for select to anon, authenticated
  using (is_hidden_from_ranking is not true or id = auth.uid());
create policy "update_own" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
grant update (username) on public.profiles to authenticated;

-- 投票履歴：自分の分だけ閲覧
create policy "read_own" on public.bets for select to authenticated using (user_id = auth.uid());

-- 判定と問いの作成はサーバー（service_role）だけが実行できる
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure::text as sig, p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('resolve_market', 'resolve_market_multi', 'create_market_with_options', 'place_bet')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.proname = 'place_bet' then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    else
      execute format('revoke execute on function %s from authenticated', f.sig);
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;

commit;
