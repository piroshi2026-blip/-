-- 【確認用・読み取りのみ】security_lockdown.sql の前後に SQL Editor で実行し、現状を確認する。
-- 1つの表で、RLS の有無・ポリシー・直接書き込みできる権限・関数の実行権限を返す。

select * from (
  select '1.RLS' as kind, c.relname::text as name,
         case when c.relrowsecurity then 'ON' else '*** OFF ***' end as detail
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')

  union all
  select '2.policy', format('%s.%s', schemaname, tablename),
         format('%s [%s] %s using(%s) check(%s)', policyname, cmd, roles, qual, with_check)
  from pg_policies
  where schemaname = 'public' or (schemaname = 'storage' and tablename = 'objects')

  union all
  select '3.write grant', c.relname::text, format('%s: %s', r.role, string_agg(p.priv, ', ' order by p.priv))
  from pg_class c
  cross join (values ('anon'), ('authenticated')) r(role)
  cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    and has_table_privilege(r.role, c.oid, p.priv)
  group by c.relname, r.role

  union all
  select '4.function', p.oid::regprocedure::text,
         format('security_definer=%s anon=%s authenticated=%s', p.prosecdef,
                has_function_privilege('anon', p.oid, 'EXECUTE'),
                has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace

  union all
  select '5.place_bet source', p.oid::regprocedure::text, pg_get_functiondef(p.oid)
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname in ('place_bet', 'resolve_market')
) t
order by kind, name, detail;
