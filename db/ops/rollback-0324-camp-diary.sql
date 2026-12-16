-- После возврата предыдущего клиента. Сохраняет историю, согласия и опубликованные версии.
begin;
revoke execute on function public.camp_diary_list(),public.camp_diary_read(uuid),public.camp_diary_family(uuid),
 public.camp_diary_write(uuid,int,uuid,text,jsonb),public.camp_diary_consent(uuid,boolean),public.camp_diary_pending(uuid),
 public.camp_diary_apply(uuid,text,date,text,text,uuid,boolean) from authenticated;
update public.notifications set state='skipped',last_error='diary rollback' where kind='camp_diary' and state='pending';
commit;
