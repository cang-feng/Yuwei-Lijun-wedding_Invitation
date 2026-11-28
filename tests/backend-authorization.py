#!/usr/bin/env python3
"""Run actual PostgreSQL authorization tests in an isolated, socket-free database.

Install the optional local test runtime with: python -m pip install pgserver
Then: python tests/backend-authorization.py
Alternatively set WEDDING_PG_BIN to a directory containing postgres and initdb.
No Supabase credentials, network connection, or existing database is used.
"""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
REGULAR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
REQUEST = "11111111-1111-4111-8111-111111111111"
SUBMIT = "public.wedding_submit('wish','测试访客甲','+1 (202) 555-0101',NULL,0,'测试祝福甲',true,true,'" + REQUEST + "','')"


def binaries() -> Path:
    explicit = os.environ.get("WEDDING_PG_BIN")
    if explicit:
        return Path(explicit)
    installed = shutil.which("postgres")
    if installed and (Path(installed).parent / "initdb").exists():
        return Path(installed).parent
    spec = importlib.util.find_spec("pgserver")
    if spec and spec.origin:
        return Path(spec.origin).parent / "pginstall" / "bin"
    raise SystemExit("需要 PostgreSQL 二进制。请先执行 python -m pip install pgserver，或设置 WEDDING_PG_BIN。")


def expected_denial(statement: str, code: str = "42501") -> str:
    return f"""BEGIN
      {statement};
      RAISE EXCEPTION 'Expected SQLSTATE {code}, but the statement succeeded' USING ERRCODE='XX000';
    EXCEPTION WHEN SQLSTATE '{code}' THEN NULL;
    END;"""


