-- 0394 (#1236, цвет клуба, этап 2): публичная карточка игрока в цвете своего клуба. Условия: docs/CLUB_THEME_ACCEPTANCE.md (Ц22).
-- Отдельная функция: public_player_card (0283) не пересоздаётся, её меняют другие PR.
-- Отдаёт только код цвета и только по действующей ссылке: действует ли она, решает сама public_player_card.
-- Неизвестная, отключённая, устаревшая ссылка и клуб без своего цвета дают один ответ null.
-- Откат: db/ops/rollback-0394-public-card-color.sql.
create or replace function public.public_card_color(tok text) returns text
language sql stable security definer set search_path = '' as $$
  select s.value
  from public.player_card_links l
  join public.players p on p.id = l.player_id
  join public.club_settings s on s.club_id = p.club_id and s.key = 'brand.color' and s.scope = ''
  where length(tok) between 24 and 200
    and l.token_hash = sha256(convert_to(tok, 'UTF8')) and l.revoked_at is null
    and public.public_player_card(tok) is not null;
$$;
revoke all on function public.public_card_color(text) from public, anon, authenticated, service_role;
grant execute on function public.public_card_color(text) to anon, authenticated;
