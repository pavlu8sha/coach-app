-- Откат 0333: убирает функцию рейтинга за турнир. Данные не затрагиваются, безопасно запускать повторно.
drop function if exists player_tournament_ratings(uuid);
