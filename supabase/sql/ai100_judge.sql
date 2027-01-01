-- AI有識者の予想と、結果の自動判定に必要なテーブル・関数。
-- Supabase SQL Editor で実行する。何度実行しても同じ結果になる。既存のデータは変更しない。
begin;

-- ---------------------------------------------------------------- AIの予想
create table if not exists public.ai_market_summary (
  market_id     bigint primary key references public.markets(id) on delete cascade,
  question_type text not null check (question_type in ('fact', 'opinion')),
  counts        jsonb not null,          -- { "選択肢ID": 人数 }
  total         int not null,
  created_at    timestamptz not null default now()
);

create table if not exists public.ai_votes (
  market_id   bigint not null references public.markets(id) on delete cascade,
  persona_key text not null,
  is_main     boolean not null default false,
  option_id   bigint not null references public.market_options(id) on delete cascade,
  reason      text,
  created_at  timestamptz not null default now(),
  primary key (market_id, persona_key)
);

-- ---------------------------------------------------------------- 判定
-- kind   confirmed=確定結果 / ai_verdict=AI判定 / opinion=正解なし / undeterminable=判定不能
-- status proposed=承認待ち / published=公開済み / deferred=後日また調べる
create table if not exists public.market_judgments (
  id            bigint generated always as identity primary key,
  market_id     bigint not null references public.markets(id) on delete cascade,
  kind          text check (kind in ('confirmed', 'ai_verdict', 'opinion', 'undeterminable')),
  status        text not null check (status in ('proposed', 'published', 'deferred')),
  option_id     bigint references public.market_options(id) on delete set null,
  is_followup   boolean not null default false,   -- AI判定のあとの「答え合わせ」
  confidence    int,
  summary       text not null default '',
  details       jsonb not null default '[]',      -- 意見の問いの論点整理 [{option_id, text}]
  evidence      jsonb not null default '[]',      -- [{url, title, point}]
  next_check_at timestamptz,
  created_at    timestamptz not null default now(),
  published_at  timestamptz,
  announced_at  timestamptz,
  check (status = 'deferred' or kind is not null),
  check (status <> 'proposed' or kind not in ('confirmed', 'ai_verdict') or option_id is not null)
);
-- 正解が2つ以上あるとき、option_id 以外の正解。markets 側は公開時に写す
alter table public.market_judgments add column if not exists extra_option_ids bigint[] not null default '{}';
alter table public.markets          add column if not exists extra_result_option_ids bigint[] not null default '{}';
create unique index if not exists market_judgments_one_proposal
  on public.market_judgments (market_id) where status = 'proposed';
create index if not exists market_judgments_market on public.market_judgments (market_id);

alter table public.ai_market_summary enable row level security;
alter table public.ai_votes          enable row level security;
alter table public.market_judgments  enable row level security;

revoke all on public.ai_market_summary, public.ai_votes, public.market_judgments from anon, authenticated;
grant select on public.ai_market_summary, public.ai_votes, public.market_judgments to anon, authenticated;
grant all    on public.ai_market_summary, public.ai_votes, public.market_judgments to service_role;

drop policy if exists ai_market_summary_read on public.ai_market_summary;
create policy ai_market_summary_read on public.ai_market_summary for select using (true);
drop policy if exists ai_votes_read on public.ai_votes;
create policy ai_votes_read on public.ai_votes for select using (true);
-- 承認待ちの判定は公開しない
drop policy if exists market_judgments_read on public.market_judgments;
create policy market_judgments_read on public.market_judgments for select using (status = 'published');

-- ---------------------------------------------------------------- 人の票（人数だけを公開。誰が投票したかは出さない）
create or replace function public.human_votes()
returns table (market_id bigint, option_id bigint, voters bigint)
language sql stable security definer set search_path = ''
as $$
  select b.market_id::bigint, b.market_option_id::bigint, count(distinct b.user_id)
  from public.bets b group by 1, 2
$$;
revoke execute on function public.human_votes() from public;
grant  execute on function public.human_votes() to anon, authenticated, service_role;

