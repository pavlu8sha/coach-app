-- #1223. No public UUID/job listing or bearer link. Only the Telegram owner
-- can retry a consumed receipt. Unclaimed ciphertext has no server-side key.
create schema camp_web;
revoke all on schema camp_web from public, anon, authenticated, service_role;
create table camp_web.intake (
  camp_id uuid primary key references public.camps on delete cascade,
  club_id uuid not null references public.clubs
);
create table camp_web.receipts (
  hash bytea primary key,
  camp_id uuid not null references public.camps on delete cascade,
  consent_v1_at timestamptz not null default now(),
  payload bytea,
  application_id uuid unique references public.camp_applications,
  check ((application_id is null) <> (payload is null))
);
create index receipts_expiry on camp_web.receipts(consent_v1_at) where application_id is null;
alter table camp_web.intake enable row level security;
alter table camp_web.receipts enable row level security;
revoke all on all tables in schema camp_web from public, anon, authenticated, service_role;

create function camp_web.available(c public.camps) returns boolean
language sql stable set search_path = '' as $$
  select c.active and c.slug is not null and c.starts_on > (now() at time zone 'Asia/Tbilisi')::date
    and (c.booking_deadline is null or c.booking_deadline >= (now() at time zone 'Asia/Tbilisi')::date)
    and exists (select from camp_web.intake i where i.camp_id = c.id and i.club_id = c.club_id)
$$;

-- NULL reads the switch. The public camp settings RPC cannot change it.
create function public.camp_guest_intake(cid uuid, enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c public.camps;
begin
  select * into c from public.camps where id = cid and (public.owner_me()->'club_ids') ? club_id::text for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if enabled then
    insert into camp_web.intake values (cid,c.club_id) on conflict do nothing;
    if not camp_web.available(c) then raise exception 'camp closed'; end if;
  elsif enabled is false then
    delete from camp_web.intake where camp_id = cid;
    delete from camp_web.receipts where camp_id = cid and application_id is null;
  end if;
  return exists(select from camp_web.intake where camp_id = cid);
end $$;

-- Preserve the 0247 response exactly for every closed intake.
create or replace function public.camp_public(sl text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.camps; opened boolean;
begin
  select * into c from public.camps where slug = lower(btrim(sl)) and active and ends_on >= (now() at time zone 'Asia/Tbilisi')::date;
  if not found then return null; end if;
  opened := camp_web.available(c);
  return jsonb_build_object(
    'camp', jsonb_build_object('name', c.name, 'location', c.location, 'starts_on', c.starts_on, 'ends_on', c.ends_on,
      'booking_fee', c.booking_fee, 'booking_deadline', c.booking_deadline, 'full_payment_deadline', c.full_payment_deadline),
    'tariffs', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'price', t.price) || case when opened then jsonb_build_object('guest_tariff', t.id) else '{}'::jsonb end order by t.price, t.name)
                           from public.camp_tariffs t where t.camp_id = c.id and t.active), '[]'::jsonb),
    'terms', coalesce((select periods from public.camp_cancel_terms where camp_id = c.id order by version desc limit 1), '[]'::jsonb),
    'seats_available', c.capacity is null or (select count(*) from public.camp_participants where camp_id = c.id and status = 'registered') < c.capacity);
end $$;

