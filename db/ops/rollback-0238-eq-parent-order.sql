-- Откат 0238: убрать функции заказа экипировки родителем и таблицу отпечатков пакетов.
-- Заказы, строки, история статусов и платежи, уже созданные родителями, остаются как есть (на функции и таблицу отпечатков ссылок нет; теряются только отпечатки пакетов (повтор старого пакета после отката невозможен)).
-- Настройка club_settings 'equipment.parent_order' миграцией не создаётся и откатом не трогается.
-- Все имена квалифицированы схемой public: одноимённый объект в pg_temp не должен подменить удаляемый.
begin;
drop function if exists public.eq_parent_create_batch(jsonb, uuid);
drop function if exists public.eq_parent_create_order(uuid, jsonb, text, text, uuid);
drop function if exists public.eq_parent_make_order(uuid, jsonb, text, text, uuid);
drop function if exists public.eq_parent_batch_key(uuid, uuid);
drop table if exists public.equipment_order_batches;
commit;
