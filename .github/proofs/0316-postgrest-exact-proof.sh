#!/usr/bin/env bash
# Standalone hosted proof only. No production data, external Telegram calls, or app credentials.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
test "${GITHUB_ACTIONS:-}" = true
test "$(git rev-parse HEAD)" = 74a38a9a7e9f4b043aa3d0100d067fc04f6587c3
test "$(git rev-parse HEAD^{tree})" = d3fcbba9bba7f46236a8efe2cc73e80f629d2fe2
unset PGHOST PGHOSTADDR PGSERVICE PGDATABASE PGPASSWORD
export PGUSER=runner PGPORT=5432
. scripts/lib/local-db-guard.sh
local_db_guard psql
db="proof1160_test_${BASHPID}_${RANDOM}"
role="proof1160_auth_${BASHPID}_${RANDOM}"
container="proof1160-${BASHPID}-${RANDOM}"
password="synthetic-1160-postgrest-password"
secret="synthetic-1160-only-hmac-secret-2026-proof"
created_db=false; created_role=false
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
admin() { psql -XqAt -v ON_ERROR_STOP=1 -d postgres "$@"; }
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  if $created_db; then admin -c "drop database \"$db\""; fi
  if $created_role; then admin -c "drop role \"$role\""; fi
}
trap cleanup EXIT
admin -c "create database \"$db\""; created_db=true
q -f db/tests/setup_local.sql >/dev/null
for f in db/migrations/*.sql; do q -f "$f" >/dev/null; done
q -f db/ops/preflight.sql | grep -E '^0316_manual_parent_telegram\|t\|APPLIED\|'
admin -c "create role \"$role\" login noinherit password '$password'"; created_role=true
admin -c "grant anon, authenticated, service_role to \"$role\""
q -c "grant usage on schema public to \"$role\""
q <<'SQL'
insert into clubs(id,name) values('00000000-0000-0000-0000-000000006901','Synthetic proof A'),('00000000-0000-0000-0000-000000006902','Synthetic proof B');
insert into groups(id,club_id,name) values
 ('00000000-0000-0000-0000-000000006903','00000000-0000-0000-0000-000000006901','Synthetic Group'),
 ('00000000-0000-0000-0000-000000006904','00000000-0000-0000-0000-000000006902','Synthetic Group B');
insert into users(id,telegram_id,is_admin,club_id,telegram_username) values
 ('00000000-0000-0000-0000-000000006910',699910,true,'00000000-0000-0000-0000-000000006901',null),
 ('00000000-0000-0000-0000-000000006911',699911,true,'00000000-0000-0000-0000-000000006902',null),
 ('00000000-0000-0000-0000-000000006912',699912,false,'00000000-0000-0000-0000-000000006901',null),
 ('00000000-0000-0000-0000-000000006913',699913,false,'00000000-0000-0000-0000-000000006901','Synthetic699Proof');
insert into coach_groups(user_id,group_id) values('00000000-0000-0000-0000-000000006912','00000000-0000-0000-0000-000000006903');
insert into players(id,club_id,group_id,full_name,status) values
 ('00000000-0000-0000-0000-000000006920','00000000-0000-0000-0000-000000006901','00000000-0000-0000-0000-000000006903','Synthetic Player','active'),
 ('00000000-0000-0000-0000-000000006921','00000000-0000-0000-0000-000000006901',null,'Synthetic no group','active');
insert into consent_versions(version,coach_contacts) values('synthetic-699-http',true);
SQL
docker run --rm -d --name "$container" --network host \
 -e PGRST_DB_URI="postgresql://$role:$password@127.0.0.1:5432/$db" \
 -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
 -e PGRST_JWT_SECRET="$secret" -e PGRST_SERVER_HOST=127.0.0.1 -e PGRST_SERVER_PORT=30916 \
 ghcr.io/postgrest/postgrest:v16.8@sha256:5098cf05ce4a0fbbccff855f8d3c05238187db1698267e5d8af0281e24533337 >/dev/null
for t in $(seq 1 50); do
  if curl -fsS http://127.0.0.1:30916/ >/dev/null; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:30916/ >/dev/null
export SYNTHETIC_DB="$db" SYNTHETIC_JWT_SECRET="$secret"
python3 - <<'PY'
import base64,hashlib,hmac,json,os,subprocess,time,urllib.request,urllib.error
BASE='http://127.0.0.1:30916'
def uid(n): return f'00000000-0000-0000-0000-0000000069{n:02d}'
def b64(value): return base64.urlsafe_b64encode(value).decode().rstrip('=')
def token(n,role='authenticated'):
    head=b64(json.dumps({'alg':'HS256','typ':'JWT'}).encode())
    body=b64(json.dumps({'role':role,'sub':uid(n),'exp':int(time.time())+600}).encode())
    signature=b64(hmac.new(os.environ['SYNTHETIC_JWT_SECRET'].encode(),f'{head}.{body}'.encode(),hashlib.sha256).digest())
    return f'{head}.{body}.{signature}'
def call(path,body=None,actor=None,role='authenticated'):
    headers={'Content-Type':'application/json'}
    if actor is not None: headers['Authorization']='Bearer '+token(actor,role)
    req=urllib.request.Request(BASE+path,data=None if body is None else json.dumps(body).encode(),headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=10) as res:
            return res.status,json.load(res)
    except urllib.error.HTTPError as exc: return exc.code,json.load(exc)
def notification_snapshot():
    # Entire disposable queue, including state, body, lease and all other columns.
    # Do not print any notification contents: compare only a count and digest.
    return sql("select count(*)::text || '|' || md5(coalesce(jsonb_agg(to_jsonb(n) order by n.id)::text,'[]')) from public.notifications n")
def contact(action='status',p=20,who=10,role='authenticated',club=1,**kwargs):
    before=notification_snapshot()
    result=call('/rpc/player_manual_telegram_contact',{'p_player':uid(p),'p_club':None if club is None else uid(club),'p_action':action,**kwargs},who,role)
    assert notification_snapshot()==before, f'manual contact {action} changed notification queue'
    if result[0]==200:
        assert result[1].get('club_id')==uid(club),result
    return result
def ok(r,state=None):
    assert r[0]==200,r
    if state is not None: assert r[1].get('state')==state,r
    return r[1]
def denied(r):
    assert r[0] in (401,403,404),r
def forbidden(r):
    assert r[0]==403 and r[1].get('code')=='42501',r
def sql(stmt):
    return subprocess.check_output(['psql','-XqAt','-v','ON_ERROR_STOP=1','-d',os.environ['SYNTHETIC_DB'],'-c',stmt],text=True).strip()
def ticket(): return ok(contact())['source_version']
def confirm(t=None,name='Synthetic699Proof'):
    return contact('confirm',p_username=name,p_confirmed=True,p_source_version=t or ticket())
def noaddress(r):
    value=ok(r); assert 'username' not in value,value
    return value
def done(label): print('ok - '+label,flush=True)
# 0031 coach_groups_notify legitimately enqueues one coach_assigned fixture notice.
assert sql(f"select count(*) from public.notifications where user_id='{uid(12)}' and kind='coach_assigned'")=='1'
assert sql("select count(*) from public.notifications where state='sent' or sent_at is not null")=='0'
# No permission for no auth, service role, other club/admin, coach, parent or ungrouped.
denied(contact(who=None)); denied(contact(who=10,role='service_role'))
for who in (11,12,13): forbidden(contact('open',who=who))
forbidden(contact('open',p=21))
forbidden(contact('status',club=None))
forbidden(contact('status',club=2))
forbidden(contact('status',who=11,club=2))
before=notification_snapshot()
assert call('/rpc/player_manual_telegram_contact',{'p_player':uid(20),'p_action':'open'},10)[0]==404
assert notification_snapshot()==before
for path in ('/player_manual_telegram','/player_manual_telegram_source'):
    denied(call(path,actor=10)); denied(call(path,actor=13)); denied(call(path,actor=10,role='service_role'))
done('scope and private table ACL')
# Manual confirmation independent of Telegram identity, never returns username in status.
old=ticket(); assert noaddress(contact('open'))['state']=='missing'
bad=contact('confirm',p_username='https://t.me/not-a-handle',p_confirmed=True,p_source_version=old)
assert bad[0]==400 and bad[1].get('code')=='22023',bad
bad=contact('confirm',p_username='Synthetic699Proof',p_confirmed=False,p_source_version=old)
assert bad[0]==400 and bad[1].get('code')=='22023',bad
ok(confirm(old),'ready')
assert noaddress(contact())['state']=='ready'
assert ok(contact('open'),'ready')['username']=='Synthetic699Proof'
ok(confirm(old),'stale')
done('manual confirmation and stale ticket')
# The owner may change permissions while the same UID is in a staff route.
sql(f"update public.users set is_admin=false where id='{uid(10)}'")
for action in ('status','open','confirm','revoke'): forbidden(contact(action))
sql(f"update public.users set is_admin=true where id='{uid(10)}'")
# Both actor and player move to B: the old explicit A scope must not work.
old=ticket()
sql(f"update public.players set club_id='{uid(2)}',group_id='{uid(4)}' where id='{uid(20)}'")
sql(f"update public.users set club_id='{uid(2)}' where id='{uid(10)}'")
for action in ('status','open','confirm','revoke'): forbidden(contact(action))
assert noaddress(contact('status',club=2))['state']=='missing'
sql(f"update public.players set club_id='{uid(1)}',group_id='{uid(3)}' where id='{uid(20)}'")
sql(f"update public.users set club_id='{uid(1)}' where id='{uid(10)}'")
assert 'username' not in ok(contact('open'))
ok(confirm(old),'stale')
ok(confirm(),'ready')
done('explicit expected club and role guard before any mutation; same-UID player/actor ABA requires fresh ticket')
# Exact threshold, no real passage of time required; synthetic record only.
sql(f"update public.player_manual_telegram set confirmed_at=statement_timestamp()-interval '90 days' where player_id='{uid(20)}'")
assert noaddress(contact('open'))['state']=='expired'
ok(confirm(),'ready')
done('90-day expiry')
# Link insertion invalidates offline confirmation, and account rename ABA invalidates again.
old=ticket()
sql(f"insert into public.player_guardians(player_id,user_id,consent_version,consent_given_at) values('{uid(20)}','{uid(13)}','synthetic-699-http',now())")
assert noaddress(contact('open'))['state']=='revoked'
ok(confirm(old),'stale')
ok(confirm(),'ready')
old=ticket()
sql(f"update public.users set telegram_username='Synthetic699Renamed' where id='{uid(13)}'")
sql(f"update public.users set telegram_username='Synthetic699Proof' where id='{uid(13)}'")
assert 'username' not in ok(contact('open'))
ok(confirm(old),'stale')
ok(confirm(),'ready')
done('link and rename ABA')
# Linked guardian club is explicit and part of the current consent source.
old=ticket()
sql(f"update public.users set club_id='{uid(2)}' where id='{uid(13)}'")
assert noaddress(contact('open'))['state']=='blocked'
ok(confirm(old),'blocked')
sql(f"update public.users set club_id='{uid(1)}' where id='{uid(13)}'")
assert 'username' not in ok(contact('open'))
ok(confirm(old),'stale')
ok(confirm(),'ready')
old=ticket()
sql(f"update public.users set club_id=null where id='{uid(13)}'")
assert noaddress(contact('open'))['state']=='blocked'
sql(f"update public.users set club_id='{uid(1)}' where id='{uid(13)}'")
assert 'username' not in ok(contact('open'))
ok(confirm(old),'stale')
ok(confirm(),'ready')
done('guardian foreign/null club never becomes offline; A-B-A and null-A scrub handle and invalidate ticket')
# Canonical child identity wins over stale guardian consent; chosen role alone
# does not. A child binding is authoritative even if UI shows parent.
sql(f"update public.users set chosen_role='child' where id='{uid(13)}'")
ok(confirm(),'ready')
old=ticket()
sql(f"update public.users set chosen_role='parent' where id='{uid(13)}'")
sql(f"insert into public.child_links(user_id,player_id) values('{uid(13)}','{uid(21)}')")
assert noaddress(contact('open'))['state']=='blocked'
ok(confirm(old),'blocked')
assert sql(f"select username is null and revoked_at is not null from public.player_manual_telegram where player_id='{uid(20)}'")=='t'
sql(f"delete from public.child_links where user_id='{uid(13)}'")
assert 'username' not in ok(contact('open'))
ok(confirm(old),'stale')
ok(confirm(),'ready')
old=ticket()
sql(f"begin; insert into public.child_links(user_id,player_id) values('{uid(13)}','{uid(21)}'); delete from public.child_links where user_id='{uid(13)}'; commit;")
assert 'username' not in ok(contact('open'))
ok(confirm(old),'stale')
ok(confirm(),'ready')
done('authoritative child link blocks stale guardian regardless of chosen role; same-transaction child ABA scrubs and invalidates')
# Unlink and rebind never restores old handle; explicit new confirmation required.
old=ticket()
sql(f"delete from public.player_guardians where player_id='{uid(20)}' and user_id='{uid(13)}'")
assert noaddress(contact('open'))['state']=='blocked'
ok(confirm(old),'blocked')
sql(f"insert into public.player_guardians(player_id,user_id,consent_version,consent_given_at) values('{uid(20)}','{uid(13)}','synthetic-699-http',now())")
assert 'username' not in ok(contact('open'))
ok(confirm(),'ready')
done('unlink and rebind')
# Real legacy consent withdrawal blocks even known handle.
previous=ticket()
sql(f"update public.player_guardians set consent_revoked_at=now() where player_id='{uid(20)}' and user_id='{uid(13)}'")
assert noaddress(contact('open'))['state']=='blocked'
blocked=noaddress(contact())
assert blocked['state']=='blocked' and 'source_version' not in blocked,blocked
ok(confirm(previous),'blocked'); forbidden(contact('revoke',who=11))
ok(contact('revoke'),'revoked')
assert sql(f"select username is null and revoked_at is not null from public.player_manual_telegram where player_id='{uid(20)}'")=='t'
assert sql("select count(*) from public.audit_log where action like 'parent_telegram.%' and (before::text ilike '%Synthetic699Proof%' or after::text ilike '%Synthetic699Proof%')")=='0'
assert sql("select count(*) from public.notifications where state='sent' or sent_at is not null")=='0'
done('consent withdrawal, revoke, audit privacy, entire notification queue unchanged for every manual RPC; no sends')
PY
