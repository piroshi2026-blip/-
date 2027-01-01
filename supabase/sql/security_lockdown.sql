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

-- 前提の確認：投票は place_bet が代行するため、security definer かつ本人確認が必須
do $$
declare
  f record;
  n int := 0;
begin
  for f in
    select p.oid::regprocedure::text as sig, p.prosecdef, p.prosrc
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'place_bet'
  loop
    n := n + 1;
    if not f.prosecdef then
      raise exception '中止: % が security definer ではありません。このまま適用すると投票できなくなります', f.sig;
    end if;
    if f.prosrc !~* 'auth\.uid\(\)' then
      raise exception '中止: % が auth.uid() で本人を確認していません。先に関数を修正してください', f.sig;
    end if;
  end loop;
  if n = 0 then
    raise exception '中止: place_bet が見つかりません';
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
      and p.proname in ('resolve_market', 'create_market_with_options', 'place_bet')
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
