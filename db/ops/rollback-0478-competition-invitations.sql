-- Откат 0478 (приглашения на соревнования): только пока ничего не опубликовано. Сначала вернуть веб без экранов приглашений.
-- Если есть опубликованные или отмененные приглашения, откат отказывает: ответы семей и история остаются. Черновики удаляются.
do $$ begin
  set local lock_timeout = '5s';
  if to_regclass('public.competitions') is not null then
    lock table public.tournaments in access exclusive mode;
    lock table public.competitions in access exclusive mode;
    if exists (select 1 from public.competitions where status <> 'draft') then
      raise exception '0478 rollback blocked: published invitations exist' using errcode = '55000';
    end if;
  end if;
  drop trigger if exists competition_tournament_guard on public.tournaments;
  drop trigger if exists competition_tournament_changed on public.tournaments;
  drop function if exists public.competition_answer(uuid, uuid, text, text, int), public.my_competition_invitations(), public.competition_delete_draft(uuid),
    public.competition_cancel(uuid, int, text), public.competition_publish(uuid, int, text), public.competition_invites_set(uuid, int, uuid[]),
    public.competition_save(uuid, int, jsonb, boolean), public.competition_history(uuid, uuid), public.competition_get(uuid), public.competition_list(),
    public.competition_candidates(), public.competition_tournament_guard(), public.competition_tournament_changed(), public.competition_lock(uuid), public.competition_log_add(uuid, uuid, text, jsonb),
    public.competition_facts(uuid), public.competition_has_family(uuid), public.competition_admin();
  if to_regclass('public.competition_invites') is not null then
    drop function if exists public.competition_answer_state(public.competition_invites, int);
  end if;
  drop table if exists public.competition_log, public.competition_invites, public.competitions;
  alter table public.tournaments drop constraint if exists tournaments_id_club_unique;
end $$;
