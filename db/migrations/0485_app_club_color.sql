-- 0485 (#1643): цвет выбранного клуба из кабинета владельца приложения. Условия и контракт для WEB: docs/acceptance/app-club-color-0485.md.
--  * app_club_colors: цвет и номер версии всех клубов или одного.
--  * app_club_color_set: меняет или сбрасывает только brand.color выбранного клуба. Право super_admin проверяет сервер (0450) при каждом вызове.
-- Хранение, проверка формата, журнал и автор изменения прежние (0321, 0385). Таблицы, данные, роли и club_setting_write не меняются.
-- Нужны 0321, 0385, 0450. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
-- Откат: db/ops/rollback-0485-app-club-color.sql.
begin;
set local lock_timeout = '5s';

-- Версия цвета: ID последней записи журнала о нем. Растет при каждом изменении и сбросе, кто бы их ни сделал. 0: цвет не меняли ни разу.
create or replace function public.club_color_revision(p_club uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(max(a.id), 0) from public.audit_log a
   where a.entity = 'club_settings' and a.entity_id = p_club and coalesce(a.after, a.before) ->> 'key' = 'brand.color'
$$;

create or replace function public.app_club_colors(p_club uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('club_id', p.club_id, 'color', s.value, 'revision', public.club_color_revision(p.club_id)) order by p.club_id), '[]'::jsonb) into r
    from public.club_profile p left join public.club_settings s on s.club_id = p.club_id and s.key = 'brand.color' and s.scope = ''
   where p_club is null or p.club_id = p_club;
  if p_club is not null and r = '[]'::jsonb then raise exception 'club not found' using errcode = 'P0002'; end if;
  return r;
end $$;

create or replace function public.app_club_color_set(p_club uuid, p_color text, p_revision bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare cur text; rev bigint; day date; light double precision;
begin
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Цвет и версия читаются после ожидания блокировки: нужен свежий снимок.
  if pg_catalog.current_setting('transaction_isolation') not in ('read committed', 'read uncommitted') then
    raise exception 'color requires read committed' using errcode = '0A000';
  end if;
  if p_revision is null then raise exception 'revision required' using errcode = '22023'; end if;
  if p_color is not null then
    if p_color !~ '^#[0-9a-f]{6}$' then raise exception 'bad color' using errcode = '22023'; end if;
    -- Ц11: почти белый (контраст к белому ниже 1,25) экран не показывает. Тот же расчет, что clubColorError в clubTheme.ts.
    select sum(w * case when c <= 0.04045 then c / 12.92 else power((c + 0.055) / 1.055, 2.4) end) into light
      from (select v.w, get_byte(decode(substr(p_color, 2), 'hex'), v.i) / 255.0::double precision as c
              from (values (0, 0.2126::double precision), (1, 0.7152), (2, 0.0722)) v(i, w)) x;
    if 1.05 / (light + 0.05) < 1.25 then raise exception 'color too light' using errcode = '22023'; end if;
  end if;
  select (now() at time zone p.time_zone)::date into day from public.club_profile p where p.club_id = p_club;
  if not found then raise exception 'club not found' using errcode = 'P0002'; end if;

  loop
    perform 1 from public.club_settings s where s.club_id = p_club and s.key = 'brand.color' and s.scope = '' for update;
    -- Право могли отозвать, пока запрос ждал
    if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
    -- Одним запросом: без строки цвета блокировать нечего, и два чтения могли бы дать цвет и версию разных моментов (#1645)
    select (select s.value from public.club_settings s where s.club_id = p_club and s.key = 'brand.color' and s.scope = ''), public.club_color_revision(p_club) into cur, rev;
    -- Повтор после потерянного ответа: цвет уже такой, вторая запись не нужна
    if cur is not distinct from p_color then
      return jsonb_build_object('club_id', p_club, 'color', cur, 'revision', rev, 'changed', false);
    end if;
    -- 55000, а не 40001: 40001 PostgREST повторял бы сам
    if rev <> p_revision then raise exception 'conflict' using errcode = '55000'; end if;
    if p_color is null then
      delete from public.club_settings s where s.club_id = p_club and s.key = 'brand.color' and s.scope = '';
    elsif cur is not null then
      update public.club_settings s set value = p_color, updated_at = day where s.club_id = p_club and s.key = 'brand.color' and s.scope = '';
    else
      insert into public.club_settings (club_id, key, scope, value, updated_at) values (p_club, 'brand.color', '', p_color, day) on conflict do nothing;
    end if;
    exit when found; -- иначе цвет только что задал или сбросил другой: сверить заново
  end loop;
  -- Вставка тоже могла ждать чужую запись или строку клуба: право проверяется и после нее, отказ отменяет запись вместе с журналом
  if owner_private.is_app_owner() is not true then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Если строки не было, цвет могли задать или сбросить между проверкой и записью: в журнале должна быть только своя запись
  if (select count(*) from public.audit_log a where a.entity = 'club_settings' and a.entity_id = p_club and a.id > p_revision
        and coalesce(a.after, a.before) ->> 'key' = 'brand.color') <> 1 then
    raise exception 'conflict' using errcode = '55000';
  end if;
  return jsonb_build_object('club_id', p_club, 'color', p_color, 'revision', public.club_color_revision(p_club), 'changed', true);
end $$;

revoke all on function public.club_color_revision(uuid), public.app_club_colors(uuid), public.app_club_color_set(uuid, text, bigint) from public, anon, authenticated, service_role;
grant execute on function public.app_club_colors(uuid), public.app_club_color_set(uuid, text, bigint) to authenticated;
commit;
