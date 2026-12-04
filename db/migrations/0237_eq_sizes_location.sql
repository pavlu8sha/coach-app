-- 0237 (#652, каталог размеров и серверная локация). Условия: docs/acceptance/eq-652-stage3-sizes-location-2026-12-03.md (Р1–Р9).
-- Номер кандидатский: 0235 занят #895, 0236 занят PR #906; перед слиянием сверить свежий master.
--  * equipment_sizes: допустимые размеры по позициям каталога (порядок в sort). Строки заказов на неё НЕ ссылаются: размер в заказе остаётся текстом
--    и не зависит от последующих изменений списка. RLS включён, прямого доступа у клиентских ролей нет (только функции).
--  * eq_kit_sizes(): чтение списков своего клуба любым вошедшим (родителю нужно для выбора размера).
--  * eq_sizes_save(kit, sizes[]): только глобальный администратор, список заменяется целиком.
--  * eq_size_assert(club, kit, size): внутренняя проверка для будущей родительской функции (без права у клиентов).
--  * eq_player_location(player): внутренняя, текущая groups.location игрока или NULL (ничего не подставляется); группа другого клуба (несогласованная
--    связь players.group_id → groups без составного ключа) игнорируется: результат NULL, чужая локация не возвращается.
-- Функции SECURITY DEFINER: search_path = '' (пусто), все объекты квалифицированы как public.*, встроенные берутся из pg_catalog (подключён неявно).
-- Админские eq_create_order / eq_edit_* и существующие таблицы не меняются. Начальные списки (SIZES_KIT / SIZES_OUTER из web/src/lib/clubInfo.ts)
-- вставляются только в новую таблицу и только для позиций, которые есть в каталоге. Применять в SQL Editor целиком, сначала db/ops/preflight.sql.

create table if not exists public.equipment_sizes (
  club_id uuid not null references public.clubs(id),
  kit text not null check (kit = btrim(kit) and kit <> ''),
  size text not null check (size = btrim(size) and size <> '' and length(size) <= 12),
  sort int not null check (sort >= 1),
  primary key (club_id, kit, size),
  unique (club_id, kit, sort)
);
create unique index if not exists equipment_sizes_lower_uq on public.equipment_sizes (club_id, kit, lower(size));
alter table public.equipment_sizes enable row level security;
revoke all on public.equipment_sizes from public, anon, authenticated, service_role;

create or replace function public.eq_kit_sizes() returns table(kit text, size text, sort int)
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  if public.current_user_id() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  c := public.club_event_current_club();
  return query select s.kit, s.size, s.sort from public.equipment_sizes s where s.club_id = c order by s.kit, s.sort;
end $$;

create or replace function public.eq_sizes_save(k text, sizes text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid; kk text := btrim(k); z text; seen text[] := '{}'; n int := 0;
begin
  perform public.eq_assert_admin();
  c := public.club_event_current_club();
  if c is null then raise exception 'club not found' using errcode = 'P0002'; end if;
  if kk is null or kk = '' or not exists (select 1 from public.equipment_catalog where club_id = c and kit = kk) then
    raise exception 'kit not in catalog' using errcode = '22023';
  end if;
  if sizes is null or cardinality(sizes) > 20 then raise exception 'bad size list' using errcode = '22023'; end if;
  foreach z in array sizes loop
    z := btrim(z);
    if z is null or z = '' or length(z) > 12 or lower(z) = any (seen) then raise exception 'bad size list' using errcode = '22023'; end if;
    seen := seen || lower(z);
  end loop;
  perform pg_advisory_xact_lock(hashtextextended('eq_sizes_save:' || c::text || ':' || kk, 0));
  delete from public.equipment_sizes where club_id = c and kit = kk;
  foreach z in array sizes loop
    n := n + 1;
    insert into public.equipment_sizes (club_id, kit, size, sort) values (c, kk, btrim(z), n);
  end loop;
end $$;

create or replace function public.eq_size_assert(c uuid, k text, s text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare kk text := btrim(k); ss text := btrim(s);
begin
  if not exists (select 1 from public.equipment_sizes where club_id = c and kit = kk) then raise exception 'size list missing' using errcode = '22023'; end if;
  if ss is null or not exists (select 1 from public.equipment_sizes where club_id = c and kit = kk and size = ss) then raise exception 'bad size' using errcode = '22023'; end if;
end $$;

create or replace function public.eq_player_location(p uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare pc uuid; loc text;
begin
  select club_id into pc from public.players where id = p;
  if pc is null then raise exception 'player not found' using errcode = 'P0002'; end if;
  if pc is distinct from public.club_event_current_club() then raise exception 'forbidden' using errcode = '42501'; end if;
  select nullif(btrim(g.location), '') into loc from public.players pl left join public.groups g on g.id = pl.group_id and g.club_id = pl.club_id where pl.id = p;
  return loc;
end $$;

revoke execute on function public.eq_kit_sizes(), public.eq_sizes_save(text, text[]), public.eq_size_assert(uuid, text, text), public.eq_player_location(uuid) from public, anon, authenticated, service_role;
grant execute on function public.eq_kit_sizes(), public.eq_sizes_save(text, text[]) to authenticated;

-- Начальные списки: только для позиций, которые уже есть в каталоге клуба (название без учёта регистра и лишних пробелов).
insert into public.equipment_sizes (club_id, kit, size, sort)
select k.club_id, k.kit, z.size, z.ord::int
from (select distinct club_id, btrim(kit) as kit from public.equipment_catalog where btrim(kit) <> '') k
join (values ('тренировочная форма', 1), ('игровая форма', 1), ('вратарская форма', 1), ('спортивный костюм', 2), ('дождевик', 2)) m(name, grp)
  on lower(regexp_replace(k.kit, '\s+', ' ', 'g')) = m.name
cross join lateral unnest(case m.grp
  when 1 then array['116', '128', '140', '152', '164', 'S', 'M', 'L', 'XL']
  else array['128', '134', '140', '146', '152', '158', '164', '170', 'S', 'M', 'L', 'XL'] end) with ordinality as z(size, ord)
on conflict do nothing;
