-- Откат 0437: сообщений «Спасибо» больше нет, ключ payments.thanks закрыт. Сначала откатите приложение (иначе переключатель ответит ошибкой).
-- Неотправленные «Спасибо» снимаются. Оплаты и сохраненное значение настройки не меняются.
begin;
drop trigger if exists subscription_thanks_ins on public.payments;
drop trigger if exists subscription_thanks_off_set on public.club_settings;
drop trigger if exists subscription_thanks_off_del on public.club_settings;
drop function if exists public.subscription_thanks_event();
drop function if exists owner_private.subscription_thanks_event();
drop function if exists public.subscription_thanks_off();
drop function if exists owner_private.subscription_thanks_off();
drop function if exists public.subscription_thanks_enabled(uuid);
drop function if exists owner_private.subscription_thanks_enabled(uuid);
drop table if exists public.subscription_thanks;
drop table if exists owner_private.subscription_thanks;
update public.notifications set state = 'skipped', last_error = 'thanks_off' where kind = 'subscription_thanks' and state = 'pending' and claimed_at is null;
do $m$
declare f regprocedure := to_regprocedure('public.club_setting_history_key(text)');
begin
  if f is not null then execute replace(pg_get_functiondef(f), ',''payments.thanks''', ''); end if;
end $m$;
commit;
