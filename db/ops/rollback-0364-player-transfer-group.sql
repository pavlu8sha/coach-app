-- Remove only the two verified 0364 endpoints. Never reverse a player move or touch the journal.
begin;
do $rollback$
begin
  if not exists (select 1 from pg_catalog.pg_proc p where p.pronamespace='public'::pg_catalog.regnamespace
      and p.proname in ('player_transfer_group','player_save_group_checked')) then return; end if;
  if not (
    (select count(*) from pg_catalog.pg_proc z where z.pronamespace='public'::pg_catalog.regnamespace
      and z.proname in ('player_transfer_group','player_save_group_checked')) = 2
    and not exists (
      select 1 from (values
        ('public.player_transfer_group(uuid,uuid,date,boolean,jsonb)', array['p','new_group','d','apply','p_expected'], 'jsonb'::pg_catalog.regtype, '661ec3200f97937d71cf3d0c4f8a6900e5869362f3f0c556673eff8a7cd5f817'),
        ('public.player_save_group_checked(uuid,uuid,jsonb,jsonb,uuid,boolean)', array['p_id','p_club','p_row','p_profile','p_expected_group','p_keep_jersey'], 'uuid'::pg_catalog.regtype, 'f5aa36d3488066adf7fd3a3a892d2a3c7c9fbd1dd0d01f559d615f691589297a')
      ) spec(signature,args,result,digest)
      where not exists (
        select 1 from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(spec.signature)
          and p.prokind='f' and p.prolang=(select oid from pg_catalog.pg_language where lanname='plpgsql')
          and not p.prosecdef and not p.proretset and not p.proisstrict and p.provolatile='v'
          and p.proretType=spec.result and p.proargnames=spec.args and p.proconfig=array['search_path=""']
          and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.replace(p.prosrc,pg_catalog.chr(13),''),'UTF8')),'hex')=spec.digest
          and pg_catalog.has_function_privilege('authenticated',p.oid,'execute')
          and not pg_catalog.has_function_privilege('anon',p.oid,'execute')
          and not pg_catalog.has_function_privilege('service_role',p.oid,'execute')
          and not exists (
            select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
            where a.privilege_type='EXECUTE' and (a.grantor<>p.proowner
              or (a.grantee<>p.proowner and (a.grantee is distinct from (select r.oid from pg_catalog.pg_roles r where r.rolname='authenticated')
                or a.is_grantable)))
          )
      )
    )
  ) then
    raise exception '0364 rollback refuses unrecognized transfer definitions or grants' using errcode = '55000';
  end if;
  drop function public.player_transfer_group(uuid,uuid,date,boolean,jsonb);
  drop function public.player_save_group_checked(uuid,uuid,jsonb,jsonb,uuid,boolean);
end $rollback$;
commit;
