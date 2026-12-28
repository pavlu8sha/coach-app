-- #1308, часть 2ж, последняя (правило 19.12 и решение владельца 25.12, вариант 1А): у разового посещения филиал дохода =
-- филиал группы ребенка в день тренировки. Обязательство по посещению хранится отдельной строкой: доп. посещение чужой
-- группы = session_guests (visit), оплата за визит в своей группе = own_visits (own_visit). Снимок группы и ее филиала
-- пишет общий триггер при вставке строки; клиент их не задает и не меняет. Оплаты и отмены наследуют снимок.
-- Почему день тренировки, а не момент вставки: строку можно создать только в день тренировки или позже, а own_visits_backfill
-- создает ее задним числом. Группа на день берется из player_group_history (0120), нет истории: текущая группа.
-- Посещения до этой миграции (снимка нет) и оплаты, чье посещение удалено, в разрезах владельца как раньше: филиал группы,
-- которую посетили, группа текущая. Ребенок без группы в день тренировки: филиал и группа не определены.
-- Исторические записи не пересчитываются. Откат: db/ops/rollback-0473-visit-branch-snapshot.sql.
alter table public.session_guests add column if not exists branch_group_id uuid references public.groups(id) on delete set null;
alter table public.session_guests add column if not exists branch text;
alter table public.session_guests add column if not exists branch_snap_at timestamptz;
alter table public.own_visits add column if not exists branch_group_id uuid references public.groups(id) on delete set null;
alter table public.own_visits add column if not exists branch text;
alter table public.own_visits add column if not exists branch_snap_at timestamptz;

create or replace function public.visit_branch_snap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d date;
begin
  if tg_op = 'INSERT' then
    new.branch_group_id := null; new.branch := null;
    select public.tbilisi_day((select public.club_tz()), s.starts_at) into d from public.sessions s where s.id = new.session_id;
    select h.group_id into new.branch_group_id from public.player_group_history h
     where h.player_id = new.player_id and h.valid_from <= d and (h.valid_to is null or h.valid_to > d)
     order by h.valid_from desc limit 1;
    if not found then
      select p.group_id into new.branch_group_id from public.players p where p.id = new.player_id;
    end if;
    select nullif(btrim(g.location), '') into new.branch from public.groups g where g.id = new.branch_group_id;
    new.branch_snap_at := pg_catalog.now();
  else
    -- снимок неизменяем; удаление группы обнуляет branch_group_id внешним ключом, это допускается
    new.branch := old.branch; new.branch_snap_at := old.branch_snap_at;
    if new.branch_group_id is not null then new.branch_group_id := old.branch_group_id; end if;
  end if;
  return new;
end $$;
-- База без 0429 (часовой пояс клуба): функции club_tz() нет, и вставка посещения падала бы. Там день считается прежней
-- tbilisi_day(время); 0429, примененная позже, сама вернет пояс. Та же замена, что в rollback-0429.
do $m$
begin
  if to_regprocedure('public.club_tz()') is null then
    execute replace(pg_get_functiondef('public.visit_branch_snap()'::regprocedure), 'tbilisi_day((select public.club_tz()), ', 'tbilisi_day(');
  end if;
end $m$;
revoke execute on function public.visit_branch_snap() from public, anon, authenticated, service_role;
drop trigger if exists session_guests_branch_snap on public.session_guests;
create trigger session_guests_branch_snap before insert or update on public.session_guests
  for each row execute function public.visit_branch_snap();
drop trigger if exists own_visits_branch_snap on public.own_visits;
create trigger own_visits_branch_snap before insert or update on public.own_visits
  for each row execute function public.visit_branch_snap();

create or replace function owner_private.income_dims(p_clubs uuid[], p_from date, p_to date)
returns table (source text, source_id uuid, club_id uuid, amount numeric, paid_on date, method_key text, location text, group_id uuid, group_name text)
language sql stable security definer set search_path = '' as $$
  select r.source, r.source_id, r.club_id, r.amount, r.paid_on,
         case when r.method in ('Наличные', 'Перевод') then r.method else 'не указан' end,
         nullif(btrim(case r.source
           when 'subscription' then g.location
           when 'camp' then case when cpt.branch_snap_at is not null then cpt.branch else (select c.location from public.camps c where c.id = r.event_id) end
           when 'match' then case when mfee.branch_snap_at is not null then mfee.branch end
           when 'tournament' then case when tfee.branch_snap_at is not null then tfee.branch end
           when 'service' then case r.kind
             when 'equipment' then case when eo.branch_snap_at is not null then eo.branch else (select eo2.location from public.equipment_orders eo2 where eo2.id = r.event_id) end
             when 'extra' then case when xb.branch_snap_at is not null then xb.branch else (select es.place from public.extra_sessions es where es.id = r.event_id) end
             when 'individual' then case when ib.branch_snap_at is not null then ib.branch end
             when 'visit' then case when vis.branch_snap_at is not null then vis.branch else (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id) end
             when 'own_visit' then case when ov.branch_snap_at is not null then ov.branch else (select vg.location from public.sessions vs join public.groups vg on vg.id = vs.group_id where vs.id = r.event_id) end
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
    left join public.tournament_payments tpay on r.source = 'tournament' and tpay.id = r.source_id
    left join public.tournament_fees tfee on tfee.tournament_id = tpay.tournament_id and tfee.player_id = tpay.player_id
    left join public.extra_bookings xb on r.source = 'service' and r.kind = 'extra' and xb.session_id = r.event_id and xb.player_id = r.player_id
    left join public.individual_bookings ib on r.source = 'service' and r.kind = 'individual' and ib.session_id = r.event_id and ib.player_id = r.player_id
    left join public.equipment_orders eo on r.source = 'service' and r.kind = 'equipment' and eo.id = r.event_id
    left join public.club_event_participants cep on r.source = 'service' and r.kind = 'event' and cep.event_id = r.event_id and cep.player_id = r.player_id
    left join public.session_guests vis on r.source = 'service' and r.kind = 'visit' and vis.session_id = r.event_id and vis.player_id = r.player_id
    left join public.own_visits ov on r.source = 'service' and r.kind = 'own_visit' and ov.session_id = r.event_id and ov.player_id = r.player_id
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
      when r.source = 'tournament' and tfee.branch_snap_at is not null then tfee.branch_group_id
      when r.source = 'service' and r.kind = 'event' and cep.branch_snap_at is not null then cep.branch_group_id
      when r.source = 'service' and r.kind = 'equipment' and eo.branch_snap_at is not null then eo.branch_group_id
      when r.source = 'service' and r.kind = 'extra' and xb.branch_snap_at is not null then xb.branch_group_id
      when r.source = 'service' and r.kind = 'individual' and ib.branch_snap_at is not null then ib.branch_group_id
      when r.source = 'service' and r.kind = 'visit' and vis.branch_snap_at is not null then vis.branch_group_id
      when r.source = 'service' and r.kind = 'own_visit' and ov.branch_snap_at is not null then ov.branch_group_id
      when r.source <> 'subscription' then pl.group_id
      when sub.has_sub then sub.group_id
      when pay.pay_month > date_trunc('month', pay.paid_on)::date then pl.group_id
    end
$$;

revoke all on function owner_private.income_dims(uuid[], date, date) from public, anon, authenticated, service_role;
