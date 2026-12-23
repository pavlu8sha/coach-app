# #1329: scoped identity foundation (0427, no photo writes)

This is a separate read-only prerequisite. It does not implement photo upload,
replace, delete, display, change prices, size options or order payloads. Do not
close #1329 on this release alone. Keep old #1340 / 0357 on HOLD.

* Confirm 0405 and its exact closed table ACL, current scoped catalog and
  encrypted UUID restore proof. 0427 adds only one RPC, no table grants.
* `equipment_catalog_identity(p_club uuid,p_player uuid)` requires the exact
  explicit current user's club. Null player means global catalog administrator
  (actual `users.is_admin`); nonnull means explicit active child of same club
  with actual guardian link and current consent. No single-club fallback, no
  automatic owner/coach/location-admin grant, no anonymous or service access.
* The stable result attests club, selected child, Tbilisi catalog date and exact
  existing product UUID, catalog key, latest available dated price row UUID,
  date and price from one snapshot. Future-only, retired and foreign entries
  are absent. An incomplete mapping fails closed.
* No callers in this tranche. In the next web release pass expected club from
  current App profile and exact selected child into the hook. Pin verified JWT,
  clear data on route/account/club/child changes; compare returned club, child
  and exact current catalog row before applying identity. Current legacy
  `today()` is device-local, whereas this bridge uses Tbilisi: if date/row
  differs don't associate a custom photo via key or guess. Keep current price
  and order flow unchanged; static fallback when old database or identity
  unconfirmed. For multiple children share bounded metadata/fetches only
  across verified same-scope children; at least one valid selected child must
  authorize each view, not a global cached mapping. No public signed URLs.
* 0363 restrictive isolation now scopes equipment_catalog by legacy my_club;
  0376 writes price into actor's club. 0388 permits anonymous read only for
  Kickstart's preexisting club showcase slots; 0389 player photo uses explicit
  public card token and parent consent. Neither policy authorizes product
  photos. 0421 owner rights setup is not equivalent to catalog administration.
* Native full pgTAP and immediate contract registry require direct/cross-club
  tests; clone test checks ACL drift, rollback/reapply, unexpected photo table
  refusal, and unchanged encrypted identity snapshot digest. Verify loopback
  actual PostgREST authenticated roles before release. No production data.
* Rollback order: 0427 before 0405. 0427 refuses if photo table/dependency or
  unexpected body exists; no product rows are dropped. No identity mapping
  persistence until the photo tranche, whose backup changes must precede it.
