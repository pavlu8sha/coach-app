-- Откат 0347 (#1234): возвращает прежний расчет долга у отмененных записей. Данные, права и безопасный пустой search_path остаются как есть.
-- Повторный запуск ничего не меняет. Порядок с 0429 (часовой пояс клуба) любой.
begin;
do $m$
declare r record; def text; cur text; n int;
begin
  for r in select * from (values
    ('public.club_event_participants_list(uuid,text)', array[
      $q$case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0) end$q$,
      $q$greatest(coalesce(pt.individual_price, ev.base_price) - b.counted, 0)$q$,
      $q$
             'obligation_cancelled', (ev.status = 'cancelled' or pt.status = 'cancelled'),$q$, '']),
    ('public.club_event_get(uuid)', array[
      $q$ filter (where e.status <> 'cancelled' and b.participant_status <> 'cancelled')$q$, '',
      $q$, x.status as participant_status$q$, '']),
    ('public.club_event_pay(uuid,uuid,numeric,text,date,uuid)', array[
      $q$case when ev.status = 'cancelled' or pt.status = 'cancelled' then 0 else greatest(price - counted, 0) end$q$,
      $q$greatest(price - counted, 0)$q$])
  ) v(sig, edits) loop
    if to_regprocedure(r.sig) is null then raise exception 'rollback 0347: нет функции %', r.sig using errcode = '55000'; end if;
    def := pg_get_functiondef(to_regprocedure(r.sig)); cur := def;
    for i in 1 .. array_length(r.edits, 1) / 2 loop
      n := (length(def) - length(replace(def, r.edits[2 * i - 1], ''))) / length(r.edits[2 * i - 1]);
      if n > 1 then raise exception 'rollback 0347: % изменена, место найдено % раз', r.sig, n using errcode = '55000'; end if;
      def := replace(def, r.edits[2 * i - 1], r.edits[2 * i]);
    end loop;
    if def <> cur then execute def; end if;
  end loop;
end $m$;
commit;
