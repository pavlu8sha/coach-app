-- #905, 23.12: «Остальным 4» одним запросом. Меняется только тело camp_diary_write (0420): действие score_all.
-- Таблицы, права, расчет итогов и уведомления прежние. Нужна 0420.
-- Условия: docs/product/camps/diary-905/quick-v1.3-acceptance.md (Б1-Б8). Откат: db/ops/rollback-0428-camp-diary-score-all.sql
begin;
do $guard$
begin
 if not exists(select from pg_catalog.pg_proc p where p.oid=pg_catalog.to_regprocedure('public.camp_diary_write(uuid,integer,uuid,text,jsonb)')
   and p.prosecdef and p.proconfig=array['search_path=""']
   and pg_catalog.md5(pg_catalog.replace(p.prosrc,pg_catalog.chr(13)||pg_catalog.chr(10),pg_catalog.chr(10))) in ('528ca784d491c3ec48107d0b9f9b627f','4822855120a9bd19e4fb3983cad180de'))
 then raise exception '0428 requires camp_diary_write from 0420'; end if;
end;
$guard$;

create or replace function public.camp_diary_write(cid uuid,expected int,request_id uuid,op text,payload jsonb) returns int
language plpgsql security definer set search_path='' as $$
declare k public.camps; b diary.books; r text; actor_id uuid:=auth.uid(); prev jsonb; old diary.audit;
 d date:=(payload->>'day')::date; pid uuid:=(payload->>'participant')::uuid; target uuid:=(payload->>'subject')::uuid;
 author_id uuid:=coalesce((payload->>'author')::uuid,auth.uid()); unit_id uuid:=(payload->>'unit')::uuid;
 nid uuid:=(payload->>'nomination')::uuid; a diary.categories; score int:=(payload->>'value')::int;
 title text:=nullif(btrim(payload->>'name'),''); why text:=nullif(btrim(payload->>'reason'),''); person public.camp_participants;
 pids uuid[]; one uuid; fresh boolean;
