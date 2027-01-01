-- 「AI100人」から「AI有識者」への切り替え。新しいサイトを公開したあとに1回実行する。
-- 消すのは、まだ確定していない問いへの以前のAIの予想だけ。人の投票・ポイント・判定は変更しない。
begin;

delete from public.ai_market_summary s using public.markets m
 where m.id = s.market_id and not m.is_resolved
   and not exists (select 1 from public.ai_votes v where v.market_id = s.market_id and v.persona_key like 'x\_%');
delete from public.ai_votes v using public.markets m
 where m.id = v.market_id and not m.is_resolved and v.persona_key not like 'x\_%';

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

commit;
notify pgrst, 'reload schema';

select count(*) as "残っているAIの予想" from public.ai_votes;
