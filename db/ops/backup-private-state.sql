-- Закрытые схемы целиком (условия 14–15): число строк и контрольная сумма каждой таблицы. Только чтение, значения не выводятся.
set search_path=pg_catalog;
set timezone='UTC';
set datestyle='ISO,YMD';
set extra_float_digits=1;
select format($q$select %L || '|' || count(*) || '|' || encode(sha256(convert_to(coalesce(string_agg(h,'' order by h collate "C"),''),'UTF8')),'hex') from (select encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h from %I.%I t) q;$q$,
  n.nspname||'.'||c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('owner_private','club_settings_private','calendar_private') and c.relkind='r'
order by n.nspname collate "C", c.relname collate "C" \gexec
