-- 0458 (#911): заметки тренеров об игроке. Условия: docs/acceptance/coach-profile-earnings-notes-911.md, М1–М9.
-- Требует 0317 (trainers, trainer_groups), 0411 (то же условие доступа), 0429 (club_tz). Существующие строки не меняет.
-- Откат: db/ops/rollback-0458-player-notes.sql (удаляет все заметки).

create table if not exists public.player_notes (
  id uuid primary key,
  club_id uuid not null references public.clubs(id) on delete cascade,
  player_id uuid not null,
  author_id uuid references public.users(id) on delete set null,
  body text not null check (body = btrim(body) and char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  constraint player_notes_player_fkey foreign key (player_id, club_id) references public.players(id, club_id) on delete cascade
);
create index if not exists player_notes_player_idx on public.player_notes (player_id, created_at desc);
alter table public.player_notes enable row level security;
revoke all on public.player_notes from public, anon, authenticated, service_role;

-- Клуб, если вошедший сейчас тренирует группу игрока; иначе отказ. Условие то же, что у coach_squad (0411).
create or replace function public.player_notes_club(g uuid, p uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.current_user_id();
  club uuid := public.club_event_current_club();
  d date := public.tbilisi_day((select public.club_tz()), now());
begin
  if me is null or club is null or g is null or p is null
     or not exists (select 1 from public.users where id = me and chosen_role is distinct from 'child')
     or exists (select 1 from public.child_links where user_id = me)
     or not exists (
       select 1 from public.trainers t
       join public.trainer_groups a on a.trainer_id = t.id and a.club_id = t.club_id
       join public.coach_groups cg on cg.user_id = t.user_id and cg.group_id = a.group_id
       join public.groups gr on gr.id = a.group_id and gr.club_id = t.club_id
       where t.club_id = club and t.user_id = me and t.status = 'active' and a.group_id = g
         and a.valid_from <= d and (a.valid_to is null or a.valid_to >= d))
     or not exists (select 1 from public.players pl where pl.id = p and pl.group_id = g and pl.club_id = club and pl.status = 'active') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return club;
end $$;

create or replace function public.player_notes_list(g uuid, p uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare club uuid := public.player_notes_club(g, p);
begin
  -- пояс только такой записью: повтор 0429 переписывает любой другой вызов tbilisi_day
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'day', public.tbilisi_day((select public.club_tz()), n.created_at),
      'author', coalesce((select t.display_name from public.trainers t where t.club_id = club and t.user_id = n.author_id order by t.status, t.id limit 1), u.display_name))
      order by n.created_at desc, n.id)
    from public.player_notes n left join public.users u on u.id = n.author_id where n.player_id = p and n.club_id = club), '[]'::jsonb);
end $$;

-- p_id придумывает экран: повтор с тем же ключом не создает вторую заметку.
create or replace function public.player_note_add(g uuid, p uuid, p_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare club uuid := public.player_notes_club(g, p); me uuid := public.current_user_id(); b text := btrim(coalesce(p_body, ''), E' \t\r\n');
begin
  if p_id is null or char_length(b) not between 1 and 500 then raise exception 'bad note' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('player_note|' || p::text, 0));
  if exists (select 1 from public.player_notes n where n.id = p_id) then
    if exists (select 1 from public.player_notes n where n.id = p_id and n.player_id = p and n.author_id = me and n.body = b) then return p_id; end if;
    raise exception 'note id reused' using errcode = '22023';
  end if;
  if (select count(*) from public.player_notes n where n.player_id = p) >= 100 then raise exception 'too many notes' using errcode = '22023'; end if;
  insert into public.player_notes (id, club_id, player_id, author_id, body) values (p_id, club, p, me, b);
  return p_id;
end $$;

create or replace function public.player_note_delete(g uuid, p uuid, p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare club uuid := public.player_notes_club(g, p);
begin
  delete from public.player_notes n where n.id = p_id and n.player_id = p and n.club_id = club;
  if not found then return false; end if; -- уже удалена другим тренером
  insert into public.audit_log (actor_id, action, entity, entity_id) values (public.current_user_id(), 'player_note_delete', 'players', p);
  return true;
end $$;

revoke all on function public.player_notes_club(uuid, uuid), public.player_notes_list(uuid, uuid), public.player_note_add(uuid, uuid, uuid, text), public.player_note_delete(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.player_notes_list(uuid, uuid), public.player_note_add(uuid, uuid, uuid, text), public.player_note_delete(uuid, uuid, uuid) to authenticated;
