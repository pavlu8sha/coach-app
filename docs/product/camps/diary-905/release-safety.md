# Camp diary 0324 — guarded backup and release

Internal candidate only. The existing manual encrypted backup tools add the exact
`diary` schema to the same exported read-only snapshot as public data, **only**
when its schema, RPCs, RLS/ACL, immutable history triggers and identity sequence
match the reviewed contract. The encrypted manifest includes one count and
SHA-256 per approved table (14); no raw diary rows or scores are written to logs.
Historical manifests without diary metadata remain supported only when the
archive and restored catalog contain no diary objects. A disabled diary still
has its immutable history and must be backed up.

## Registry-only dependency integrated

The separate 0240 encrypted companion restores exactly `owner_private.grants`
with the five canonical helpers, indexes, constraints, triggers and private ACL.
It is a prerequisite whenever diary data exists. No full owner_private schema
or finance tables are dumped. Public owner_me and original owner-grant
audit remain in the main archive; registry and public audit checksums are
from the same exported snapshot. Triggers are installed after data so the
restored registry never duplicates its audit.

The isolated encrypted proof must restore **actual** registry rows, not a
substitute or empty helper. Check active owners in their own club only,
revoked and super_admin/ordinary admin without owner access, diary owner
and exact current family snapshot, immutable version 1/2, audit/outbox,
private ACL and safe identity sequence. A concurrent later diary publication
and unrelated owner revocation after export must remain outside BOTH restored
components; the snapshot is historical. Missing/corrupt/undeclared registry
or a wrong diary hash must refuse success. No real archive, token, Telegram
transport or production database is used.

## Rollback / resume

Do not run these procedures without explicit authorization and a reviewed
deployment window. Return the prior client and stop/drain notification workers
before soft-disable. The exact-source guard must pass. Revoke only diary client
RPC grants and terminally skip pending diary notifications; retain all diary
rows, versions, snapshots, preferences and outbox. Generic notification lease
behavior remains compatible with both Edge versions. A disabled diary is
`UNKNOWN` for application preflight and `DISABLED` for encrypted backups.
Do not reapply CREATE SCHEMA or delete history.

Before explicit resume: exact disabled contract, validated isolated encrypted
restore including owner registry, compatible Edge renewing v2, no pending old
diary notifications, operator approval. The resume SQL grants exactly six
client RPC signatures. Dormant guest apply stays denied. Old skipped rows
are never requeued; a future owner correction/publication is a distinct
logical notification version.

## Proof required before release

- Native disposable PostgreSQL, exact commit, strict focused pgTAP plus full DB
  suite; PostgREST role checks; fake local Telegram transport only.
- Run encrypted synthetic backup tests with a dedicated local
  `BACKUP_IT_PG_URL` and native psql/pg_dump/pg_restore/age tooling; no hosted
  service or production secrets.
- Both UI themes and mobile routes; exact current master and old-client/Edge
  compatibility. Actual native encrypted integrated proof and explicit migration approval
  still gate production. No automatic backup machine or schedule is configured.
- Diary queue still uses existing generic at-least-once retries: one logical
  outbox row per publication/recipient does not mean one physical Telegram
  delivery under ambiguous network failures. This candidate adds exact claimed
  chat and current consent/identity validation, not a new delivery policy.