begin
 if actor_id is null or diary.role_for(cid) is null then raise exception 'forbidden' using errcode='42501'; end if;
 select * into k from public.camps where id=cid for update;
 r:=diary.role_for(cid);
 if r is null or request_id is null or op is null or jsonb_typeof(payload) is distinct from 'object'
   or length(payload::text)>(case when op='assign' then 8000 else 2000 end) or length(title)>80 or length(why)>400 then raise exception 'forbidden' using errcode='42501'; end if;
 -- Role authorization also precedes idempotent replay; a downgraded former owner
 -- cannot use an old publish/correct request as if still authorized.
 if (op in ('publish','correct') and r<>'owner') or (r='coach' and op not in ('presence','presence_all','score','score_all'))
   then raise exception 'forbidden' using errcode='42501'; end if;
 select * into old from diary.audit where camp=cid and actor=actor_id and request=request_id;
 if found then
   if old.operation<>op or old.body<>payload then raise exception 'request reused'; end if;
   return old.revision;
 end if;
 if op='create' and r in ('owner','admin') and expected=0 then
   insert into diary.books(camp,club) values(cid,k.club_id) on conflict do nothing;
 end if;
 select * into b from diary.books where camp=cid for update;
 if not found or expected is null or expected>b.revision then raise exception 'diary changed'; end if;
 -- 0420: оценки и присутствие разных тренеров не конфликтуют; настройки сверяются с настройками,
 -- чужая оценка с этой же оценкой. Проверка, публикация и исправление требуют точную ревизию.
 if expected<b.revision then
   fresh:=case
     when op in ('presence','presence_all','score_all') then true
     when op='score' and (author_id=actor_id or r='coach') then true -- чужую оценку тренеру запретит проверка ниже
     when op='score' then not exists(select from diary.audit h where h.camp=cid and h.revision>expected and h.operation='score'
       and h.body->>'subject'=target::text and h.body->>'nomination'=nid::text and (h.body->>'day')::date=d
       and coalesce(h.body->>'author',h.actor::text)=author_id::text)
     when op in ('staff','room','group','assign','departure','category') then not exists(select from diary.audit h
       where h.camp=cid and h.revision>expected and h.operation not in ('presence','presence_all','score','score_all'))
     else false end;
   if not fresh then raise exception 'diary changed'; end if;
 end if;
 if (op in ('publish','correct') and r<>'owner') or (b.phase='correction' and r<>'owner')
   or (r='coach' and op not in ('presence','presence_all','score','score_all')) then raise exception 'forbidden' using errcode='42501'; end if;
 if (b.phase='published')<>(op='correct') then raise exception 'diary locked'; end if;
 if op in ('presence','presence_all','assign','score','score_all') and (d is null or d not between k.starts_on and k.ends_on
   or (op<>'assign' and d>public.tbilisi_day(now()))) then raise exception 'invalid day'; end if;
 if op in ('presence','assign','departure') then
   pids:=array[pid];
   if op='assign' and payload ? 'participants' then
     if payload ? 'participant' or jsonb_typeof(payload->'participants') is distinct from 'array' then raise exception 'invalid participant'; end if;
     select array_agg(distinct x::uuid order by x::uuid) into pids from jsonb_array_elements_text(payload->'participants') x;
     if coalesce(cardinality(pids),0)=0 then raise exception 'invalid participant'; end if;
   end if;
   foreach one in array pids loop
     select * into person from public.camp_participants where id=one and camp_id=cid and status='registered' for share;
     if not found or not diary.eligible(cid,one) or (op<>'departure' and exists(select from diary.departures where participant=one and camp=cid and last_day<d))
       then raise exception 'invalid participant'; end if;
   end loop;
 end if;
 case op
 when 'create' then
   if b.revision<>0 then raise exception 'diary changed'; end if;
   insert into diary.categories(camp,name,winner,room) values
     (cid,'Дисциплина',false,false),(cid,'Инициативность',false,false),(cid,'Спортивный прогресс',false,false),
     (cid,'Командный дух',false,false),(cid,'Самоотдача',false,false),(cid,'Лучший игрок дня',true,false),
     (cid,'Самый дисциплинированный участник дня',true,false),(cid,'Самый активный участник дня',true,false),
     (cid,'Чистота и порядок',false,true),(cid,'Самая аккуратная комната',true,true);
 when 'staff' then
   select to_jsonb(s) into prev from diary.staff s where s.camp=cid and s.trainer=(payload->>'id')::uuid;
   insert into diary.staff(camp,trainer,account,enabled)
   select cid,t.id,t.user_id,(payload->>'enabled')::boolean from public.trainers t
     where t.club_id=k.club_id and t.id=(payload->>'id')::uuid and t.status='active' and t.user_id is not null
   on conflict(camp,trainer) do update set enabled=excluded.enabled,account=excluded.account;
   if not found then raise exception 'invalid trainer'; end if;
 when 'room','group' then
   insert into diary.units(camp,kind,name) values(cid,op,title);
 when 'assign' then
   if unit_id is not null and not exists(select from diary.units where id=unit_id and camp=cid and kind=payload->>'kind')
     then raise exception 'invalid unit'; end if;
   if payload ? 'participants' then
     select jsonb_build_object('units',jsonb_object_agg(x,diary.place(cid,x,payload->>'kind',d))) into prev from unnest(pids) x;
   else
     prev:=jsonb_build_object('unit',diary.place(cid,pid,payload->>'kind',d));
   end if;
   insert into diary.moves select cid,x,payload->>'kind',d,unit_id from unnest(pids) x
   on conflict(camp,participant,kind,day) do update set unit=excluded.unit;
 when 'departure' then
   if d is not null and d not between k.starts_on and k.ends_on then raise exception 'invalid day'; end if;
   select to_jsonb(e) into prev from diary.departures e where camp=cid and participant=pid;
   insert into diary.departures values(cid,pid,d) on conflict(camp,participant) do update set last_day=excluded.last_day;
 when 'presence' then
   select to_jsonb(h) into prev from diary.presence h where camp=cid and participant=pid and day=d;
   insert into diary.presence values(cid,pid,d,(payload->>'present')::boolean)
   on conflict(camp,participant,day) do update set present=excluded.present;
 when 'presence_all','score_all' then
   if op='score_all' and (score is null or score not between 1 and 5) then raise exception 'invalid score'; end if;
   -- Есть группы: оценка сразу всему сбору почти всегда ошибка, поэтому группа обязательна.
   if op='score_all' and unit_id is null and exists(select from diary.units where camp=cid and kind='group')
     then raise exception 'unit required'; end if;
   if unit_id is not null and not exists(select from diary.units where id=unit_id and camp=cid and kind='group')
     then raise exception 'invalid unit'; end if;
   with added as (
     insert into diary.presence
     select cid,p.id,d,true from public.camp_participants p left join diary.departures e on e.camp=cid and e.participant=p.id
     where p.camp_id=cid and diary.eligible(cid,p.id) and (e.last_day is null or e.last_day>=d)
       and (unit_id is null or diary.place(cid,p.id,'group',d)=unit_id)
     on conflict(camp,participant,day) do nothing returning participant
   ) select jsonb_build_object('added',coalesce(jsonb_agg(participant),'[]'::jsonb)) into prev from added;
   if op='score_all' then
     with filled as (
       insert into diary.marks as m
       select cid,c.id,h.participant,d,actor_id,score from diary.days(cid) h join diary.categories c
         on c.camp=cid and c.enabled and not c.winner and not c.room and (c.team is null or c.team=h.team)
       where h.day=d and h.present and (unit_id is null or h.team=unit_id)
       on conflict(camp,nomination,subject,day,author) do update set value=excluded.value where m.value is null
       returning m.nomination,m.subject
     ) select prev||jsonb_build_object('filled',count(*)) into prev from filled;
   end if;
 when 'category' then
   if unit_id is not null and not exists(select from diary.units where id=unit_id and camp=cid and kind='group')
     then raise exception 'invalid unit'; end if;
   if nid is null then
     insert into diary.categories(camp,name,winner,room,team) values(cid,title,(payload->>'winner')::boolean,(payload->>'room')::boolean,unit_id);
   else
     select to_jsonb(x) into prev from diary.categories x where id=nid and camp=cid;
     update diary.categories set name=coalesce(title,name),enabled=coalesce((payload->>'enabled')::boolean,enabled) where id=nid and camp=cid;
     if not found then raise exception 'invalid category'; end if;
   end if;
 when 'score' then
   if r='coach' and author_id<>actor_id then raise exception 'forbidden' using errcode='42501'; end if;
   select * into a from diary.categories where id=nid and camp=cid and enabled;
   if not found or (a.winner and score<>1) or (score is null and why is null) then raise exception 'invalid score'; end if;
   select to_jsonb(m) into prev from diary.marks m where camp=cid and nomination=nid and subject=target and day=d and author=author_id;
   if (author_id<>actor_id or score is null) and (prev->>'value') is null then raise exception 'invalid author'; end if;
   if not exists(select from diary.days(cid) h where h.day=d and
     case when a.room then h.room=target else h.participant=target and h.present and (a.team is null or h.team=a.team) end)
     then raise exception 'not eligible'; end if;
   insert into diary.marks values(cid,nid,target,d,author_id,score)
     on conflict(camp,nomination,subject,day,author) do update set value=excluded.value;
 when 'ready' then
   if b.phase<>'draft' then raise exception 'diary locked'; end if;
   update diary.books set phase='ready' where camp=cid;
 when 'correct' then
   if why is null then raise exception 'reason required'; end if;
   update diary.books set phase='correction',reason=why where camp=cid;
 when 'publish' then
   prev:=diary.warning_summary(cid);
   if (coalesce((prev->>'missing_scores')::bigint,0)>0 or coalesce((prev->>'below_threshold')::bigint,0)>0
       or coalesce((prev->>'unmarked_attendance')::bigint,0)>0)
      and (payload->'acknowledge_warnings') is distinct from 'true'::jsonb
   then raise exception 'publication warnings require confirmation' using errcode='22023'; end if;
   perform diary.publish(cid,b.version+1,b.reason);
   update diary.books set phase='published',version=version+1,reason=null where camp=cid;
 else raise exception 'invalid action';
 end case;
 update diary.books set revision=revision+1,phase=case when phase='ready' and op<>'ready' then 'draft' else phase end
 where camp=cid returning revision into b.revision;
 insert into diary.audit(camp,revision,actor,request,operation,body,previous) values(cid,b.revision,actor_id,request_id,op,payload,prev);
 return b.revision;
end $$;
revoke all on function public.camp_diary_write(uuid,int,uuid,text,jsonb) from public,anon,service_role;
commit;
