-- 0291 (#988, замечание P3 к #1100): причина ручного напоминания различает «родителя нет в приложении» (no_parent)
-- и «родитель есть, но действующего доступа нет» (no_access: согласие отозвано или не дано).
-- Бот таким родителям по-прежнему не пишет: меняется только причина в предпросмотре и журнале.
-- Зависит от 0288. Откат: db/ops/rollback-0291-debt-reminder-no-access.sql.

alter table debt_reminder_recipients drop constraint if exists debt_reminder_recipients_reason_check;
alter table debt_reminder_recipients add constraint debt_reminder_recipients_reason_check
  check (reason in ('no_parent', 'no_access', 'notifications_off'));

create or replace function debt_reminder_plan(c uuid, mm date)
returns table (user_id uuid, parent_name text, player_ids uuid[], names text, debt numeric, channel text, reason text, last_sent_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with d as (
    select db.player_id pid, db.full_name, db.debt
      from debtors(mm) db join players p on p.id = db.player_id
     where p.club_id = c and db.debt > 0
       -- как на экране «Должники»: в текущем и будущих месяцах ушедший в индивидуальные абонементом не должен
       and (mm < date_trunc('month', tbilisi_day(now()))::date
            or not exists (select 1 from groups g where g.id = p.group_id and lower(btrim(g.name)) like 'индивидуальн%'))
  ), par as (
    select pg.user_id uid, d.pid, d.full_name, d.debt
      from d join player_guardians pg on pg.player_id = d.pid
     where parent_access_ok(pg.user_id, d.pid)
  ), fam as (
    select par.uid, array_agg(par.pid order by par.full_name) pids, string_agg(par.full_name, ', ' order by par.full_name) nm, sum(par.debt) debt
      from par group by par.uid
  ), last_bot as (
    select r.user_id uid, max(dr.created_at) last_at
      from debt_reminder_recipients r join debt_reminders dr on dr.id = r.reminder_id
     where dr.club_id = c and dr.month = mm and r.channel = 'bot'
     group by r.user_id
  )
  select f.uid, coalesce(u.display_name, ''), f.pids, f.nm, f.debt,
         case when not u.notifications_enabled then 'manual'
              when lb.last_at > now() - interval '1 day' then 'recent' else 'bot' end,
         case when not u.notifications_enabled then 'notifications_off' end,
         lb.last_at
    from fam f join users u on u.id = f.uid
    left join last_bot lb on lb.uid = f.uid
  union all
  -- родителя с действующим доступом нет: no_access, если родитель привязан (согласие отозвано или не дано), иначе no_parent
  select null::uuid, '', array[d.pid], d.full_name, d.debt, 'manual',
         case when exists (select 1 from player_guardians pg where pg.player_id = d.pid) then 'no_access' else 'no_parent' end,
         null::timestamptz
    from d where not exists (select 1 from par where par.pid = d.pid)
$$;
revoke execute on function debt_reminder_plan(uuid, date) from public, anon, authenticated;