def main() -> int:
    pg_bin = binaries()
    suffix = ".exe" if os.name == "nt" else ""
    postgres = str(pg_bin / ("postgres" + suffix))
    initdb = str(pg_bin / ("initdb" + suffix))
    version = subprocess.check_output([postgres, "--version"], text=True).strip()
    outcomes: list[dict] = []
    with tempfile.TemporaryDirectory(prefix="wedding-backend-test-") as tmp:
        data = Path(tmp) / "data"
        init = subprocess.run([initdb, "-D", str(data), "-U", "wedding_test_owner", "--auth=trust", "--no-locale", "--encoding=UTF8"], capture_output=True, text=True)
        if init.returncode:
            raise RuntimeError("Local initdb failed:\n" + init.stdout + init.stderr)

        def sql(text: str, label: str) -> str:
            # --single executes PostgreSQL itself without opening TCP or Unix sockets.
            # In -j mode a blank line terminates a query; remove formatting-only
            # blank lines so dollar-quoted function bodies stay in one input.
            command = "\n".join(line for line in text.splitlines() if line.strip())
            proc = subprocess.run([postgres, "--single", "-j", "-D", str(data), "postgres"], input=command + "\n\n", text=True, capture_output=True)
            output = proc.stdout + proc.stderr
            if proc.returncode or re.search(r"\b(?:ERROR|FATAL|PANIC):", output):
                raise AssertionError(f"{label} failed:\n{output}")
            return output

        bootstrap = f"""
        -- A freshly initdb'ed single-user backend can still allocate bootstrap
        -- OIDs below 16384, which PostgreSQL treats as system objects for RLS.
        -- Consume and immediately unlink empty large objects until normal user
        -- OIDs begin. This uses normal SQL only, and affects this temporary DB.
        DO $oids$ DECLARE v oid; BEGIN LOOP
          v := pg_catalog.lo_create(0); PERFORM pg_catalog.lo_unlink(v);
          EXIT WHEN v >= 16384;
        END LOOP; END $oids$;
        CREATE ROLE anon NOLOGIN;
        CREATE ROLE authenticated NOLOGIN;
        CREATE ROLE outsider NOLOGIN;
        CREATE SCHEMA auth;
        CREATE TABLE auth.users (id uuid PRIMARY KEY);
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $uid$
          SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
        $uid$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated;
        INSERT INTO auth.users VALUES ('{ADMIN}'), ('{REGULAR}');
        """
        sql(bootstrap, "Supabase auth/role fixture")
        setup = (ROOT / "backend" / "01-setup.sql").read_text(encoding="utf-8")
        sql(setup, "Install SQL")
        sql(setup, "Idempotent reinstall SQL")
        admin_setup = (ROOT / "backend" / "02-admin.sql").read_text(encoding="utf-8").replace("'在此替换为管理员用户UUID'", "'" + ADMIN + "'")
        sql(admin_setup, "Admin whitelist SQL")
        fixture = f"""
        SET ROLE anon;
        SELECT {SUBMIT};
        SELECT public.wedding_submit('rsvp','测试访客乙','+12025550102','yes',2,'仅管理员可见的测试留言',false,true,'22222222-2222-4222-8222-222222222222','');
        SELECT public.wedding_submit('rsvp','测试访客丙','+12025550103','maybe',0,'公开测试祝福丙',true,true,'33333333-3333-4333-8333-333333333333','');
        SELECT public.wedding_submit('wish','单','','',0,'无电话测试祝福',true,true,'44444444-4444-4444-8444-444444444444','');
        SELECT public.wedding_submit('rsvp','测试访客丁','+12025550104','no',0,'',true,true,'55555555-5555-4555-8555-555555555555','');
        RESET ROLE;
        """
        sql(fixture, "Anonymous submission fixtures")

        def case(name: str, body: str, role: str = "anon", uid: str = "", before: str = "") -> None:
            query = f"""BEGIN;
            {before}
            SET LOCAL ROLE {role};
            SELECT pg_catalog.set_config('request.jwt.claim.sub', '{uid}', true);
            DO $test$ DECLARE v jsonb; v2 jsonb; v_id uuid; v_count integer; BEGIN
              {body}
            END $test$;
            SELECT 'WEDDING_TEST_PASS';
            ROLLBACK;"""
            output = sql(query, name)
            if "WEDDING_TEST_PASS" not in output:
                raise AssertionError(name + ": assertion block did not complete\n" + output)
            outcomes.append({"test": name, "passed": True})
            print("PASS " + name, flush=True)

        for role in ("anon", "authenticated"):
            for table in ("submissions", "admin_users", "request_receipts"):
                case(f"{role} cannot read private {table}", expected_denial(f"PERFORM * FROM wedding_private.{table}"), role, REGULAR if role == "authenticated" else "")
            case(f"{role} cannot insert raw data", expected_denial("INSERT INTO wedding_private.admin_users(user_id) VALUES ('" + REGULAR + "')"), role, REGULAR if role == "authenticated" else "")
            case(f"{role} cannot change or delete raw data", expected_denial("UPDATE wedding_private.submissions SET phone = '123456'") + expected_denial("DELETE FROM wedding_private.submissions"), role, REGULAR if role == "authenticated" else "")
            case(f"{role} cannot call private helpers", expected_denial("PERFORM wedding_private.mask_phone('123456')"), role, REGULAR if role == "authenticated" else "")
            case(f"{role} cannot list administrator data", expected_denial("PERFORM public.wedding_admin_list()"), role, REGULAR if role == "authenticated" else "")
            case(f"{role} cannot delete through administrator RPC", expected_denial("PERFORM public.wedding_admin_delete('11111111-1111-4111-8111-111111111111')"), role, REGULAR if role == "authenticated" else "")

        case("anon with a claimed admin UUID still lacks admin EXECUTE", expected_denial("PERFORM public.wedding_admin_list()"), "anon", ADMIN)
        case("PUBLIC/outsider has no RPC execute grant", expected_denial("PERFORM public.wedding_public_wishes()"), "outsider")
        case("RLS still denies rows if SELECT is accidentally granted", "SELECT pg_catalog.count(*) INTO v_count FROM wedding_private.submissions; IF v_count <> 0 THEN RAISE EXCEPTION 'RLS exposed rows'; END IF;", before="GRANT USAGE ON SCHEMA wedding_private TO anon; GRANT SELECT ON wedding_private.submissions TO anon;")
        case("all private tables have RLS and RPC search_path is fixed", """
          IF EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='wedding_private' AND c.relkind='r' AND NOT c.relrowsecurity) THEN RAISE EXCEPTION 'RLS missing'; END IF;
          IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'wedding_%' AND (NOT p.prosecdef OR NOT ('search_path=""'=ANY(p.proconfig)))) THEN RAISE EXCEPTION 'Unsafe public RPC definition'; END IF;
        """, "wedding_test_owner")
        case("no implicit PUBLIC execute or browser table privileges remain", """
          IF EXISTS (
            SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace,
              LATERAL pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
            WHERE ((n.nspname='public' AND p.proname LIKE 'wedding_%') OR n.nspname='wedding_private')
              AND a.grantee=0 AND a.privilege_type='EXECUTE'
          ) THEN RAISE EXCEPTION 'PUBLIC execute grant remains'; END IF;
          IF EXISTS (
            SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='wedding_private' AND c.relkind='r' AND
              (pg_catalog.has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR pg_catalog.has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
          ) THEN RAISE EXCEPTION 'Browser role still has table privileges'; END IF;
        """, "wedding_test_owner")
        case("phone masks hide at least three digits for every accepted length", """
          IF wedding_private.mask_phone('13800138000')<>'138****8000'
            OR wedding_private.mask_phone('123456')<>'1***56'
            OR wedding_private.mask_phone('1234567')<>'1****67'
            OR wedding_private.mask_phone('')<>'' THEN RAISE EXCEPTION 'Mask edge case wrong'; END IF;
          FOR v_count IN 6..15 LOOP
            IF wedding_private.mask_phone(pg_catalog.repeat('1',v_count)) !~ '^\\+?[0-9]{1,3}\\*{3,}[0-9]{2,4}$'
              THEN RAISE EXCEPTION 'Mask format is unsafe'; END IF;
          END LOOP;
        """, "wedding_test_owner")
        case("public response contains exactly safe fields and masked phones", """
          v := public.wedding_public_wishes();
          IF pg_catalog.jsonb_array_length(v->'items') <> 3 THEN RAISE EXCEPTION 'Unexpected public count'; END IF;
          IF v::text LIKE '%+12025550101%' OR v::text LIKE '%+12025550102%' OR v::text LIKE '%仅管理员%' THEN RAISE EXCEPTION 'Private data leaked'; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v->'items') item WHERE item->>'phone_masked'='+120****0101') THEN RAISE EXCEPTION 'Mask missing'; END IF;
          IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v->'items') item WHERE (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(item))<>5 OR item ? 'phone' OR item ? 'attendance' OR item ? 'guest_count') THEN RAISE EXCEPTION 'Unsafe public keys'; END IF;
        """)
        case("public pagination and empty pages", """
          v:=public.wedding_public_wishes(1,0); v2:=public.wedding_public_wishes(1,1);
          IF NOT (v->>'has_more')::boolean OR v#>>'{items,0,id}'=v2#>>'{items,0,id}' THEN RAISE EXCEPTION 'Pagination broken'; END IF;
          v:=public.wedding_public_wishes(50,1000);
          IF pg_catalog.jsonb_array_length(v->'items')<>0 OR (v->>'has_more')::boolean THEN RAISE EXCEPTION 'Empty page broken'; END IF;
        """)
        case("identical request retries are idempotent and return only acknowledgement", f"""
          v:={SUBMIT}; v2:={SUBMIT};
          IF v<>v2 OR (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v))<>2 OR NOT (v->>'accepted')::boolean THEN RAISE EXCEPTION 'Unsafe/idempotency response'; END IF;
          IF pg_catalog.jsonb_array_length(public.wedding_public_wishes()->'items')<>3 THEN RAISE EXCEPTION 'Duplicate row created'; END IF;
        """)
        case("request UUID cannot overwrite or reveal a different payload", expected_denial(SUBMIT.replace("测试访客甲", "试图覆盖") .replace("public.wedding_submit", "PERFORM public.wedding_submit"), "22023"))

        invalid_calls = {
            "consent is required": SUBMIT.replace("true,true,", "true,false,"),
            "honeypot is rejected": SUBMIT[:-3] + "'https://spam.example')",
            "whitespace-only honeypot is also rejected": SUBMIT[:-3] + "' ')",
            "empty wish message is rejected": SUBMIT.replace("'测试祝福甲'", "''"),
            "empty name is rejected": SUBMIT.replace("'测试访客甲'", "''"),
            "overlong name is rejected": SUBMIT.replace("'测试访客甲'", "repeat('字',41)"),
            "overlong message is rejected": SUBMIT.replace("'测试祝福甲'", "repeat('字',501)"),
            "invalid phone characters are rejected": SUBMIT.replace("'+1 (202) 555-0101'", "'phone123456'"),
            "short phone is rejected": SUBMIT.replace("'+1 (202) 555-0101'", "'12345'"),
            "null request UUID is rejected": SUBMIT.replace("'" + REQUEST + "'", "NULL"),
            "unknown kind is rejected": SUBMIT.replace("'wish'", "'admin'"),
            "RSVP phone is required": "public.wedding_submit('rsvp','访客','','yes',1,'',false,true,'66666666-6666-4666-8666-666666666666','')",
            "RSVP attendance is validated": "public.wedding_submit('rsvp','访客','123456','unknown',1,'',false,true,'66666666-6666-4666-8666-666666666666','')",
            "RSVP guest upper limit is enforced": "public.wedding_submit('rsvp','访客','123456','yes',21,'',false,true,'66666666-6666-4666-8666-666666666666','')",
            "nonattendance must use zero guests": "public.wedding_submit('rsvp','访客','123456','no',1,'',false,true,'66666666-6666-4666-8666-666666666666','')",
        }
        for label, call in invalid_calls.items():
            case(label, expected_denial("PERFORM " + call, "22023"))

        case("authenticated non-admin can submit only ordinary public input", """
          v:=public.wedding_submit('wish','普通登录用户','','',0,'测试用户祝福',true,true,'77777777-7777-4777-8777-777777777777','');
          IF NOT (v->>'accepted')::boolean THEN RAISE EXCEPTION 'Ordinary submit failed'; END IF;
        """, "authenticated", REGULAR)
        case("administrator receives full records and correct global stats", """
          v:=public.wedding_admin_list(1,0);
          IF NOT (v->>'has_more')::boolean OR v->'stats'<>'{"responses":3,"attending":1,"people":2,"wishes":3}'::jsonb THEN RAISE EXCEPTION 'Incorrect stats'; END IF;
          v:=public.wedding_admin_list();
          IF pg_catalog.jsonb_array_length(v->'items')<>5 OR v::text NOT LIKE '%+12025550102%' OR v::text NOT LIKE '%仅管理员可见%' THEN RAISE EXCEPTION 'Admin record incomplete'; END IF;
        """, "authenticated", ADMIN)
        case("administrator still cannot read original tables directly", expected_denial("PERFORM * FROM wedding_private.submissions"), "authenticated", ADMIN)
        case("administrator deletion removes data and retries cannot restore it", f"""
          v:={SUBMIT}; v_id:=(v->>'id')::uuid;
          v2:=public.wedding_admin_delete(v_id);
          IF v2<>'{{"deleted":true}}'::jsonb THEN RAISE EXCEPTION 'Delete acknowledgement wrong'; END IF;
          IF public.wedding_admin_list()::text LIKE '%+12025550101%' OR public.wedding_public_wishes()::text LIKE '%测试祝福甲%' THEN RAISE EXCEPTION 'Record not deleted'; END IF;
          EXECUTE 'SET LOCAL ROLE anon';
          v2:={SUBMIT};
          IF v2<>v OR public.wedding_public_wishes()::text LIKE '%测试祝福甲%' THEN RAISE EXCEPTION 'Deleted record recreated'; END IF;
        """, "authenticated", ADMIN)
        case("per-phone rate limit is enforced and identical retries are exempt", """
          FOR v_count IN 1..4 LOOP
            PERFORM public.wedding_submit('wish','限速测试','+12025550101',NULL,0,'限速测试',false,true,pg_catalog.gen_random_uuid(),'');
          END LOOP;
        """ + expected_denial("PERFORM public.wedding_submit('wish','限速测试','+12025550101',NULL,0,'再一次',false,true,pg_catalog.gen_random_uuid(),'')", "PT429") + f"v:={SUBMIT}; IF NOT (v->>'accepted')::boolean THEN RAISE EXCEPTION 'Retry was rate limited'; END IF;")
        case("global rate limit uses PostgREST HTTP 429 SQLSTATE", expected_denial("PERFORM public.wedding_submit('wish','整体限速测试','',NULL,0,'测试祝福',true,true,pg_catalog.gen_random_uuid(),'')", "PT429"), before="INSERT INTO wedding_private.request_receipts(request_id,submission_id,payload_hash) SELECT pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),pg_catalog.sha256(pg_catalog.convert_to('test','UTF8')) FROM pg_catalog.generate_series(1,120);")
        case("removed whitelist membership immediately revokes admin access", expected_denial("PERFORM public.wedding_admin_list()"), "authenticated", ADMIN, before=f"DELETE FROM wedding_private.admin_users WHERE user_id='{ADMIN}';")

    report = {"database": version, "mode": "PostgreSQL single-user; actual SQL privileges and RLS; simulated Supabase auth.uid claim", "passed": len(outcomes), "failed": 0, "external_supabase_deployed": False, "tests": outcomes}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print("FAIL " + str(error), file=sys.stderr)
        raise SystemExit(1)
