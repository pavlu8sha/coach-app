# 0405 resides in the existing encrypted public archive, not a sidecar.
equipment_identity_toc_marker() {
  LC_ALL=C grep -Eq ' (TABLE( DATA)? public equipment_products( |$)|FUNCTION public equipment_product_identity_sync\(|TRIGGER public equipment_catalog equipment_product_identity_sync( |$)|(FK )?CONSTRAINT public equipment_products( |$)|ROW SECURITY public equipment_products( |$)|ACL public (TABLE equipment_products( |$)|FUNCTION equipment_product_identity_sync\())' "$1"
}
equipment_photo_toc_marker() {
  LC_ALL=C grep -Eq ' (TABLE( DATA)? public equipment_product_photos( |$)|FUNCTION public eq_photo_(set|remove|list|get)\()' "$1"
}
equipment_identity_toc_ok() {
  # Exact essential TOC entries; restored catalog attestation checks RLS/ACL,
  # all constraints/index validity, default and the exact trigger body/shape.
  LC_ALL=C awk '
    $4=="TABLE" && $5=="public" && $6=="equipment_products" { table++ }
    $4=="TABLE" && $5=="DATA" && $6=="public" && $7=="equipment_products" { data++ }
    $4=="TABLE" && $5=="DATA" && $6=="public" && $7=="equipment_catalog" { anchor++ }
    $4=="FUNCTION" && $5=="public" && $6=="equipment_product_identity_sync()" { fn++ }
    $4=="TRIGGER" && $5=="public" && $6=="equipment_catalog" && $7=="equipment_product_identity_sync" { trg++ }
    $4=="CONSTRAINT" && $5=="public" && $6=="equipment_products" {
      if($7=="equipment_products_pkey") pk++;
      else if($7=="equipment_products_club_key_unique") uk++;
      else if($7=="equipment_products_club_id_unique") ui++;
      else bad=1
    }
    $4=="FK" && $5=="CONSTRAINT" && $6=="public" && $7=="equipment_products" {
      if($8=="equipment_products_club_id_fkey") fk++; else bad=1
    }
    END { if(bad||table!=1||data!=1||anchor!=1||fn!=1||trg!=1||pk!=1||uk!=1||ui!=1||fk!=1) exit 1 }' "$1"
}
equipment_identity_state_valid() {
  [ "$1" = ABSENT ] || [[ "$1" =~ ^PRESENT\|(0|[1-9][0-9]*)\|[0-9a-f]{64}\|(0|[1-9][0-9]*)\|[0-9a-f]{64}$ ]]
}
equipment_identity_manifest_read() {
  # Historical manifest without the field is accepted only if TOC and restored
  # state are both absent. Reject duplicate, malformed or unknown 0405 metadata.
  LC_ALL=C awk '
    /^# equipment0405: / { n++; state=substr($0,length("# equipment0405: ")+1); next }
    /^# equipment0405([_:[:space:]]|$)/ { bad=1 }
    END { if(bad||n>1) exit 1; print n ? state : "ABSENT" }' "$1"
}
