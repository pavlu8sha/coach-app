-- Откат 0431: убирает из session_guest_set_paid отказ на сумму 0. Данные не меняются.
begin;
do $m$
declare
  fn regprocedure := to_regprocedure('public.session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)');
  rule constant text := E'\n    if round(got, 2) = 0 and g.amount <> 0 then raise exception ''zero amount'' using errcode = ''22023''; end if;  -- 0431';
begin
  if fn is not null then execute replace(pg_get_functiondef(fn), rule, ''); end if;
end $m$;
commit;
