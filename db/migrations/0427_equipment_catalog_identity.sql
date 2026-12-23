-- 0427 (#1329): read-only UUID bridge, no photos or order/price changes.
-- Client must bind the exact returned club/child and current price row to its view.
begin;
set local lock_timeout='5s';
do $guard$
begin
  if pg_catalog.to_regclass('public.equipment_products') is null
     or pg_catalog.to_regclass('public.equipment_catalog') is null
     or pg_catalog.to_regprocedure('public.equipment_product_identity_sync()') is null
     or pg_catalog.to_regprocedure('public.current_user_id()') is null
     or pg_catalog.to_regprocedure('public.parent_access_ok(uuid,uuid)') is null then
    raise exception '0427 requires 0405 and existing authorization' using errcode='55000';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_class c where c.oid=pg_catalog.to_regclass('public.equipment_products')
      and c.relkind='r' and c.relrowsecurity and not c.relforcerowsecurity
      and not pg_catalog.has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE')
      and not pg_catalog.has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')
      and not pg_catalog.has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE')
      and not exists(select 1 from pg_catalog.pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and coalesce(cardinality(a.attacl),0)>0)
  ) or (select count(*) from pg_catalog.pg_constraint c where c.conrelid=pg_catalog.to_regclass('public.equipment_products') and c.convalidated and c.contype in ('p','u')
    and pg_catalog.pg_get_constraintdef(c.oid) in ('PRIMARY KEY (id)','UNIQUE (club_id, catalog_key)','UNIQUE (club_id, id)'))<>3 then
    raise exception '0427 requires closed 0405 identity contract' using errcode='55000';
  end if;
  if pg_catalog.to_regclass('public.equipment_product_photos') is not null
     or exists (select 1 from pg_catalog.pg_proc where pronamespace='public'::pg_catalog.regnamespace and proname in ('eq_photo_set','eq_photo_remove','eq_photo_list','eq_photo_get','equipment_catalog_identity')) then
    raise exception '0427 unexpected equipment photo or identity API' using errcode='55000';
  end if;
end;
$guard$;

create function public.equipment_catalog_identity(p_club uuid,p_player uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_uid uuid := public.current_user_id();
  v_day date := (pg_catalog.statement_timestamp() at time zone 'Asia/Tbilisi')::date;
  v_rows jsonb;
begin
  -- Explicit account club, not my_club()'s historical single-club fallback.
  if v_uid is null or p_club is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.users u where u.id=v_uid and u.club_id=p_club) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_player is null then
    if not exists (select 1 from public.users u where u.id=v_uid and u.club_id=p_club and u.is_admin is true) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  else
    -- Older consent helpers may use unqualified relations. Reject any temp
    -- shadow of public/owner_private relations before invoking those helpers.
    if exists (
      select 1 from pg_catalog.pg_class t join pg_catalog.pg_class r on r.relname=t.relname
      where t.relnamespace=pg_catalog.pg_my_temp_schema()
        and r.relnamespace in ('public'::pg_catalog.regnamespace,pg_catalog.to_regnamespace('owner_private'))
    ) then
      raise exception 'equipment identity temporary shadow' using errcode = '55000';
    end if;
    if not exists (
      select 1 from public.players p join public.player_guardians g on g.player_id=p.id
      where p.id=p_player and p.club_id=p_club and p.status='active' and g.user_id=v_uid
        and public.parent_access_ok(v_uid,p.id) is true
    ) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;
  -- No partial association if a product identity has unexpectedly disappeared.
  if exists (
    select 1 from public.equipment_catalog c
    where c.club_id=p_club and c.valid_from<=v_day
      and not exists (select 1 from public.equipment_products p where p.club_id=c.club_id and p.catalog_key=c.kit)
  ) then
    raise exception 'equipment identity incomplete' using errcode = '55000';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id',q.product_id,'catalog_key',q.kit,'price_row_id',q.id,
    'valid_from',q.valid_from,'price',q.price
  ) order by q.kit,q.product_id),'[]'::jsonb) into v_rows
  from (
    select distinct on (c.kit) p.id as product_id,c.kit,c.id,c.valid_from,c.price
    from public.equipment_catalog c join public.equipment_products p on p.club_id=c.club_id and p.catalog_key=c.kit
    where c.club_id=p_club and c.valid_from<=v_day
    order by c.kit,c.valid_from desc,c.id
  ) q;
  return jsonb_build_object('club_id',p_club,'player_id',p_player,'catalog_on',v_day,'rows',v_rows);
end;
$$;
revoke all on function public.equipment_catalog_identity(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.equipment_catalog_identity(uuid,uuid) to authenticated;
commit;
