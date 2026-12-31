-- Откат 0394: публичная карточка снова стандартного синего цвета. Данные не меняются.
begin;
drop function if exists public.public_card_color(text);
commit;
