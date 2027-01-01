-- Откат 0490: сообщений о приглашениях на соревнования больше нет, сами приглашения и ответы остаются. Сначала откатите приложение (иначе переключатель ответит ошибкой).
begin;
set local lock_timeout = '5s';
do $$
declare f regprocedure := to_regprocedure('public.club_setting_history_key(text)');
begin
  if to_regclass('public.competition_log') is not null then drop trigger if exists competition_notice_log on public.competition_log; end if;
  drop trigger if exists competition_notice_tournament on public.tournaments;
  if f is not null then execute replace(pg_get_functiondef(f), ',''competitions.notify''', ''); end if;
end $$;
drop function if exists public.competition_notice_log(), public.competition_notice_tournament(), public.competition_notice(uuid, text, uuid, text[]), public.competition_notify_enabled(uuid);
delete from public.club_settings where key = 'competitions.notify';
commit;
