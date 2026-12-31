-- 0324 exact diary archive contract; read-only, no row values leave the database.
-- Generated from the reviewed C schema; native PG validation is required before release.
-- 0420 и 0428 меняют только тело camp_diary_write; все известные версии (28e40adb из 0324, 528ca784 из 0420, 48228551 из 0428) дают один контракт.
-- 0429 подставляет в функции дневника пояс клуба: сравнение идет с телом до подстановки.
set search_path=pg_catalog;
set timezone='UTC';
set datestyle='ISO,YMD';
with expected(j) as (values ($contract$
{
  "tables": {
    "audit": "camp:uuid:1::|revision:integer:1::|actor:uuid:1::|request:uuid:1::|operation:text:1::|body:jsonb:1::|previous:jsonb:0::|created:timestamp with time zone:1::clock_timestamp()",
    "books": "camp:uuid:1::|club:uuid:1::|revision:integer:1::0|version:integer:1::0|phase:text:1::'draft'::text|reason:text:0::",
    "marks": "camp:uuid:1::|nomination:uuid:1::|subject:uuid:1::|day:date:1::|author:uuid:1::|value:integer:0::",
    "moves": "camp:uuid:1::|participant:uuid:1::|kind:text:1::|day:date:1::|unit:uuid:0::",
    "staff": "camp:uuid:1::|trainer:uuid:1::|account:uuid:1::|enabled:boolean:1::",
    "units": "id:uuid:1::gen_random_uuid()|camp:uuid:1::|kind:text:1::|name:text:1::",
    "outbox": "camp:uuid:1::|version:integer:1::|recipient:uuid:1::|notification:uuid:1::gen_random_uuid()",
    "presence": "camp:uuid:1::|participant:uuid:1::|day:date:1::|present:boolean:1::",
    "snapshots": "camp:uuid:1::|version:integer:1::|participant:uuid:1::|player:uuid:0::|guest_owner:uuid:0::|results:jsonb:1::",
    "categories": "id:uuid:1::gen_random_uuid()|camp:uuid:1::|seq:bigint:1:a:|name:text:1::|winner:boolean:1::|room:boolean:1::|team:uuid:0::|enabled:boolean:1::true",
    "departures": "camp:uuid:1::|participant:uuid:1::|last_day:date:0::",
    "preferences": "participant:uuid:1::|account:uuid:1::|enabled:boolean:1::|changed:timestamp with time zone:1::now()",
    "publications": "camp:uuid:1::|version:integer:1::|actor:uuid:1::|created:timestamp with time zone:1::clock_timestamp()|reason:text:0::",
    "application_consent": "application:uuid:1::|enabled:boolean:1::|changed:timestamp with time zone:1::now()"
  },
  "relations": "application_consent:r\napplication_consent_pkey:i\naudit:r\naudit_camp_actor_request_key:i\naudit_pkey:i\nbooks:r\nbooks_pkey:i\ncategories:r\ncategories_camp_name_key:i\ncategories_pkey:i\ncategories_seq_seq:S\ndepartures:r\ndepartures_pkey:i\nmarks:r\nmarks_pkey:i\nmoves:r\nmoves_pkey:i\noutbox:r\noutbox_notification_key:i\noutbox_pkey:i\npreferences:r\npreferences_pkey:i\npresence:r\npresence_pkey:i\npublications:r\npublications_pkey:i\nsnapshots:r\nsnapshots_pkey:i\nstaff:r\nstaff_pkey:i\nunits:r\nunits_camp_kind_name_key:i\nunits_pkey:i",
  "constraints": "application_consent:application_consent_application_fkey:f:FOREIGN KEY (application) REFERENCES public.camp_applications(id) ON DELETE CASCADE:1:0:0\napplication_consent:application_consent_pkey:p:PRIMARY KEY (application):1:0:0\naudit:audit_camp_actor_request_key:u:UNIQUE (camp, actor, request):1:0:0\naudit:audit_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\naudit:audit_pkey:p:PRIMARY KEY (camp, revision):1:0:0\nbooks:books_camp_fkey:f:FOREIGN KEY (camp) REFERENCES public.camps(id):1:0:0\nbooks:books_club_fkey:f:FOREIGN KEY (club) REFERENCES public.clubs(id):1:0:0\nbooks:books_phase_check:c:CHECK (phase = ANY (ARRAY['draft'::text, 'ready'::text, 'published'::text, 'correction'::text])):1:0:0\nbooks:books_pkey:p:PRIMARY KEY (camp):1:0:0\ncategories:categories_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\ncategories:categories_camp_name_key:u:UNIQUE (camp, name):1:0:0\ncategories:categories_check:c:CHECK (NOT room OR team IS NULL):1:0:0\ncategories:categories_pkey:p:PRIMARY KEY (id):1:0:0\ncategories:categories_team_fkey:f:FOREIGN KEY (team) REFERENCES diary.units(id):1:0:0\ndepartures:departures_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\ndepartures:departures_participant_fkey:f:FOREIGN KEY (participant) REFERENCES public.camp_participants(id):1:0:0\ndepartures:departures_pkey:p:PRIMARY KEY (camp, participant):1:0:0\nmarks:marks_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\nmarks:marks_nomination_fkey:f:FOREIGN KEY (nomination) REFERENCES diary.categories(id):1:0:0\nmarks:marks_pkey:p:PRIMARY KEY (camp, nomination, subject, day, author):1:0:0\nmarks:marks_value_check:c:CHECK (value >= 1 AND value <= 5):1:0:0\nmoves:moves_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\nmoves:moves_kind_check:c:CHECK (kind = ANY (ARRAY['group'::text, 'room'::text])):1:0:0\nmoves:moves_participant_fkey:f:FOREIGN KEY (participant) REFERENCES public.camp_participants(id):1:0:0\nmoves:moves_pkey:p:PRIMARY KEY (camp, participant, kind, day):1:0:0\nmoves:moves_unit_fkey:f:FOREIGN KEY (unit) REFERENCES diary.units(id):1:0:0\noutbox:outbox_camp_version_fkey:f:FOREIGN KEY (camp, version) REFERENCES diary.publications(camp, version):1:0:0\noutbox:outbox_notification_key:u:UNIQUE (notification):1:0:0\noutbox:outbox_pkey:p:PRIMARY KEY (camp, version, recipient):1:0:0\npreferences:preferences_participant_fkey:f:FOREIGN KEY (participant) REFERENCES public.camp_participants(id):1:0:0\npreferences:preferences_pkey:p:PRIMARY KEY (participant, account):1:0:0\npresence:presence_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\npresence:presence_participant_fkey:f:FOREIGN KEY (participant) REFERENCES public.camp_participants(id):1:0:0\npresence:presence_pkey:p:PRIMARY KEY (camp, participant, day):1:0:0\npublications:publications_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\npublications:publications_pkey:p:PRIMARY KEY (camp, version):1:0:0\nsnapshots:snapshots_camp_version_fkey:f:FOREIGN KEY (camp, version) REFERENCES diary.publications(camp, version):1:0:0\nsnapshots:snapshots_participant_fkey:f:FOREIGN KEY (participant) REFERENCES public.camp_participants(id):1:0:0\nsnapshots:snapshots_pkey:p:PRIMARY KEY (camp, version, participant):1:0:0\nstaff:staff_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\nstaff:staff_pkey:p:PRIMARY KEY (camp, trainer):1:0:0\nstaff:staff_trainer_fkey:f:FOREIGN KEY (trainer) REFERENCES public.trainers(id):1:0:0\nunits:units_camp_fkey:f:FOREIGN KEY (camp) REFERENCES diary.books(camp):1:0:0\nunits:units_camp_kind_name_key:u:UNIQUE (camp, kind, name):1:0:0\nunits:units_kind_check:c:CHECK (kind = ANY (ARRAY['group'::text, 'room'::text])):1:0:0\nunits:units_pkey:p:PRIMARY KEY (id):1:0:0",
  "triggers": "CREATE TRIGGER immutable BEFORE DELETE OR UPDATE OR TRUNCATE ON diary.audit FOR EACH STATEMENT EXECUTE FUNCTION diary.immutable()\nCREATE TRIGGER diary_guest AFTER UPDATE OF participant_id ON public.camp_applications FOR EACH ROW WHEN (new.participant_id IS NOT NULL AND old.participant_id IS NULL) EXECUTE FUNCTION diary.copy_choice()\nCREATE TRIGGER immutable BEFORE DELETE OR UPDATE OR TRUNCATE ON diary.publications FOR EACH STATEMENT EXECUTE FUNCTION diary.immutable()\nCREATE TRIGGER immutable BEFORE DELETE OR UPDATE OR TRUNCATE ON diary.snapshots FOR EACH STATEMENT EXECUTE FUNCTION diary.immutable()",
  "functions": [
    {
      "vol": "v",
      "args": "",
      "hash": "7e0a1ee11182b610d4d2aca7d1d39a2c",
      "kind": "f",
      "lang": "plpgsql",
      "name": "copy_choice",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": true,
      "returns": "trigger",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid",
      "hash": "cd7f5fa0028517416001a76daecc108a",
      "kind": "f",
      "lang": "sql",
      "name": "daily",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "TABLE(nid uuid, subject uuid, day date, team uuid, val numeric, winner boolean)",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid",
      "hash": "1d8f2f6689c766384f49706a06253a06",
      "kind": "f",
      "lang": "sql",
      "name": "days",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "TABLE(participant uuid, day date, team uuid, room uuid, present boolean)",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid, p uuid",
      "hash": "670d80c13d66346d056235135230240b",
      "kind": "f",
      "lang": "sql",
      "name": "eligible",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "boolean",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid",
      "hash": "e7a9fdc956136aff769c43d6ca051fef",
      "kind": "f",
      "lang": "sql",
      "name": "family_rows",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "TABLE(pid uuid, results jsonb)",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "",
      "hash": "ef51b90d242f2b8d7cf1ad814c9a2504",
      "kind": "f",
      "lang": "plpgsql",
      "name": "immutable",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "trigger",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid, v integer, u uuid",
      "hash": "fd10a7d621bc87474077ecadb8c8d80a",
      "kind": "f",
      "lang": "sql",
      "name": "notify_allowed",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "boolean",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid, p uuid, k text, d date",
      "hash": "d94e54028285580ccac503bb77afebd6",
      "kind": "f",
      "lang": "sql",
      "name": "place",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "uuid",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "c uuid, v integer, why text",
      "hash": "2e3fa65b42fd6ce453f328e9608c0851",
      "kind": "f",
      "lang": "plpgsql",
      "name": "publish",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "void",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid",
      "hash": "4893cafac7fcb877a64f85ead46a95bc",
      "kind": "f",
      "lang": "sql",
      "name": "ranking",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "p uuid, u uuid",
      "hash": "c242654b4f1c5e2d5c3da68b06c62e56",
      "kind": "f",
      "lang": "sql",
      "name": "related",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "boolean",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid",
      "hash": "7411a447a7857571d5c8ec3fde98207c",
      "kind": "f",
      "lang": "sql",
      "name": "role_for",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "text",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "c uuid",
      "hash": "3fb2ac7d455f6b63be8a0cddd1d1e282",
      "kind": "f",
      "lang": "sql",
      "name": "warning_summary",
      "config": [
        "search_path=\"\""
      ],
      "schema": "diary",
      "strict": false,
      "definer": false,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "cid uuid, child text, birth date, parent text, phone text, tid uuid, notify_me boolean",
      "hash": "6eafd87561602015dbfc39182a66b6bd",
      "kind": "f",
      "lang": "plpgsql",
      "name": "camp_diary_apply",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "uuid",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "pid uuid, enabled boolean",
      "hash": "7165bfc197e36d687bd2af2ea31dea6d",
      "kind": "f",
      "lang": "plpgsql",
      "name": "camp_diary_consent",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "void",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "cid uuid",
      "hash": "35dd812497f3f6d71c53c9b3ac4bf40a",
      "kind": "f",
      "lang": "plpgsql",
      "name": "camp_diary_family",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "",
      "hash": "816c164ab520feb26153f4c0bb1d3e48",
      "kind": "f",
      "lang": "sql",
      "name": "camp_diary_list",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "cid uuid",
      "hash": "d1181b11376ed40bb4cc64c91b180fdc",
      "kind": "f",
      "lang": "sql",
      "name": "camp_diary_pending",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "s",
      "args": "cid uuid",
      "hash": "3485df6443f6d6acb021780c19ed74a0",
      "kind": "f",
      "lang": "plpgsql",
      "name": "camp_diary_read",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "jsonb",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "cid uuid, expected integer, request_id uuid, op text, payload jsonb",
      "hash": "28e40adb3962402eba61aa75dcc4d054",
      "kind": "f",
      "lang": "plpgsql",
      "name": "camp_diary_write",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "integer",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "i uuid, token uuid",
      "hash": "735ac9600c10862d82cbe6fc4dac52af",
      "kind": "f",
      "lang": "plpgsql",
      "name": "renew_notifications",
      "config": [
        "search_path=public"
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "boolean",
      "parallel": "u",
      "leakproof": false
    },
    {
      "vol": "v",
      "args": "i uuid, token uuid, expected_chat bigint",
      "hash": "df3dd5e39bca5ad85d26636060582995",
      "kind": "f",
      "lang": "plpgsql",
      "name": "renew_notifications_v2",
      "config": [
        "search_path=\"\""
      ],
      "schema": "public",
      "strict": false,
      "definer": true,
      "returns": "boolean",
      "parallel": "u",
      "leakproof": false
    }
  ],
  "indexes": "CREATE UNIQUE INDEX application_consent_pkey ON diary.application_consent USING btree (application)\nCREATE UNIQUE INDEX audit_camp_actor_request_key ON diary.audit USING btree (camp, actor, request)\nCREATE UNIQUE INDEX audit_pkey ON diary.audit USING btree (camp, revision)\nCREATE UNIQUE INDEX books_pkey ON diary.books USING btree (camp)\nCREATE UNIQUE INDEX categories_camp_name_key ON diary.categories USING btree (camp, name)\nCREATE UNIQUE INDEX categories_pkey ON diary.categories USING btree (id)\nCREATE UNIQUE INDEX departures_pkey ON diary.departures USING btree (camp, participant)\nCREATE UNIQUE INDEX marks_pkey ON diary.marks USING btree (camp, nomination, subject, day, author)\nCREATE UNIQUE INDEX moves_pkey ON diary.moves USING btree (camp, participant, kind, day)\nCREATE UNIQUE INDEX outbox_notification_key ON diary.outbox USING btree (notification)\nCREATE UNIQUE INDEX outbox_pkey ON diary.outbox USING btree (camp, version, recipient)\nCREATE UNIQUE INDEX preferences_pkey ON diary.preferences USING btree (participant, account)\nCREATE UNIQUE INDEX presence_pkey ON diary.presence USING btree (camp, participant, day)\nCREATE UNIQUE INDEX publications_pkey ON diary.publications USING btree (camp, version)\nCREATE UNIQUE INDEX snapshots_pkey ON diary.snapshots USING btree (camp, version, participant)\nCREATE UNIQUE INDEX staff_pkey ON diary.staff USING btree (camp, trainer)\nCREATE UNIQUE INDEX units_camp_kind_name_key ON diary.units USING btree (camp, kind, name)\nCREATE UNIQUE INDEX units_pkey ON diary.units USING btree (id)"
}
$contract$::jsonb)),
actual(j) as (select jsonb_build_object(
 'tables',(select jsonb_object_agg(c.relname, (select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::int||':'||a.attidentity::text||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),'|' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped)) from pg_class c where c.relnamespace=to_regnamespace('diary') and c.relkind='r'),
 'constraints',(select string_agg(c.relname||':'||k.conname||':'||k.contype::text||':'||pg_get_constraintdef(k.oid,true)||':'||k.convalidated::int||':'||k.condeferrable::int||':'||k.condeferred::int,E'\n' order by c.relname collate "C",k.conname collate "C") from pg_constraint k join pg_class c on c.oid=k.conrelid where c.relnamespace=to_regnamespace('diary') and k.contype<>'n'),
 'relations',(select string_agg(relname||':'||relkind::text,E'\n' order by relname collate "C") from pg_class where relnamespace=to_regnamespace('diary')),
 'functions',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'args',pg_get_function_identity_arguments(p.oid),'returns',pg_get_function_result(p.oid),'lang',l.lanname,'hash',case md5(replace(replace(prosrc,chr(13)||chr(10),chr(10)),'tbilisi_day((select public.club_tz()), ','tbilisi_day(')) when '528ca784d491c3ec48107d0b9f9b627f' then '28e40adb3962402eba61aa75dcc4d054' when '4822855120a9bd19e4fb3983cad180de' then '28e40adb3962402eba61aa75dcc4d054' else md5(replace(replace(prosrc,chr(13)||chr(10),chr(10)),'tbilisi_day((select public.club_tz()), ','tbilisi_day(')) end,'vol',p.provolatile,'parallel',p.proparallel,'strict',p.proisstrict,'leakproof',p.proleakproof,'definer',p.prosecdef,'config',p.proconfig,'kind',p.prokind) order by n.nspname collate "C",p.proname collate "C",pg_get_function_identity_arguments(p.oid) collate "C") from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='diary' or (n.nspname='public' and (p.proname like 'camp_diary_%' or p.proname in ('renew_notifications','renew_notifications_v2')))),
 'triggers',(select string_agg(pg_get_triggerdef(t.oid,true),E'\n' order by c.relname collate "C",t.tgname collate "C") from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and (c.relnamespace=to_regnamespace('diary') or t.tgname='diary_guest')),
 'indexes',(select string_agg(pg_get_indexdef(indexrelid), E'\n' order by (select relname from pg_class where oid=indexrelid) collate "C") from pg_index i join pg_class c on c.oid=i.indrelid where c.relnamespace=to_regnamespace('diary'))
 )),
