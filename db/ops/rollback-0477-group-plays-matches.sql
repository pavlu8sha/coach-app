-- Откат 0477: удаляет groups.plays_matches. Сначала вернуть экраны, которые читают признак, и откатить заполнение
-- (rollback-group-plays-matches-1008.sql): при заданных признаках откат отказывает и ничего не меняет.
do $$
declare n int;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'groups' and column_name = 'plays_matches') then return; end if;
  lock table public.groups in access exclusive mode;
  execute 'select count(*) from public.groups where plays_matches is not null' into n;
  if n > 0 then raise exception 'rollback 0477: признак задан у % групп, сначала откатите заполнение', n using errcode = '55000'; end if;
  alter table public.groups drop column plays_matches;
end $$;
