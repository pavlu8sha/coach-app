-- pgTAP 0281: убрать из заявки можно игрока с нулевым итогом оплат (оплата отменена); история остаётся.
-- Условия: docs/EVENT_ROSTER_REMOVE_CANCELLED_ACCEPTANCE.md.
begin;
create extension if not exists pgtap;
select plan(16);

insert into clubs (id, name) values ('00000000-0000-0000-0000-00000000c001', 'Клуб');
insert into users (id, telegram_id, display_name, is_admin) values
  ('00000000-0000-0000-0000-0000000000a1', 9401, 'Админ', true),
  ('00000000-0000-0000-0000-0000000000a2', 9402, 'Родитель', false);
insert into groups (id, club_id, name) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001', 'U9');
insert into players (id, club_id, group_id, full_name) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Отменён полностью'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Отменён частично'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Платит'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Импорт'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000e1', 'Убран с историей');
insert into tournaments (id, club_id, team, kind, name, fee) values ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000c001', 'U9', 'championship', 'Ч1', 120);
insert into tournament_fees (tournament_id, player_id, amount, paid) values
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d001', 120, false),
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d002', 120, false),
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d003', 120, false),
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d004', 120, true),
  ('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d005', 120, false);

create or replace function as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;
select as_user('00000000-0000-0000-0000-0000000000a1');

-- 1-2: полностью отменённая оплата
select event_pay('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d001']::uuid[], 120, null, 'Наличные', null);
select event_cancel_payment((select id from tournament_payments where player_id = '00000000-0000-0000-0000-00000000d001' and amount > 0));
select is((select paid from tournament_fees where player_id = '00000000-0000-0000-0000-00000000d001'), false, 'после отмены флаг paid снят');
select lives_ok($$select event_roster_remove('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d001')$$, 'АС1: с полностью отменённой оплатой убрать можно');
select is((select count(*)::int from tournament_fees where player_id = '00000000-0000-0000-0000-00000000d001'), 0, 'АС1: взнос удалён');
select is((select count(*)::int from event_roster('00000000-0000-0000-0000-0000000000aa') where player_id = '00000000-0000-0000-0000-00000000d001'), 0, 'АС1: игрока нет в составе');

-- АС2: история на месте
select is((select count(*)::int from tournament_payments where player_id = '00000000-0000-0000-0000-00000000d001'), 2, 'АС2: оплата и отмена остались');
select is((select count(*)::int from event_payments('00000000-0000-0000-0000-0000000000aa') where player_id = '00000000-0000-0000-0000-00000000d001' and cancelled), 2, 'АС2: event_payments показывает обе строки отменёнными');
select is((select sum(amount) from tournament_payments where player_id = '00000000-0000-0000-0000-00000000d001'), 0.00::numeric, 'АС2: итог оплат 0');

-- АС3: частичная отмена, итог не 0
select event_pay('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d002']::uuid[], 50, null, 'Наличные', null);
select event_pay('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d002']::uuid[], 70, null, 'Наличные', null);
select event_cancel_payment((select id from tournament_payments where player_id = '00000000-0000-0000-0000-00000000d002' and amount = 50));
select throws_ok($$select event_roster_remove('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d002')$$, null, 'fee already paid', 'АС3: итог 70 ₾, убрать нельзя');
select event_pay('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d003']::uuid[], 10, null, 'Наличные', null);
select throws_ok($$select event_roster_remove('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d003')$$, null, 'fee already paid', 'АС3: живая оплата, убрать нельзя');

-- АС4: импорт с флагом
select throws_ok($$select event_roster_remove('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d004')$$, null, 'fee already paid', 'АС4: импортированный paid=true убрать нельзя');

-- АС5: возврат в заявку
select event_roster_add('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d001']::uuid[]);
select is((select paid from event_fees('00000000-0000-0000-0000-0000000000aa') f where f.player_id = '00000000-0000-0000-0000-00000000d001'), 0.00::numeric, 'АС5: после возврата оплачено 0');
select event_pay('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d001']::uuid[], 120, null, 'Наличные', null);
select is((select paid from tournament_fees where player_id = '00000000-0000-0000-0000-00000000d001'), true, 'АС5: новая оплата засчитана полностью');

-- АС6: защита на уровне базы (роль владельца: прямые DELETE)
reset role;
select throws_ok($$delete from tournament_fees where player_id = '00000000-0000-0000-0000-00000000d003'$$, null, 'fee already paid', 'АС6: прямое удаление взноса с оплатой отклонено');
select throws_ok($$delete from tournament_payments where player_id = '00000000-0000-0000-0000-00000000d002'$$, null, 'payment history is immutable', 'АС6: удалять оплаты по-прежнему нельзя');

-- АС6: игрока с историей оплат события нельзя удалить (взнос убран, оплаты остались)
select as_user('00000000-0000-0000-0000-0000000000a1');
select event_pay('00000000-0000-0000-0000-0000000000aa', array['00000000-0000-0000-0000-00000000d005']::uuid[], 120, null, 'Наличные', null);
select event_cancel_payment((select id from tournament_payments where player_id = '00000000-0000-0000-0000-00000000d005' and amount > 0));
select event_roster_remove('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d005');
reset role;
select throws_ok($$delete from players where id = '00000000-0000-0000-0000-00000000d005'$$, null, null, 'АС6: игрок с историей оплат не удаляется') ;

-- АС7: права
select as_user('00000000-0000-0000-0000-0000000000a2');
select throws_ok($$select event_roster_remove('00000000-0000-0000-0000-0000000000aa', '00000000-0000-0000-0000-00000000d002')$$, '42501', null, 'АС7: родителю отказ');

select * from finish();
rollback;