create function public.camp_guest_submit(sl text, child text, birth date, parent text, phone text,
  tid uuid, consent boolean, code uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c public.camps; h bytea := sha256(uuid_send(code)); data text; encrypted bytea;
begin
  if consent is not true or code is null or length(phone)>30 or length(child)>160 or length(parent)>160
    or length(public.camp_clean_text(child)) not between 2 and 80 or public.camp_clean_text(child) !~ '[[:alpha:]]'
    or length(public.camp_clean_text(parent)) not between 2 and 80 or public.camp_clean_text(parent) !~ '[[:alpha:]]'
    or phone is null or phone !~ '^[0-9+() -]{5,30}$' or length(regexp_replace(phone,'\D','','g')) < 5
    or birth is null or birth < date '2000-01-01' or birth > (now() at time zone 'Asia/Tbilisi')::date
  then raise exception 'bad application' using errcode = '22023'; end if;
  select * into c from public.camps where slug = sl and active for update;
  if not found or not camp_web.available(c) or not exists
    (select from public.camp_tariffs where id = tid and camp_id = c.id and active)
  then raise exception 'camp closed' using errcode = '22023'; end if;
  perform public.camp_assert_seat(c.id);
  delete from camp_web.receipts where application_id is null and consent_v1_at <= now() - interval '30 minutes';
  data := jsonb_build_array(child,birth,parent,phone,tid)::text;
  -- pgcrypto may be in extensions (hosted) or public (local).
  select payload into encrypted from camp_web.receipts where hash = h and camp_id = c.id;
  if found then
    execute format('select %I.pgp_sym_decrypt($1,$2)', (select extnamespace::regnamespace::text from pg_extension where extname='pgcrypto'))
      into data using encrypted, code::text;
    return coalesce(data = jsonb_build_array(child,birth,parent,phone,tid)::text,false);
  end if;
  if (select count(*) from camp_web.receipts where camp_id=c.id and application_id is null) >= 250
  then raise exception 'busy'; end if;
  execute format('select %I.pgp_sym_encrypt($1,$2)', (select extnamespace::regnamespace::text from pg_extension where extname='pgcrypto'))
    into encrypted using data, code::text;
  insert into camp_web.receipts(hash,camp_id,payload) values(h,c.id,encrypted);
  return true;
end $$;

create function public.camp_guest_confirm(code uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.camps; r camp_web.receipts; d jsonb; aid uuid; u uuid := public.current_user_id();
begin
  if not exists(select from public.users where id=u and telegram_id > 0)
  then raise exception 'forbidden' using errcode='42501'; end if;
  select * into c from public.camps where id =
    (select camp_id from camp_web.receipts where hash=sha256(uuid_send(code))) for update;
  select * into r from camp_web.receipts where hash=sha256(uuid_send(code)) for update;
  if r.application_id is not null and exists(select from public.camp_applications where id=r.application_id and owner_user_id=u)
  then return r.application_id; end if;
  if r.payload is null or r.consent_v1_at <= now()-interval '30 minutes' or not camp_web.available(c)
  then raise exception 'invalid receipt' using errcode='22023'; end if;
  perform public.camp_assert_seat(c.id);
  execute format('select %I.pgp_sym_decrypt($1,$2)::jsonb', (select extnamespace::regnamespace::text from pg_extension where extname='pgcrypto'))
    into d using r.payload,code::text;
  aid := public.camp_apply(c.id,d->>0,(d->>1)::date,d->>2,d->>3,(d->>4)::uuid,null);
  update camp_web.receipts set application_id=aid,payload=null where hash=r.hash;
  return aid;
end $$;

-- camp_application_decide already holds the camp lock. A failed check rolls
-- back the participant and queued events in the same transaction.
create function camp_web.guard_decision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select from camp_web.receipts where application_id=new.id)
    and not exists(select from public.camps c where c.id=new.camp_id and camp_web.available(c))
  then raise exception 'camp closed' using errcode='22023'; end if;
  return new;
end $$;
create trigger camp_web_decision before update of status on public.camp_applications
  for each row when (new.status='approved') execute function camp_web.guard_decision();

revoke all on all functions in schema camp_web from public, anon, authenticated, service_role;
revoke all on function public.camp_guest_intake(uuid,boolean), public.camp_guest_submit(text,text,date,text,text,uuid,boolean,uuid),
  public.camp_guest_confirm(uuid) from public, anon, authenticated, service_role;
grant execute on function public.camp_guest_submit(text,text,date,text,text,uuid,boolean,uuid) to anon;
grant execute on function public.camp_guest_intake(uuid,boolean), public.camp_guest_confirm(uuid) to authenticated;

-- A pending guest cannot join camps through RLS. Return only the title
-- and this user's web decisions, including revoked registration state.
create function public.camp_guest_mine()
returns table(id uuid, camp_id uuid, title text, child text, state text, note text)
language sql stable security definer set search_path = '' as $$
  select a.id,a.camp_id,c.name,a.child_name,
    case when a.status='approved' and p.status is distinct from 'registered' then 'cancelled' else a.status end,
    a.decision_note
  from public.camp_applications a
  join camp_web.receipts r on r.application_id=a.id
  join public.camps c on c.id=a.camp_id
  left join public.camp_participants p on p.id=a.participant_id
  where a.owner_user_id=public.current_user_id()
  order by a.created_at desc
$$;
revoke all on function public.camp_guest_mine() from public, anon, authenticated, service_role;
grant execute on function public.camp_guest_mine() to authenticated;
