-- 0431 (#1437): гостевой визит нельзя закрыть суммой 0 через «Оплачено». Без оплаты закрывает только администратор с причиной
-- (session_guest_discount пишет журнал). Условия: docs/acceptance/coach-cabinet-finish-911.md, К1–К4.
-- Меняется одна строка текущего тела; данные не меняются. Повторный запуск безопасен. Откат: db/ops/rollback-0431-guest-visit-zero-amount.sql.
begin;
do $m$
declare
  fn regprocedure := to_regprocedure('public.session_guest_set_paid(uuid,uuid,boolean,text,numeric,date)');
  mark constant text := 'got := coalesce(amt, g.amount);';
  rule constant text := mark || E'\n    if round(got, 2) = 0 and g.amount <> 0 then raise exception ''zero amount'' using errcode = ''22023''; end if;  -- 0431';
  def text;
begin
  if fn is null then raise exception '0431: нет session_guest_set_paid, сначала 0178'; end if;
  def := pg_get_functiondef(fn);
  if position(rule in def) > 0 then return; end if;
  if (length(def) - length(replace(def, mark, ''))) <> length(mark) then raise exception '0431: session_guest_set_paid изменена, место не найдено'; end if;
  execute replace(def, mark, rule);
end $m$;
commit;
