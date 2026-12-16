-- #712. Диагностика существующей очереди, только глобальный администратор.
begin;
create schema notification_journal;
revoke all on schema notification_journal from public, anon, authenticated, service_role;

-- Очищаем до обрезки preview. Строку с секретом скрываем целиком.
create function notification_journal.clean(value text) returns text
language sql immutable strict set search_path='' as $$
 select case when value ~* '(код|code|token|secret|пароль|bearer|authorization)[ :_-]*[\r\n]' then '•••'
 else string_agg(case
   when line ~* '(authorization|bearer|token|password|secret|пароль|код(а|ом)?[[:space:]:-]|\m(code|otp|pin|apikey|api_key|key|sig)\M|[0-9]{5,}:[a-zA-Z0-9_-]+|[A-Za-z0-9_-]{28,})'
     then '•••'
   else regexp_replace(line,
    '(https?://|tg://|t[.]me/|www[.])[^[:space:]]+|[^[:space:]]*@[[:alnum:]_.+-]+|[+]?[0-9]([ ().-]*[0-9]){5,}', '•••','gi') end,
    E'\n' order by idx) end
 from regexp_split_to_table(value,E'[\r\n]') with ordinality as parts(line,idx)
$$;

create function notification_journal.reason(err text) returns text
language sql immutable strict set search_path='' as $$
 select case
 when err='consent' then 'consent'
 when err='consent_check_error' then 'check'
 when err='stalled' or err like 'stalled:%' then 'stalled'
 when err ilike '%bot was blocked by the user%' then 'blocked'
 when err ilike '%chat not found%' then 'chat'
 when err ilike '%too many requests%' then 'rate'
 when err ~* 'timeout|timed out' then 'timeout'
 else 'unknown' end
$$;
revoke all on all functions in schema notification_journal from public,anon,authenticated,service_role;

create function public.notification_journal_page(
 from_day date, to_day date, p_state text default null, p_kind text default null,
 recipient_id uuid default null, old_only boolean default false, name_query text default null,
 p_cursor jsonb default null, page_size integer default 25
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 lo timestamptz; hi timestamptz; snapshot_at timestamptz:=statement_timestamp();
 boundary timestamptz; boundary_id uuid; q text:=nullif(btrim(name_query),'');
begin
 if public.current_user_id() is null or public.is_admin() is not true then
   raise exception 'forbidden' using errcode='42501';
 end if;
 if from_day is null or to_day is null or not isfinite(from_day) or not isfinite(to_day)
   or to_day<from_day or to_day-from_day>30 or page_size is null or page_size not between 1 and 50
   or p_state not in ('pending','failed','sent','skipped') or old_only is null
   or length(q)>80 or length(q)<2 then
   raise exception 'invalid filters' using errcode='22023';
 end if;
 lo:=from_day::timestamp at time zone 'Asia/Tbilisi';
 hi:=(to_day+1)::timestamp at time zone 'Asia/Tbilisi';
 if p_cursor is not null then
   begin
     boundary:=(p_cursor->>'created')::timestamptz;
     boundary_id:=(p_cursor->>'id')::uuid;
     snapshot_at:=(p_cursor->>'as_of')::timestamptz;
     if boundary is null or boundary_id is null or snapshot_at is null or boundary<lo or boundary>=hi
        or boundary>snapshot_at or snapshot_at>statement_timestamp() then raise invalid_parameter_value; end if;
   exception when data_exception then raise exception 'invalid cursor' using errcode='22023';
   end;
 end if;
 return (
   with period as materialized (
     select id,created_at,user_id,kind,state,attempts,claimed_at from public.notifications
     where created_at>=lo and created_at<hi and created_at<=snapshot_at
   ), filtered as materialized (
     select *,state='pending' and created_at<statement_timestamp()-interval '15 minutes' as overdue,
       state='pending' and attempts>=3 and (claimed_at is null or claimed_at<statement_timestamp()-interval '2 minutes') as stalled
     from period where (recipient_id is null or user_id=recipient_id) and (p_kind is null or kind=p_kind)
   ), batch as materialized (
     select * from filtered where (p_state is null or state=p_state) and (not old_only or overdue)
       and (boundary is null or (created_at,id)<(boundary,boundary_id))
     order by created_at desc,id desc limit page_size+1
   ), visible as (
     select * from batch order by created_at desc,id desc limit page_size
   )
   select jsonb_build_object('as_of',snapshot_at,'updated',statement_timestamp(),
     'summary',(select jsonb_build_object('total',count(*),'pending',count(*) filter(where state='pending'),
       'sent',count(*) filter(where state='sent'),'skipped',count(*) filter(where state='skipped'),
       'failed',count(*) filter(where state='failed'),'old',count(*) filter(where overdue),
       'stalled',count(*) filter(where stalled),'oldest',min(created_at) filter(where state='pending')) from filtered),
     'kinds',coalesce((select jsonb_agg(distinct kind order by kind) from period),'[]'),
     'people',case when q is null then '[]'::jsonb else coalesce((select jsonb_agg(x) from (
       select a.id,notification_journal.clean(a.display_name) as name from public.users a
       where a.id in (select user_id from period) and strpos(lower(notification_journal.clean(a.display_name)),lower(q))>0
       order by name,a.id limit 20) x),'[]') end,
     'rows',coalesce((select jsonb_agg(jsonb_build_object(
       'id',v.id,'recipient',v.user_id,'name',notification_journal.clean(a.display_name),
       'kind',v.kind,'state',v.state,'created',v.created_at,'sent',n.sent_at,'attempts',v.attempts,
       'old',v.overdue,'stalled',v.stalled,'reason',notification_journal.reason(n.last_error),
       'preview',left(regexp_replace(notification_journal.clean(n.text),'[[:space:]]+',' ','g'),80))
       order by v.created_at desc,v.id desc)
       from visible v join public.notifications n on n.id=v.id join public.users a on a.id=v.user_id),'[]'),
     'next_cursor',case when (select count(*) from batch)>page_size then
       (select jsonb_build_object('created',created_at,'id',id,'as_of',snapshot_at)
        from visible order by created_at,id limit 1) end)
 );
end $$;

create function public.notification_journal_detail(notification_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.current_user_id() is null or public.is_admin() is not true then
   raise exception 'forbidden' using errcode='42501';
 end if;
 return (select jsonb_build_object('id',n.id,'recipient',n.user_id,'name',notification_journal.clean(a.display_name),
   'kind',n.kind,'state',n.state,'created',n.created_at,'sent',n.sent_at,'attempts',n.attempts,
   'claimed',n.claimed_at,'checks',n.consent_check_attempts,'reason',notification_journal.reason(n.last_error),
   'body',notification_journal.clean(n.text),
   'diagnostic',case when notification_journal.reason(n.last_error)<>'unknown' then notification_journal.clean(n.last_error) end)
   from public.notifications n join public.users a on a.id=n.user_id where n.id=notification_id);
end $$;
revoke all on function public.notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer),
 public.notification_journal_detail(uuid) from public,anon,authenticated,service_role;
grant execute on function public.notification_journal_page(date,date,text,text,uuid,boolean,text,jsonb,integer),
 public.notification_journal_detail(uuid) to authenticated;
commit;
