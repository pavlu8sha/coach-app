begin;
create extension if not exists pgtap;
create function tx(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
insert into clubs (id, name) values (tx(1), 'Клуб');
insert into groups (id, club_id, name) values (tx(2), tx(1), 'Группа');
insert into users (id, telegram_id, display_name, is_admin, club_id, chosen_role) values
  (tx(10), 7010, 'Админ', true, tx(1), null), (tx(11), 7011, 'Тренер', false, tx(1), null),
  (tx(21), 7021, 'Р21', false, tx(1), null), (tx(22), 7022, 'Р22', false, tx(1), null), (tx(23), 7023, 'Р23', false, tx(1), null),
  (tx(24), 7024, 'Р24', false, tx(1), null), (tx(25), 7025, 'Р25', false, tx(1), null), (tx(26), 7026, 'Р26', false, tx(1), null),
  (tx(27), 7027, 'Р27', false, tx(1), null), (tx(28), 7028, 'Р28', false, tx(1), null),
  (tx(41), 7041, 'Ребёнок-аккаунт 31', false, tx(1), 'child'), (tx(42), 7042, 'Ребёнок-аккаунт 32', false, tx(1), 'child'),
  (tx(43), 7043, 'Новый ребёнок 1', false, tx(1), 'child'), (tx(44), 7044, 'Новый ребёнок 2', false, tx(1), 'child');
insert into coach_groups (user_id, group_id) values (tx(11), tx(2));
insert into players (id, club_id, group_id, full_name) values
  (tx(31), tx(1), tx(2), 'Синтетик Альфа'), (tx(32), tx(1), tx(2), 'Синтетик Бета'), (tx(33), tx(1), tx(2), 'Синтетик Гамма'),
  (tx(34), tx(1), tx(2), 'Синтетик Дельта'), (tx(35), tx(1), tx(2), 'Синтетик Эпсилон'), (tx(36), tx(1), tx(2), 'Синтетик Зета');
insert into player_guardians (player_id, user_id, consent_version, consent_given_at) values
  (tx(31), tx(21), 'lawyer-2026-11-v1', now()), (tx(31), tx(22), 'lawyer-2026-11-v1', now()),
  (tx(32), tx(23), 'lawyer-2026-11-v1', now()), (tx(34), tx(25), 'lawyer-2026-11-v1', now()),
  (tx(35), tx(26), 'lawyer-2026-11-v1', now()), (tx(35), tx(27), 'lawyer-2026-11-v1', now());
select plan(32);
insert into public.coach_scope_release default values;
insert into groups(id,club_id,name) values(tx(3),tx(1),'Other');
insert into clubs(id,name) values(tx(4),'Foreign');
insert into groups(id,club_id,name) values(tx(5),tx(4),'Foreign');
insert into coach_groups values(tx(11),tx(5));
insert into players(id,club_id,group_id,full_name) values(tx(37),tx(1),tx(3),'Other');
insert into trainers(id,club_id,user_id,display_name) values(tx(60),tx(1),tx(11),'Coach');
insert into trainer_groups(club_id,trainer_id,group_id,valid_from,valid_to,ended_at)
values(tx(1),tx(60),tx(2),tbilisi_day(now()),tbilisi_day(now()),now());
insert into sessions(id,group_id,starts_at) values(tx(70),tx(2),now()),(tx(71),tx(3),now());
insert into attendance(session_id,player_id,status) values(tx(70),tx(31),'absent'),(tx(71),tx(37),'present');
update users set telegram_username='synthetic_test' where id in (tx(21),tx(22));
set local role authenticated;
select set_config('request.jwt.claim.sub',tx(11)::text,true);
select ok(is_coach_of_group(tx(2)),'inclusive dates');
select is((select count(*) from groups where id in (tx(2),tx(3),tx(5))),2::bigint,'schedule same club');
select is((select count(*) from players where id=tx(37)),0::bigint,'other players');
select is((select count(*) from attendance where session_id=tx(71)),0::bigint,'other marks');
select throws_ok($$select open_session(tx(3),current_date)$$,'42501','forbidden','open');
select throws_ok($$select open_session_special(tx(3),current_date,'12:00','moved')$$,'42501','forbidden','special');
select throws_ok($$select mark_attendance(tx(71),'[]')$$,'42501','forbidden','mark');
select throws_ok($$select group_roster_on_date(tx(3),current_date)$$,'42501','forbidden','roster');
select throws_ok($$select group_parents(tx(2))$$,'42501','forbidden','no bulk contacts');
select throws_ok($$select ind_set_attended(tx(71),tx(37),true)$$,'42501','forbidden','other individual');
select throws_ok($$select extra_set_attended(tx(71),tx(37),true)$$,'42501','forbidden','other extra');
select throws_ok($$select session_guest_add(tx(71),tx(31))$$,'42501','forbidden','guest for another group');
select throws_ok($$select group_parent_usernames(tx(2))$$,'42501','forbidden','no username list');
select is(coach_squad(tx(2),tx(31))#>>'{0,history,0,status}','absent','saved absence');
select throws_ok($$select coach_squad(tx(2),tx(37))$$,'42501','forbidden','wrong player');
select is(coach_emergency(tx(2),tx(31)),null::text,'no implicit selection');
select set_config('request.jwt.claim.sub',tx(21)::text,true);
select is(emergency_choice(tx(31),true),'mine','select own');
select throws_ok($$select emergency_choice(tx(32),true)$$,'42501','forbidden','unrelated');
select set_config('request.jwt.claim.sub',tx(22)::text,true);
select is(emergency_choice(tx(31),true),'taken','no takeover');
select is(emergency_choice(tx(31),false),'taken','no removal of another');
select set_config('request.jwt.claim.sub',tx(11)::text,true);
select is(coach_emergency(tx(2),tx(31)),'synthetic_test','one handle');
reset role;
update player_guardians set consent_revoked_at=now() where user_id=tx(21);
select is(coach_emergency(tx(2),tx(31)),null::text,'revoked');
select is((select count(*) from coach_emergency_choices),0::bigint,'no old selection after revocation');
delete from coach_groups where group_id=tx(2);
select ok(not is_any_coach(),'revoked grant');
insert into coach_groups(user_id,group_id) values(tx(11),tx(2));
update users set chosen_role='child' where id=tx(11);
select ok(not is_any_coach(),'child denied');
update users set chosen_role='coach' where id=tx(11);
update trainers set status='inactive' where id=tx(60);
select ok(not is_coach_of_group(tx(2)),'archived');
select throws_ok($$select coach_squad(tx(2),null)$$,'42501','forbidden','stale roster');
update trainers set status='active',user_id=null where id=tx(60);
select ok(not is_coach_of_group(tx(2)),'unlinked');
update trainers set user_id=tx(11) where id=tx(60);
update trainer_groups set valid_from=tbilisi_day(now())-2, valid_to=tbilisi_day(now())-1;
select ok(not is_coach_of_group(tx(2)),'expired');
select ok(not has_function_privilege('anon','coach_squad(uuid,uuid)','execute'),'anon');
select ok(not has_table_privilege('authenticated','coach_emergency_choices','select'),'no direct read');
select set_config('request.jwt.claim.sub',tx(10)::text,true);
select lives_ok($$select group_roster_on_date(tx(3),current_date)$$,'admin');
select * from finish();
rollback;