markers as (select to_regnamespace('diary') is not null or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'camp_diary_%' or p.proname='renew_notifications_v2')) or exists(select from pg_trigger where tgname='diary_guest') or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='renew_notifications' and p.prosrc like '%camp_diary%') as found),
rpc as (select p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'camp_diary_%' or p.proname in ('renew_notifications','renew_notifications_v2'))),
checks as (select
 (select j from expected)=(select j from actual)
 and to_regprocedure('owner_private.is_owner(uuid)') is not null
 and to_regclass('owner_private.grants') is not null
 and not exists(select from pg_namespace n where n.nspname='diary' and (
    has_schema_privilege('anon',n.oid,'USAGE,CREATE') or has_schema_privilege('authenticated',n.oid,'USAGE,CREATE')
    or has_schema_privilege('service_role',n.oid,'USAGE,CREATE')))
 and not exists(select from pg_class c where c.relnamespace=to_regnamespace('diary') and c.relkind='r' and (
    c.relpersistence<>'p' or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    or has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 and not exists(select from pg_class c where c.relnamespace=to_regnamespace('diary') and c.relkind='S' and (
    c.relpersistence<>'p' or has_sequence_privilege('anon',c.oid,'USAGE,SELECT,UPDATE')
    or has_sequence_privilege('authenticated',c.oid,'USAGE,SELECT,UPDATE')
    or has_sequence_privilege('service_role',c.oid,'USAGE,SELECT,UPDATE')))
 and exists(select from pg_sequence x where x.seqrelid=to_regclass('diary.categories_seq_seq')
    and x.seqtypid='bigint'::regtype and x.seqstart=1 and x.seqincrement=1 and x.seqmin=1 and x.seqmax=9223372036854775807
    and x.seqcache=1 and not x.seqcycle)
 and not exists(select from pg_proc p where p.pronamespace=to_regnamespace('diary') and (
    has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')
    or has_function_privilege('service_role',p.oid,'execute')))
 and not exists(select from pg_type t where t.typnamespace=to_regnamespace('diary') and t.typrelid=0 and t.typelem=0)
 and not exists(select from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) g where n.nspname='diary' and g.grantee<>n.nspowner)
 and not exists(select from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault(case when c.relkind='S' then 's'::"char" else 'r'::"char" end,c.relowner))) g where c.relnamespace=to_regnamespace('diary') and c.relkind in ('r','S') and g.grantee<>c.relowner)
 and not exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) g where p.pronamespace=to_regnamespace('diary') and g.grantee<>p.proowner)
 and not exists(select from pg_class c where c.relnamespace=to_regnamespace('diary') and c.relkind='r' and (not c.relrowsecurity or c.relforcerowsecurity))
 and not exists(select from pg_policy p join pg_class c on c.oid=p.polrelid where c.relnamespace=to_regnamespace('diary'))
 and not exists(select from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and (c.relnamespace=to_regnamespace('diary') or t.tgname='diary_guest') and t.tgenabled<>'O')
 and not exists(select from pg_trigger t join pg_constraint k on k.oid=t.tgconstraint join pg_class c on c.oid=k.conrelid where c.relnamespace=to_regnamespace('diary') and t.tgenabled<>'O')
 and not exists(select from pg_index i join pg_class c on c.oid=i.indrelid where c.relnamespace=to_regnamespace('diary') and (not i.indisvalid or not i.indisready))
 and not exists(select from rpc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) g where g.grantee<>p.proowner and not (
  (p.proname in ('renew_notifications','renew_notifications_v2') and g.grantee=(select oid from pg_roles where rolname='service_role') and not g.is_grantable and g.privilege_type='EXECUTE')
  or (p.proname like 'camp_diary_%' and p.proname<>'camp_diary_apply' and g.grantee=(select oid from pg_roles where rolname='authenticated') and not g.is_grantable and g.privilege_type='EXECUTE')))
 and not exists(select from rpc p where p.proowner in (select oid from pg_roles where rolname in ('anon','authenticated','service_role')) or has_function_privilege('anon',p.oid,'execute')
   or (p.proname in ('renew_notifications','renew_notifications_v2') and (not has_function_privilege('service_role',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')))
   or (p.proname like 'camp_diary_%' and has_function_privilege('service_role',p.oid,'execute'))
   or (p.proname='camp_diary_apply' and has_function_privilege('authenticated',p.oid,'execute')))
 as ok,
 (select count(*) from rpc p where p.proname like 'camp_diary_%' and p.proname<>'camp_diary_apply' and has_function_privilege('authenticated',p.oid,'execute')) as enabled
),
status as (select case when not found then 'ABSENT'
 when not coalesce(ok,false) or enabled not in (0,6) then 'UNKNOWN'
 else (case enabled when 6 then 'PRESENT' else 'DISABLED' end)||'|'||encode(sha256(convert_to((select j::text from actual),'UTF8')),'hex') end as state
 from markers,checks)
select state, state like 'PRESENT|%' or state like 'DISABLED|%' as can_hash from status \gset diary_
\echo :diary_state
\if :diary_can_hash
-- Derived row checksums, not row values. Stable ordering retains duplicate digests.
select format('select %L || ''|'' || count(*) || ''|'' || encode(sha256(convert_to(coalesce(string_agg(h,'''' order by h collate "C"),''''),''UTF8'')),''hex'') from (select encode(sha256(convert_to(to_jsonb(t)::text,''UTF8'')),''hex'') h from diary.%I t) rows;',table_name,table_name)
from (values ('application_consent'),('audit'),('books'),('categories'),('departures'),('marks'),('moves'),('outbox'),('preferences'),('presence'),('publications'),('snapshots'),('staff'),('units')) v(table_name) order by table_name collate "C" \gexec
-- Identity sequence may advance while a repeatable-read snapshot is exported.
-- It must still be safe against collision; exact sequence equality is not required.
select case when (select case when is_called then last_value+1 else last_value end from diary.categories_seq_seq) >
 coalesce((select max(seq) from diary.categories),0) then 'SEQUENCE_OK' else 'SEQUENCE_INVALID' end;
\endif
