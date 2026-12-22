-- #911. Запуск владельцем БД после 0295. Результат содержит внутренние UUID.
-- Клубный охват моделирует только тренерскую ветку roster_access_ok (0253).
with day_of_check as (
  select (now() at time zone 'Asia/Tbilisi')::date as d
), assignments as (
  select distinct t.club_id, t.id as trainer_id, t.user_id, a.group_id
  from public.trainers t
  join public.trainer_groups a on a.club_id=t.club_id and a.trainer_id=t.id
  cross join day_of_check
  where t.status='active' and a.valid_from <= d and (a.valid_to is null or a.valid_to >= d)
), coach_clubs as (
  select distinct cg.user_id, g.club_id
  from public.coach_groups cg join public.groups g on g.id=cg.group_id
), coverage as (
  select c.club_id, c.user_id, g.id as group_id, cg.user_id is not null as explicit_access
  from coach_clubs c join public.groups g on g.club_id=c.club_id
  left join public.coach_groups cg on cg.group_id=g.id and cg.user_id=c.user_id
), pairs as (
  select club_id, user_id, group_id, a.trainer_id as assigned,
         coalesce(c.explicit_access,false) as explicit_access,
         c.user_id is not null as club_coverage
  from assignments a full join coverage c using (club_id,user_id,group_id)
)
select d as checked_on, p.club_id, coalesce(p.assigned,t.id) as trainer_id,
       p.user_id, p.group_id, p.assigned is not null as active_assignment,
       p.explicit_access, p.club_coverage, u.is_admin,
       case
         when p.user_id is null then 'unlinked'
         when u.club_id is distinct from p.club_id
           and (u.club_id is not null or (select count(*) from public.clubs) <> 1) then 'check_club'
         when not p.explicit_access and p.assigned is null then 'club_only'
         when not p.explicit_access then 'missing_permission'
         when t.id is null then 'missing_trainer'
         when t.status='inactive' then 'inactive'
         when p.assigned is null then 'missing_assignment'
         else 'matched'
       end as finding
from pairs p cross join day_of_check
left join public.users u on u.id=p.user_id
left join public.trainers t on t.club_id=p.club_id and t.user_id=p.user_id
order by p.club_id, p.user_id, trainer_id, p.group_id;