-- ---------------------------------------------------------------- AI有識者の成績
-- 数えるのは本当の結果が出た問いだけ。AI判定（AIの見立て）は的中に数えない。
-- points は全員1000ptから始め、1問に100ptずつ賭けたとみなして、有識者どうしで分け合う。人のポイントには影響しない。
create or replace view public.ai_records as
with truth as (
  select m.id as market_id,
         coalesce(c.option_id, case when j.market_id is null then m.result_option_id end) as option_id,
         coalesce(c.extra_option_ids, '{}') as extra_option_ids,
         coalesce(c.published_at, m.end_date) as decided_at
  from public.markets m
  left join lateral (
    select option_id, extra_option_ids, published_at from public.market_judgments
    where market_id = m.id and status = 'published' and kind = 'confirmed'
    order by published_at desc limit 1
  ) c on true
  left join lateral (
    select market_id from public.market_judgments
    where market_id = m.id and status = 'published' and kind <> 'confirmed' limit 1
  ) j on true
  where m.is_resolved
), pools as (
  select t.market_id, count(*) as voters,
         count(*) filter (where v.option_id = t.option_id or v.option_id = any (t.extra_option_ids)) as winners
  from truth t join public.ai_votes v on v.market_id = t.market_id group by t.market_id
), scored as (
  select v.persona_key, p.voters, p.winners, (v.option_id = t.option_id or v.option_id = any (t.extra_option_ids)) as hit,
         row_number() over (partition by v.persona_key order by t.decided_at desc, v.market_id desc) as rn
  from public.ai_votes v join truth t on t.market_id = v.market_id join pools p on p.market_id = v.market_id
  where t.option_id is not null
)
select persona_key, count(*) as total, count(*) filter (where hit) as hits,
       coalesce(min(rn) filter (where not hit) - 1, count(*)) as streak,
       1000 + coalesce(sum(case when winners = 0 then 0 when hit then round(100.0 * voters / winners) - 100 else -100 end), 0)::bigint as points
from scored group by persona_key;
revoke all on public.ai_records from anon, authenticated;
grant select on public.ai_records to anon, authenticated, service_role;

-- ---------------------------------------------------------------- 判定の公開とポイント精算（まとめて1回で成立する）
create or replace function public.publish_judgment(judgment_id_input bigint)
returns void
-- resolve_market が表の名前を schema なしで書いているため、public を探せるようにしておく
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  j public.market_judgments%rowtype;
  m public.markets%rowtype;
  answers bigint[];
  ratio numeric;
begin
  select * into j from public.market_judgments where id = judgment_id_input for update;
  if not found or j.status <> 'proposed' then
    raise exception '承認待ちの判定ではありません';
  end if;
  select * into m from public.markets where id = j.market_id for update;

  -- 正解すべて（重複は除く）
  select coalesce(array_agg(distinct x), '{}') into answers
  from unnest(j.extra_option_ids || j.option_id) x where x is not null;
  if (select count(*) from public.market_options o where o.id = any (answers) and o.market_id = j.market_id) <> cardinality(answers) then
    raise exception 'この問いの選択肢ではありません';
  end if;
  if j.option_id is null and cardinality(answers) > 0 then
    raise exception '正解の指定が正しくありません';
  end if;

  if j.is_followup then
    -- 答え合わせ：ポイントは精算済みなので動かさない
    if not m.is_resolved then raise exception '先に最初の判定を公開してください'; end if;
  else
    if m.is_resolved then raise exception 'この問いは確定済みです'; end if;

    if j.kind in ('confirmed', 'ai_verdict') and cardinality(answers) > 1 then
      -- 正解が複数：当てた人の賭けをまとめて1つの正解とみなし、全員に同じ倍率で配る
      select m.total_pool::numeric / nullif(sum(o.pool), 0) into ratio from public.market_options o where o.id = any (answers);
      update public.profiles p set point_balance = p.point_balance + s.payout
      from (
        select user_id, round(sum(amount) * coalesce(ratio, 0)) as payout
        from public.bets where market_id = j.market_id and market_option_id = any (answers) group by user_id
      ) s
      where p.id = s.user_id;
      update public.markets
      set is_resolved = true, result_option_id = j.option_id, extra_result_option_ids = array_remove(answers, j.option_id)
      where id = j.market_id;
    elsif j.kind in ('confirmed', 'ai_verdict') then
      -- 引数の型（int / bigint）に左右されないよう数値をそのまま埋め込む
      execute format('select public.resolve_market(market_id_input => %s, winning_option_id => %s)', j.market_id, j.option_id);
      select * into m from public.markets where id = j.market_id;
      if not m.is_resolved or m.result_option_id is distinct from j.option_id then
        raise exception '確定処理が完了しませんでした';
      end if;
    else
      -- 正解なし・判定不能：使ったポイントをそのまま返す
      update public.profiles p set point_balance = p.point_balance + s.amount
      from (select user_id, sum(amount) as amount from public.bets where market_id = j.market_id group by user_id) s
      where p.id = s.user_id;
      update public.markets set is_resolved = true, result_option_id = null where id = j.market_id;
    end if;
  end if;

  update public.market_judgments set status = 'published', published_at = now() where id = j.id;
end;
$$;
revoke execute on function public.publish_judgment(bigint) from public, anon, authenticated;
grant  execute on function public.publish_judgment(bigint) to service_role;

-- 締切を過ぎ、人の票もAIの票もない問いを「結果なし」で閉じる。ポイントは動かない。
create or replace function public.close_empty_markets()
returns int
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  update public.markets m set is_resolved = true, result_option_id = null
  where not m.is_resolved and m.end_date < now()
    and not exists (select 1 from public.bets b where b.market_id = m.id)
    and not exists (select 1 from public.ai_votes v where v.market_id = m.id);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.close_empty_markets() from public, anon, authenticated;
grant  execute on function public.close_empty_markets() to service_role;

commit;
