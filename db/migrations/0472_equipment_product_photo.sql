-- 0472 (#1329): фото товара экипировки по ID товара из 0405. Условия и контракты: docs/acceptance/equipment-product-photo-0472.md.
-- Заменяет подготовленную, но не выпущенную 0357 (фото по паре «клуб + название»). Цены, размеры, заказы и их история не меняются.
-- Таблица закрыта для всех клиентских ролей, работа только через функции:
--  * eq_product_list(): ID, точное название и версия фото действующих товаров; администратор клуба и родитель с доступом к ребенку этого клуба;
--  * eq_product_photos_get(ID[]): фото до 12 товаров за вызов, права те же;
--  * eq_product_photo_set(ID, base64) и eq_product_photo_remove(ID): только администратор клуба товара.
-- Клуб берется только из users.club_id: запасной «единственный клуб» (club_event_current_club) здесь не используется.
-- Нужна 0405. Применять в SQL Editor целиком, сначала db/ops/preflight.sql. Повторное применение безопасно.
-- Откат: db/ops/rollback-0472-equipment-product-photo.sql (отказывает, если фото уже загружены).
set local lock_timeout = '5s';

create table if not exists public.equipment_product_photos (
  product_id uuid primary key,
  club_id uuid not null,
  image bytea not null check (length(image) between 4 and 204800),
  version text not null,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint equipment_product_photos_product_fkey foreign key (club_id, product_id)
    references public.equipment_products (club_id, id) on delete cascade
);
alter table public.equipment_product_photos enable row level security;
revoke all on table public.equipment_product_photos from public, anon, authenticated, service_role;

-- Клуб вошедшего, если ему можно читать (или менять) фото товаров; иначе 42501.
create or replace function public.eq_product_photo_club(p_write boolean) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); c uuid;
begin
  select x.club_id into c from public.users x where x.id = u;
  if c is null or not (public.is_admin() or (not p_write and exists (
       select 1 from public.player_guardians g join public.players p on p.id = g.player_id
        where g.user_id = u and p.club_id = c and public.parent_access_ok(u, p.id)))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return c;
end $$;

-- Действующие товары клуба: есть цена с датой не позже сегодняшнего дня клуба.
create or replace function public.eq_product_active(c uuid) returns table(product_id uuid, kit text)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query select p.id, p.catalog_key from public.equipment_products p
    where p.club_id = c and exists (select 1 from public.equipment_catalog k
      where k.club_id = c and k.kit = p.catalog_key and k.valid_from <= public.tbilisi_day((select public.club_tz()), now()));
end $$;

-- Разбор JPEG: проверяет структуру и собирает файл заново только из данных изображения. Exif, XMP, ICC, комментарии и всё после конца
-- изображения не переносятся. Из служебных блоков остаются JFIF (в постоянном виде) и Adobe (от него зависят цвета).
create or replace function public.eq_product_jpeg(b bytea) returns bytea
language plpgsql immutable set search_path = '' as $$
declare
  n int := coalesce(length(b), 0); i int := 2; j int; m int; l int; comps int := 0; w int; h int;
  dqt boolean := false; dht boolean := false; jfif boolean := false; scanned boolean := false;
  res bytea := '\xffd8';
begin
  if n < 4 or get_byte(b, 0) <> 255 or get_byte(b, 1) <> 216 then raise exception 'bad photo' using errcode = '22023'; end if;
  loop
    if i + 1 >= n or get_byte(b, i) <> 255 then raise exception 'bad photo' using errcode = '22023'; end if;
    m := get_byte(b, i + 1);
    if m = 255 then i := i + 1; continue; end if;  -- заполнитель перед маркером
    if m = 217 then
      if not scanned then raise exception 'bad photo' using errcode = '22023'; end if;
      return res || '\xffd9'::bytea;
    end if;
    if i + 3 >= n then raise exception 'bad photo' using errcode = '22023'; end if;
    l := get_byte(b, i + 2) * 256 + get_byte(b, i + 3);
    if l < 2 or i + 2 + l > n then raise exception 'bad photo' using errcode = '22023'; end if;
    j := i + 2 + l;  -- начало следующего блока
    if m in (192, 193, 194) then  -- размеры изображения: обычный или прогрессивный JPEG, 8 бит, черно-белый или цветной
      if comps <> 0 or l < 11 or get_byte(b, i + 4) <> 8 then raise exception 'bad photo' using errcode = '22023'; end if;
      h := get_byte(b, i + 5) * 256 + get_byte(b, i + 6);
      w := get_byte(b, i + 7) * 256 + get_byte(b, i + 8);
      comps := get_byte(b, i + 9);
      if comps not in (1, 3) or l <> 8 + 3 * comps then raise exception 'bad photo' using errcode = '22023'; end if;
      if w not between 1 and 1600 or h not between 1 and 1600 then raise exception 'bad photo dimensions' using errcode = '22023'; end if;
      res := res || substring(b from i + 1 for l + 2);
    elsif m = 219 then dqt := true; res := res || substring(b from i + 1 for l + 2);
    elsif m = 196 then dht := true; res := res || substring(b from i + 1 for l + 2);
    elsif m = 221 then res := res || substring(b from i + 1 for l + 2);
    elsif m = 218 then  -- данные изображения идут до следующего маркера (FF 00 и FF D0–D7 это часть данных)
      if comps = 0 or not dqt or not dht or l < 8 or get_byte(b, i + 4) not between 1 and comps or l <> 6 + 2 * get_byte(b, i + 4) then
        raise exception 'bad photo' using errcode = '22023';
      end if;
      loop
        if j + 1 >= n then raise exception 'bad photo' using errcode = '22023'; end if;
        exit when get_byte(b, j) = 255 and get_byte(b, j + 1) <> 0 and get_byte(b, j + 1) not between 208 and 215;
        j := j + 1;
      end loop;
      if j = i + 2 + l then raise exception 'bad photo' using errcode = '22023'; end if;
      res := res || substring(b from i + 1 for j - i);
      scanned := true;
    elsif m = 224 then
      if not jfif and l >= 16 and substring(b from i + 5 for 5) = '\x4a46494600'::bytea then
        jfif := true;
        res := res || '\xffe000104a46494600010100000100010000'::bytea;
      end if;
    elsif m = 238 and l = 14 and substring(b from i + 5 for 5) = '\x41646f6265'::bytea then
      res := res || substring(b from i + 1 for l + 2);
    elsif m not between 225 and 239 and m <> 254 then
      raise exception 'bad photo' using errcode = '22023';
    end if;
    i := j;
  end loop;
end $$;

create or replace function public.eq_product_list() returns table(product_id uuid, kit text, photo_version text)
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.eq_product_photo_club(false);
begin
  return query select a.product_id, a.kit, f.version
    from public.eq_product_active(c) a left join public.equipment_product_photos f on f.product_id = a.product_id
    order by a.kit;
end $$;

create or replace function public.eq_product_photos_get(p_products uuid[]) returns table(product_id uuid, photo_version text, photo text)
language plpgsql stable security definer set search_path = '' as $$
declare c uuid := public.eq_product_photo_club(false);
begin
  if coalesce(cardinality(p_products), 0) not between 1 and 12
     or (select count(distinct x) from unnest(p_products) x) <> cardinality(p_products) then
    raise exception 'bad product list' using errcode = '22023';
  end if;
  return query select a.product_id, f.version, translate(encode(f.image, 'base64'), E'\n', '')
    from public.eq_product_active(c) a join public.equipment_product_photos f on f.product_id = a.product_id
    where a.product_id = any (p_products) order by a.kit;
end $$;

-- Действующий товар клуба вошедшего, строки цен и товара заблокированы до конца транзакции; иначе P0002.
-- Порядок блокировок: цены, товар, фото. Удаление последней цены ждет загрузку и затем убирает фото, загрузка после удаления получает отказ.
create or replace function public.eq_product_photo_lock(p_product uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c uuid := public.eq_product_photo_club(true); k text;
begin
  select p.catalog_key into k from public.equipment_products p where p.id = p_product and p.club_id = c;
  if k is not null then
    perform 1 from public.equipment_catalog x where x.club_id = c and x.kit = k
      and x.valid_from <= public.tbilisi_day((select public.club_tz()), now()) order by x.id for key share;
  end if;
  if k is null or not found then raise exception 'product not found' using errcode = 'P0002'; end if;
  perform 1 from public.equipment_products p where p.id = p_product for no key update;
  return c;
end $$;

create or replace function public.eq_product_photo_set(p_product uuid, p_photo text) returns text
language plpgsql security definer set search_path = '' as $$
declare c uuid; b bytea; v text; old public.equipment_product_photos;
begin
  c := public.eq_product_photo_club(true);
  if length(p_photo) > 273068 then raise exception 'photo too large' using errcode = '22023'; end if;  -- 204800 байт в base64
  if p_photo is null or length(p_photo) % 4 <> 0 or p_photo !~ '^[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'bad photo' using errcode = '22023';
  end if;
  begin
    b := decode(p_photo, 'base64');
  exception when others then
    raise exception 'bad photo' using errcode = '22023';
  end;
  if length(b) > 204800 then raise exception 'photo too large' using errcode = '22023'; end if;
  b := public.eq_product_jpeg(b);
  v := md5(b);
  c := public.eq_product_photo_lock(p_product);
  select * into old from public.equipment_product_photos f where f.product_id = p_product;
  if old.version = v then return v; end if;  -- повтор того же файла
  insert into public.equipment_product_photos (product_id, club_id, image, version, updated_by)
  values (p_product, c, b, v, public.current_user_id())
  on conflict (product_id) do update set image = excluded.image, version = excluded.version, updated_by = excluded.updated_by, updated_at = now();
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values (public.current_user_id(), 'eq_product_photo_set', 'equipment_product_photo', p_product,
    case when old.version is not null then jsonb_build_object('version', old.version, 'size_bytes', length(old.image)) end,
    jsonb_build_object('version', v, 'size_bytes', length(b)));
  return v;
end $$;

create or replace function public.eq_product_photo_remove(p_product uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v text; n int;
begin
  perform public.eq_product_photo_lock(p_product);
  delete from public.equipment_product_photos f where f.product_id = p_product returning f.version, length(f.image) into v, n;
  if v is null then return false; end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, before)
  values (public.current_user_id(), 'eq_product_photo_remove', 'equipment_product_photo', p_product, jsonb_build_object('version', v, 'size_bytes', n));
  return true;
end $$;

-- Когда у товара не осталось ни одной цены, его фото удаляется: позиция, созданная потом с тем же названием, старое фото не получит.
-- Проверка в конце транзакции, поэтому удаление и повторная вставка цены вместе фото не трогают.
create or replace function public.equipment_product_photo_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p uuid; v text; n int;
begin
  -- Блокировка товара: из двух одновременных удалений последних цен второе видит первое.
  select x.id into p from public.equipment_products x where x.club_id = old.club_id and x.catalog_key = old.kit for no key update;
  if p is null or exists (select 1 from public.equipment_catalog k where k.club_id = old.club_id and k.kit = old.kit) then return null; end if;
  delete from public.equipment_product_photos f where f.product_id = p returning f.version, length(f.image) into v, n;
  if v is not null then
    insert into public.audit_log (actor_id, action, entity, entity_id, before)
    values (public.current_user_id(), 'eq_product_photo_remove', 'equipment_product_photo', p,
      jsonb_build_object('version', v, 'size_bytes', n, 'reason', 'product deleted'));
  end if;
  return null;
end $$;
drop trigger if exists equipment_product_photo_cleanup on public.equipment_catalog;
create constraint trigger equipment_product_photo_cleanup
after delete or update of club_id, kit on public.equipment_catalog
deferrable initially deferred for each row execute function public.equipment_product_photo_cleanup();

revoke execute on function public.eq_product_photo_club(boolean), public.eq_product_active(uuid), public.eq_product_jpeg(bytea),
  public.eq_product_photo_lock(uuid), public.equipment_product_photo_cleanup(), public.eq_product_list(), public.eq_product_photos_get(uuid[]),
  public.eq_product_photo_set(uuid, text), public.eq_product_photo_remove(uuid) from public, anon, authenticated, service_role;
grant execute on function public.eq_product_list(), public.eq_product_photos_get(uuid[]),
  public.eq_product_photo_set(uuid, text), public.eq_product_photo_remove(uuid) to authenticated;
