# 0240 registry companion. No public/finance data is copied here.
owner_main_markers() {
  LC_ALL=C grep -Eq ' FUNCTION public owner_me\(\)( |$)' "$1"
}
owner_toc_ok() {
  LC_ALL=C "$PG_RESTORE" -l "$1" | LC_ALL=C awk -f "$SCRIPT_DIR/backup-owner-grants-toc.awk"
}
valid_owner_rows() {
  [[ "$1" =~ ^(0|[1-9][0-9]*)\|[0-9a-f]{64}\|(0|[1-9][0-9]*)\|[0-9a-f]{64}$ ]]
}
