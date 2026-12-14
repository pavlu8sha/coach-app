-- ОТКАТ 0289: убирает свое число мест на индивидуальном или вратарском занятии; лимит снова только из настроек клуба (ind_cap).
-- Порядок: сначала откатите веб-приложение (экраны выбирают колонку individual_sessions.capacity и вызывают ind_set_capacity), затем этот скрипт.
-- Данные: заданные числа мест удаляются вместе с колонкой; записи и очередь не меняются. Если на занятии записано больше клубного лимита,
-- записи остаются, новые записи не пройдут до освобождения мест.
-- Тела функций возвращаются обратной подстановкой (каждый фрагмент 0289 должен встретиться ровно один раз), как правила 0289 меняли их;
-- правки других миграций в этих функциях сохраняются. Повторное применение: db/migrations/0289_ind_session_capacity.sql.
begin;
do $rb$
declare r record; def text; cnt int;
begin
  for r in select * from (values
    ('ind_book(uuid,uuid)',
     $n$cap := ind_session_cap(s);$n$,
     $o$cap := ind_cap(ses.club_id, ses.goalkeepers);$o$),
    ('waitlist_state(text,uuid)',
     $n$cap := ind_session_cap(s);$n$,
     $o$cap := ind_cap(i.club_id, i.goalkeepers);$o$),
    ('booking_board()',
     $n$ind_session_cap(s.id)$n$,
     $o$ind_cap(s.club_id, s.goalkeepers)$o$),
    ('ind_edit_session(uuid,date,time,text,boolean,time)',
     $n$cap := coalesce(ses.capacity, ind_cap(ses.club_id, new_gk));$n$,
     $o$cap := ind_cap(ses.club_id, new_gk);$o$),
    ('waitlist_trg_ind_session()',
     $n$new.id, true);
  elsif new.capacity is distinct from old.capacity then
    perform waitlist_notify(case when new.goalkeepers then 'goalkeeper' else 'individual' end, new.id);
  end if;$n$,
     $o$new.id, true);
  end if;$o$)
  ) v(sig, new_s, old_s) loop
    def := pg_get_functiondef(to_regprocedure('public.' || r.sig));
    if def is null then raise exception '% not found', r.sig; end if;
    cnt := (length(def) - length(replace(def, r.new_s, ''))) / length(r.new_s);
    if cnt <> 1 then raise exception '%: expected one occurrence of the 0289 fragment, found %', r.sig, cnt; end if;
    execute replace(def, r.new_s, r.old_s);
  end loop;
end $rb$;

-- Триггер очереди как в 0149: только перенос и удаление занятия
drop trigger if exists waitlist_ind_session on public.individual_sessions;
create trigger waitlist_ind_session after update of starts_at or delete on public.individual_sessions
  for each row execute function public.waitlist_trg_ind_session();

drop function if exists public.ind_set_capacity(uuid, int);
drop function if exists public.ind_session_cap(uuid);
alter table public.individual_sessions drop constraint if exists individual_sessions_capacity_range;
alter table public.individual_sessions drop column if exists capacity;
commit;
