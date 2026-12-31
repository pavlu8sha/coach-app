# Positive allowlist: only owner_private.grants, never owner_private finance.
BEGIN {
  wanted["TABLE owner_private grants"]=1
  wanted["TABLE DATA owner_private grants"]=1
  wanted["ROW SECURITY owner_private grants"]=1
  wanted["CONSTRAINT owner_private grants grants_pkey"]=1
  wanted["FK CONSTRAINT owner_private grants grants_user_id_fkey"]=1
  wanted["FK CONSTRAINT owner_private grants grants_club_id_fkey"]=1
  wanted["INDEX owner_private grants_club_idx"]=1
  wanted["INDEX owner_private grants_owner_active_uq"]=1
  wanted["INDEX owner_private grants_super_active_uq"]=1
  wanted["TRIGGER owner_private grants grants_guard"]=1
  wanted["TRIGGER owner_private grants grants_truncate_guard"]=1
  wanted["TRIGGER owner_private grants grants_audit"]=1
  # pg_dump may emit an explicit owner-only table ACL; validate effective ACL after restore.
  optional["ACL owner_private TABLE grants"]=1
}
NF==0 || /^;/ { next }
{
  if($1!~/^[0-9]+;$/ || $2!~/^[0-9]+$/ || $3!~/^[0-9]+$/ || $NF!~/^[A-Za-z_][A-Za-z_0-9]*$/){bad=1;next}
  k=$4; for(i=5;i<NF;i++)k=k " " $i
  if((!(k in wanted)&&!(k in optional)) || ++seen[k]!=1)bad=1
}
END {for(k in wanted)if(seen[k]!=1)bad=1;exit bad?1:0}
