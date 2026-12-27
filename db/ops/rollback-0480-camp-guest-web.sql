-- Откат 0480 (гостевая веб-заявка): только пока прием везде закрыт и подтвержденных заявок нет. Сначала вернуть веб без формы.
-- Иначе откат отказывает: закрыть прием переключателем, записи о согласии и проверку срока оставить. Обычные заявки не меняются.
do $$ begin
  set local lock_timeout = '5s';
  if to_regclass('public.camp_guest_requests') is not null then
    lock table public.camp_guest_intake, public.camp_guest_requests in access exclusive mode;
    if exists (select 1 from public.camp_guest_intake) or exists (select 1 from public.camp_guest_requests where application_id is not null) then
      raise exception '0480 rollback blocked: guest intake is open or was used' using errcode = '55000';
    end if;
  end if;
  if to_regprocedure('cron.unschedule(text)') is not null then
    execute $q$ select cron.unschedule(jobname) from cron.job where jobname = 'camp-guest-purge' $q$;
  end if;
  drop trigger if exists camp_guest_decision_guard on public.camp_applications;
  drop function if exists public.camp_guest_decision_guard(), public.camp_my_applications(), public.camp_guest_discard_by_telegram(text, uuid),
    public.camp_guest_confirm_by_telegram(text, bigint, uuid, uuid, text), public.camp_guest_open_by_telegram(text, bigint, uuid), public.camp_guest_state(uuid),
    public.camp_guest_submit(text, uuid, text, date, text, text, uuid, text), public.camp_guest_purge(), public.camp_guest_name_ok(text), public.camp_guest_form(text),
    public.camp_guest_intake_set(uuid, boolean), public.camp_guest_intake_get(uuid), public.camp_guest_intake_state(uuid), public.camp_guest_accepting(uuid),
    public.camp_guest_blockers(uuid), public.camp_guest_consent_version();
  drop table if exists public.camp_guest_requests, public.camp_guest_intake;
end $$;
