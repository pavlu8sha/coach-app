-- Откат 0262 (#703): главная родителя снова читает match_players напрямую, если откатить и клиент.
-- Убираем агрегат и индекс; RLS, my_children() и match_players не меняются.
drop function if exists parent_match_totals();
drop index if exists match_players_player_id_idx;
