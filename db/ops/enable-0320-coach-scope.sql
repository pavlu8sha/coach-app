-- Только владельцем после сверки #910 во всех клубах. Не назначает и не выдает прав.
begin;
do $$
begin
  if exists(select from public.coach_groups cg join public.groups g on g.id=cg.group_id
      where not exists(select from public.trainers t join public.trainer_groups a on a.trainer_id=t.id
        where t.user_id=cg.user_id and t.club_id=g.club_id and t.status='active' and a.group_id=g.id
          and public.tbilisi_day(now()) between a.valid_from and coalesce(a.valid_to,'infinity'::date))) then
    raise exception 'Resolve unmatched coach permissions before launch';
  end if;
end $$;
insert into public.coach_scope_release default values on conflict do nothing;
commit;
