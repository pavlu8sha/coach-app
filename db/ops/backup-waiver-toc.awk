# Positive allowlist for the 0351 companion pg_dump archive. Input LC_ALL=C pg_restore -l.
# All real entries must be selected below exactly once; comments/header lines are not objects.
BEGIN {
  split("extra_waivers own_visit_waivers service_waiver_audit", tables)
  for (i in tables) {
    t=tables[i]
    wanted["TABLE owner_private " t]=1
    wanted["TABLE DATA owner_private " t]=1
    wanted["ROW SECURITY owner_private " t]=1
    wanted["CONSTRAINT owner_private " t " " t "_pkey"]=1
  }
  wanted["FK CONSTRAINT owner_private extra_waivers extra_waivers_actor_id_fkey"]=1
  wanted["FK CONSTRAINT owner_private extra_waivers extra_waivers_session_id_player_id_fkey"]=1
  wanted["FK CONSTRAINT owner_private own_visit_waivers own_visit_waivers_actor_id_fkey"]=1
  wanted["FK CONSTRAINT owner_private own_visit_waivers own_visit_waivers_session_id_player_id_fkey"]=1
  wanted["FK CONSTRAINT owner_private service_waiver_audit service_waiver_audit_event_id_fkey"]=1
}
NF == 0 || /^;/ { next }
{
  if ($1 !~ /^[0-9]+;$/ || $2 !~ /^[0-9]+$/ || $3 !~ /^[0-9]+$/) { invalid=1; next }
  k=$4
  # Last field is the producer's owner. Quoted or unusual owners are rejected, not guessed.
  if ($NF !~ /^[A-Za-z_][A-Za-z_0-9]*$/) { invalid=1; next }
  for (i=5; i<NF; i++) k=k " " $i
  if (!(k in wanted) || ++seen[k] != 1) invalid=1
}
END {
  for (k in wanted) if (seen[k] != 1) invalid=1
  exit invalid ? 1 : 0
}
