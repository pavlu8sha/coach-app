-- #1223. Only before real use. Keep consent evidence and decision checks
-- if any applications have been confirmed. Close intake instead.
begin;
lock table camp_web.intake, camp_web.receipts in access exclusive mode;
do $$
begin
  if exists (select from camp_web.receipts) or exists (select from camp_web.intake)
  then raise exception 'Guest intake already used or open, stop rollback'; end if;
end $$;
drop trigger camp_web_decision on public.camp_applications;
drop function public.camp_guest_mine(), public.camp_guest_confirm(uuid),
  public.camp_guest_submit(text,text,date,text,text,uuid,boolean,uuid), public.camp_guest_intake(uuid,boolean);
drop function camp_web.guard_decision(), camp_web.available(public.camps);
drop table camp_web.receipts, camp_web.intake;
drop schema camp_web;
-- Original public response from 0247.
create or replace function public.camp_public(sl text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.camps;
begin
  select * into c from public.camps where slug = lower(btrim(sl)) and active and ends_on >= (now() at time zone 'Asia/Tbilisi')::date;
  if not found then return null; end if;
  return jsonb_build_object(
    'camp', jsonb_build_object('name', c.name, 'location', c.location, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
      'booking_fee', c.booking_fee, 'booking_deadline', c.booking_deadline, 'full_payment_deadline', c.full_payment_deadline),
    'tariffs', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'price', t.price) order by t.price, t.name)
                           from public.camp_tariffs t where t.camp_id = c.id and t.active), '[]'::jsonb),
    'terms', coalesce((select periods from public.camp_cancel_terms where camp_id = c.id order by version desc limit 1), '[]'::jsonb),
    'seats_available', c.capacity is null or (select count(*) from public.camp_participants where camp_id = c.id and status = 'registered') < c.capacity);
end $$;
commit;
