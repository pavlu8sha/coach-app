# Shared 0351 companion contract. Only source this file from the backup/restore programs.
waiver_main_markers() {
  LC_ALL=C grep -Eq ' (FUNCTION public (service_waive_state|extra_waive|own_visit_waive)\(|TRIGGER public (extra_bookings extra_keep_active_waiver|own_visits own_visit_keep_active_waiver)( |$)|POLICY public audit_log audit_service_waiver_club( |$))' "$1"
}
waiver_main_private_schema() {
  LC_ALL=C grep -Eq ' (SCHEMA - owner_private|TABLE( DATA)? owner_private |FUNCTION owner_private )' "$1"
}
waiver_toc_ok() {
  LC_ALL=C "$PG_RESTORE" -l "$1" | LC_ALL=C awk -f "$SCRIPT_DIR/backup-waiver-toc.awk"
}
valid_waiver_rows() {
  [[ "$1" =~ ^(0|[1-9][0-9]*)\|(0|[1-9][0-9]*)\|(0|[1-9][0-9]*)$ ]]
}
manifest_field() {
  awk -v prefix="# $1: " '
    index($0,prefix)==1 { print substr($0,length(prefix)+1); n++ }
    END { if (n>1) exit 1 }' "$2"
}
