-- 0449: вырезанный фон на фото игрока (переключатель «Убрать фон»). Условия: docs/PLAYER_PHOTO_ACCEPTANCE.md (Ф3.1–Ф3.7).
-- Само фото (player_photos, 0271) не меняется. Рядом хранится контур игрока: черно-белый JPEG до 100 КБ, белое = игрок.
--  * player_photo_masks: закрытая таблица, прав нет ни у одной роли API; photo_sha привязывает контур к тому фото, для которого он построен;
--  * триггер на player_photos: замена или удаление фото стирает контур (чужой контур на новое фото не попадет);
--  * player_photo_mask_get(p): {mask, rev}; права те же, что у фото: их проверяет сама player_photo_get (родитель, ребенок, админ и тренер своего клуба);
--  * player_photo_mask_set(p, mask, rev): только родитель; mask = null возвращает фон; устаревший rev отклоняется;
--  * public_card_photo_mask(tok): гость получает контур только тогда, когда public_card_photo (0389) отдает ему само фото.
-- Существующие функции не пересоздаются. Откат: db/ops/rollback-0449-player-photo-mask.sql. Сначала db/ops/preflight.sql.
begin;
do $guard$
begin
  if to_regclass('public.player_photos') is null or to_regprocedure('public.player_photo_get(uuid)') is null or to_regprocedure('public.public_card_photo(text)') is null then
    raise exception '0449 requires 0271 and 0389' using errcode = '55000';
  end if;
end $guard$;

create table if not exists public.player_photo_masks (
  player_id uuid primary key references public.players(id) on delete cascade,
  mask bytea not null check (length(mask) between 4 and 102400),
  photo_sha text not null check (photo_sha ~ '^[0-9a-f]{64}$'),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.player_photo_masks enable row level security;
revoke all on public.player_photo_masks from public, anon, authenticated, service_role;

create or replace function public.player_photo_mask_clear() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.player_photo_masks where player_id = old.player_id;
  return null;
end $$;
drop trigger if exists player_photo_mask_clear on public.player_photos;
create trigger player_photo_mask_clear after update or delete on public.player_photos
  for each row execute function public.player_photo_mask_clear();

create or replace function public.player_photo_mask_get(p uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r text; m bytea;
begin
  perform public.player_photo_get(p); -- отказ 42501 для всех, кому нельзя видеть фото
  select encode(sha256(f.image), 'hex') into r from public.player_photos f where f.player_id = p;
  select k.mask into m from public.player_photo_masks k where k.player_id = p and k.photo_sha = r;
  return jsonb_build_object('mask', translate(encode(m, 'base64'), E'\n', ''), 'rev', r);
end $$;

create or replace function public.player_photo_mask_set(p uuid, mask text, rev text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.current_user_id(); b bytea; r text; n int;
begin
  if u is null or not (public.is_guardian_of(p) and public.parent_access_ok(u, p)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if player_photo_mask_set.mask is null then
    delete from public.player_photo_masks k where k.player_id = p;
    get diagnostics n = row_count;
    if n > 0 then insert into public.audit_log (actor_id, action, entity, entity_id) values (u, 'player_photo_mask_remove', 'player', p); end if;
    return;
  end if;
  begin
    b := decode(player_photo_mask_set.mask, 'base64');
  exception when others then
    raise exception 'bad mask' using errcode = '22023';
  end;
  if length(b) < 4 or length(b) > 102400
     or get_byte(b, 0) <> 255 or get_byte(b, 1) <> 216 or get_byte(b, 2) <> 255
     or position('\x457869660000'::bytea in b) > 0 then
    raise exception 'bad mask' using errcode = '22023';
  end if;
  -- фото держим до конца записи: замена фото вторым родителем не проскочит между проверкой и сохранением
  select encode(sha256(f.image), 'hex') into r from public.player_photos f where f.player_id = p for update;
  if r is null or r is distinct from player_photo_mask_set.rev then raise exception 'photo changed' using errcode = '55000'; end if;
  insert into public.player_photo_masks as k (player_id, mask, photo_sha, updated_by, updated_at) values (p, b, r, u, now())
  on conflict (player_id) do update set mask = excluded.mask, photo_sha = excluded.photo_sha, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into public.audit_log (actor_id, action, entity, entity_id, after)
  values (u, 'player_photo_mask_set', 'player', p, jsonb_build_object('size_bytes', length(b)));
end $$;

create or replace function public.public_card_photo_mask(tok text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.public_card_photo(tok) is null then return null; end if;
  return (select translate(encode(k.mask, 'base64'), E'\n', '')
    from public.player_card_links l
    join public.player_photos f on f.player_id = l.player_id
    join public.player_photo_masks k on k.player_id = l.player_id and k.photo_sha = encode(sha256(f.image), 'hex')
    where l.token_hash = sha256(convert_to(tok, 'UTF8')) and l.revoked_at is null);
end $$;

revoke all on function public.player_photo_mask_clear() from public, anon, authenticated, service_role;
revoke all on function public.player_photo_mask_get(uuid) from public, anon, authenticated, service_role;
revoke all on function public.player_photo_mask_set(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.public_card_photo_mask(text) from public, anon, authenticated, service_role;
grant execute on function public.player_photo_mask_get(uuid) to authenticated;
grant execute on function public.player_photo_mask_set(uuid, text, text) to authenticated;
grant execute on function public.public_card_photo_mask(text) to anon, authenticated;
commit;
