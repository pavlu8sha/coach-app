-- Откат 0398 (#1368): убирает блокировку игроков из create_subscription_month и subscription_month_auto.
-- Остальное тело функций (в том числе проверки клуба из 0379) сохраняется. Данные не меняются.
-- После отката гонка «Сформировать месяц» и перевода игрока возвращается.
begin;

do $undo0398$
declare
  sig text; fn regprocedure; def text;
begin
  foreach sig in array array['public.create_subscription_month(date)', 'public.subscription_month_auto(date)'] loop
    fn := pg_catalog.to_regprocedure(sig);
    if fn is null then raise exception 'rollback 0398: function % is not installed', sig using errcode = '55000'; end if;
    def := pg_catalog.pg_get_functiondef(fn);
    continue when pg_catalog.strpos(def, 'v_locked') = 0;
    def := pg_catalog.replace(def, 'n int; v_locked uuid[];', 'n int;');
    def := pg_catalog.replace(def,
      '-- 0398 (#1368): дождаться начатых переводов и не дать начать новые до конца формирования' || chr(10)
      || '  select array_agg(x.id) into v_locked from (select p.id from public.players p where p.status = ''active'' order by p.id for share) x;' || chr(10)
      || '  ', '');
    def := pg_catalog.replace(def, 'pl.id = any(v_locked) and ', '');
    if pg_catalog.strpos(def, 'v_locked') > 0 then
      raise exception 'rollback 0398: unexpected body of %', sig using errcode = '55000';
    end if;
    execute def;
  end loop;
end $undo0398$;

commit;
