-- #1308, часть 2в (решение владельца 25.12, вариант 1А): у мероприятия клуба филиал дохода = филиал группы ребенка
-- на момент записи на мероприятие (строка club_event_participants). Снимок группы и ее филиала пишет триггер при вставке
-- строки участника; клиент их не задает и не меняет, повторная запись после отмены снимок не меняет. Оплаты и отмены
-- оплат мероприятия (service_payments kind = 'event') наследуют снимок участника. Записи до этой миграции (снимка нет)
-- в разрезах владельца как раньше: филиал не определен, текущая группа. Ребенок без группы при записи: филиал и группа
-- не определены. Исторические записи не пересчитываются.
-- Откат: db/ops/rollback-0466-event-branch-snapshot.sql.
alter table public.club_event_participants add column if not exists branch_group_id uuid references public.groups(id) on delete set null;
alter table public.club_event_participants add column if not exists branch text;
alter table public.club_event_participants add column if not exists branch_snap_at timestamptz;

create or replace function public.club_event_participant_branch_snap() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    select p.group_id, nullif(btrim(g.location), '') into new.branch_group_id, new.branch
      from public.players p left join public.groups g on g.id = p.group_id where p.id = new.player_id;
    new.branch_snap_at := pg_catalog.now();
  else
    -- снимок неизменяем; удаление группы обнуляет branch_group_id внешним ключом, это допускается
    new.branch := old.branch; new.branch_snap_at := old.branch_snap_at;
    if new.branch_group_id is not null then new.branch_group_id := old.branch_group_id; end if;
  end if;
  return new;
end $$;
revoke execute on function public.club_event_participant_branch_snap() from public, anon, authenticated, service_role;
drop trigger if exists club_event_participants_branch_snap on public.club_event_participants;
create trigger club_event_participants_branch_snap before insert or update on public.club_event_participants
  for each row execute function public.club_event_participant_branch_snap();

create or replace function owner_private.income_dims(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, amount numeric, paid_on date, method_key text, location text, group_id uuid, group_name text)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.amount, r.paid_on,
         case when r.method in ('Наличные', 'Перевод') then r.method else 'не указан' end,
         nullif(btrim(case r.source
           when 'subscription' then g.location
           when 'camp' then case when cpt.branch_snap_at is not null then cpt.branch else (select c.location from public.camps c where c.id = r.event_id) end
           when 'match' then case when mfee.branch_snap_at is not null then mfee.branch end
           when 'service' then case r.kind
             when 'equipment' then (select eo.location from public.equipment_orders eo where eo.id = r.event_id)
             when 'extra' then (select es.place from public.extra_sessions es where es.id = r.event_id)
             when 'visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'own_visit' then (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id)
             when 'event' then case when cep.branch_snap_at is not null then cep.branch end
           end
         end), ''),
         g.id, g.name
    from owner_private.income_rows(p_clubs, p_from, p_to) r
    join public.players pl on pl.id = r.player_id
    left join public.payments pay on r.source = 'subscription' and pay.id = r.source_id
    left join public.camp_payments cpay on r.source = 'camp' and cpay.id = r.source_id
    left join public.camp_participants cpt on cpt.id = cpay.participant_id
    left join public.match_payments mpay on r.source = 'match' and mpay.id = r.source_id
    left join public.match_fees mfee on mfee.match_id = mpay.match_id and mfee.player_id = mpay.player_id
    left join public.club_event_participants cep on r.source = 'service' and r.kind = 'event' and cep.event_id = r.event_id and cep.player_id = r.player_id
    left join lateral (
      select coalesce(
        (select s.group_id from public.subscriptions s where s.id = pay.subscription_id),
        (select s.group_id from public.subscriptions s where s.player_id = pay.player_id and s.month = pay.pay_month)
      ) as group_id,
      exists (select 1 from public.subscriptions s where s.id = pay.subscription_id or (s.player_id = pay.player_id and s.month = pay.pay_month)) as has_sub
    ) sub on r.source = 'subscription'
    left join public.groups g on g.id = case
      when r.source = 'camp' and cpt.branch_snap_at is not null then cpt.branch_group_id
      when r.source = 'match' and mfee.branch_snap_at is not null then mfee.branch_group_id
      when r.source = 'service' and r.kind = 'event' and cep.branch_snap_at is not null then cep.branch_group_id
      when r.source <> 'subscription' then pl.group_id
      when sub.has_sub then sub.group_id
      when pay.pay_month > date_trunc('month', pay.paid_on)::date then pl.group_id
    end
$$;

revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
