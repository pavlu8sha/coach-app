# Exact 0324 companion metadata. Sourced by existing encrypted backup tools only.
diary_toc_marker() {
  LC_ALL=C grep -Eq ' (SCHEMA - diary( |$)|TABLE( DATA)? diary |SEQUENCE( SET| OWNED BY)? diary |FUNCTION diary |FUNCTION public (camp_diary_|renew_notifications_v2\()|TRIGGER public camp_applications diary_guest( |$))' "$1"
}
diary_toc_ok() {
  LC_ALL=C awk '
    BEGIN { split("application_consent audit books categories departures marks moves outbox preferences presence publications snapshots staff units", names, " "); for(i in names) wanted[names[i]]=1; split("copy_choice daily days eligible family_rows immutable notify_allowed place publish ranking related role_for warning_summary",fs," "); for(i in fs) fn[fs[i]]=1; split("camp_diary_apply camp_diary_consent camp_diary_family camp_diary_list camp_diary_pending camp_diary_read camp_diary_write renew_notifications renew_notifications_v2", ps," "); for(i in ps) pub[ps[i]]=1 }
    $4=="SCHEMA" && $5=="-" && $6=="diary" { schema++ }
    $4=="TABLE" && $5=="diary" { if(!($6 in wanted)) bad=1; tables[$6]++ }
    $4=="TABLE" && $5=="DATA" && $6=="diary" { if(!($7 in wanted)) bad=1; data[$7]++ }
    $4=="SEQUENCE" && $5=="diary" { if($6!="categories_seq_seq") bad=1; seq++ }
    $4=="SEQUENCE" && $5=="SET" && $6=="diary" { if($7!="categories_seq_seq") bad=1; seqset++ }
    $4=="FUNCTION" && $5=="diary" { n=$6; sub(/\(.*/,"",n); if(!(n in fn)) bad=1; fun[n]++ }
    $4=="FUNCTION" && $5=="public" && ($6~/^camp_diary_/ || $6~/^renew_notifications(_v2)?\(/) { n=$6; sub(/\(.*/,"",n); if(!(n in pub)) bad=1; pfun[n]++ }
    ($4~/^(VIEW|TYPE|DOMAIN|PROCEDURE|AGGREGATE|OPERATOR|RULE|POLICY|INDEX)$/ && $5=="diary") || (($4=="MATERIALIZED" || $4=="FOREIGN") && $6=="diary") { bad=1 }
    END { if(schema!=1 || seq!=1 || seqset!=1 || bad) exit 1; for(t in wanted) if(tables[t]!=1 || data[t]!=1) exit 1; for(n in fn) if(fun[n]!=1) exit 1; for(n in pub) if(pfun[n]!=1) exit 1 }' "$1"
}
diary_state_valid() {
  printf '%s\n' "$1" | LC_ALL=C awk -F'|' '
    BEGIN { split("application_consent audit books categories departures marks moves outbox preferences presence publications snapshots staff units",names, " "); for(i in names) wanted[names[i]]=1 }
    NR==1 { if($0=="ABSENT") absent=1; else if(NF!=2||($1!="PRESENT"&&$1!="DISABLED")||length($2)!=64||$2!~/^[0-9a-f]+$/) bad=1; next }
    $0=="SEQUENCE_OK" { sequence++; if(NR!=16) bad=1; next }
    NF!=3||!($1 in wanted)||seen[$1]++||$2!~/^(0|[1-9][0-9]*)$/||length($3)!=64||$3!~/^[0-9a-f]+$/ { bad=1 }
    END { if(bad) exit 1; if(absent) { if(NR!=1) exit 1; exit 0 }; if(NR!=16||sequence!=1) exit 1; for(t in wanted) if(seen[t]!=1) exit 1 }'
}
diary_manifest_write() {
  printf '%s\n' "$1" | LC_ALL=C awk 'NR==1{print "# diary0324: " $0;next} $0=="SEQUENCE_OK"{print "# diary0324_sequence: OK";next} {print "# diary0324_row: " $0}'
}
diary_manifest_read() {
  LC_ALL=C awk '
    /^# diary0324: /{header++; state=substr($0,length("# diary0324: ")+1);next}
    /^# diary0324_row: /{row[++n]=substr($0,length("# diary0324_row: ")+1);next}
    /^# diary0324_sequence: /{seq++; if($0!="# diary0324_sequence: OK") bad=1;next}
    /^# diary0324([_:[:space:]]|$)/{bad=1}
    END {
      if(bad||header>1||seq>1||(!header&&(n||seq))) exit 1;
      if(!header){print "ABSENT";exit 0}
      print state; for(i=1;i<=n;i++) print row[i]; if(seq) print "SEQUENCE_OK"
    }' "$1"
}
