-- 婚礼请帖 v3：在 Supabase SQL Editor 中以项目数据库管理员身份执行。
-- 适用于 PostgreSQL 14+；可重复执行，不清空已有登记或管理员名单。
-- 公开接口仅有本文件末尾授权的四个 RPC。请勿把 wedding_private 加入 Exposed schemas。
BEGIN;

CREATE SCHEMA IF NOT EXISTS wedding_private;
REVOKE ALL ON SCHEMA wedding_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS wedding_private.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE TABLE IF NOT EXISTS wedding_private.submissions (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('wish', 'rsvp')),
  name text NOT NULL CHECK (pg_catalog.char_length(name) BETWEEN 1 AND 40),
  phone text NOT NULL DEFAULT '' CHECK (phone = '' OR phone ~ '^\+?[0-9]{6,15}$'),
  attendance text,
  guest_count integer NOT NULL DEFAULT 0,
  message text NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(message) <= 500),
  publish_message boolean NOT NULL DEFAULT false,
  consent boolean NOT NULL CHECK (consent IS TRUE),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CHECK (
    (kind = 'wish' AND attendance IS NULL AND guest_count = 0 AND message <> '')
    OR
    (kind = 'rsvp' AND phone <> '' AND attendance IN ('yes', 'no', 'maybe')
      AND ((attendance = 'yes' AND guest_count BETWEEN 1 AND 20)
        OR (attendance IN ('no', 'maybe') AND guest_count = 0)))
  ),
  CHECK (NOT publish_message OR message <> '')
);

-- 只保留请求 UUID、内容摘要和时间，绝不复制姓名、手机号或留言。
-- 删除正文后保留此回执，避免旧请求重试把管理员已删除的内容重新创建。
CREATE TABLE IF NOT EXISTS wedding_private.request_receipts (
  request_id uuid PRIMARY KEY,
  submission_id uuid NOT NULL UNIQUE,
  payload_hash bytea NOT NULL CHECK (pg_catalog.octet_length(payload_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS wedding_submissions_recent_idx
  ON wedding_private.submissions (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS wedding_submissions_public_idx
  ON wedding_private.submissions (created_at DESC, id DESC)
  WHERE publish_message AND message <> '';
CREATE INDEX IF NOT EXISTS wedding_submissions_phone_recent_idx
  ON wedding_private.submissions (phone, created_at DESC) WHERE phone <> '';
CREATE INDEX IF NOT EXISTS wedding_requests_recent_idx
  ON wedding_private.request_receipts (created_at DESC);

ALTER TABLE wedding_private.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE wedding_private.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE wedding_private.request_receipts ENABLE ROW LEVEL SECURITY;
-- 不为浏览器角色建立任何原表策略；SECURITY DEFINER 由受信任数据库所有者执行。
REVOKE ALL ON ALL TABLES IN SCHEMA wedding_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA wedding_private FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA wedding_private
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA wedding_private
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA wedding_private
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION wedding_private.mask_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
  v_digits text := pg_catalog.ltrim(COALESCE(p_phone, ''), '+');
  v_prefix text := CASE WHEN pg_catalog.left(p_phone, 1) = '+' THEN '+' ELSE '' END;
  v_length integer := pg_catalog.char_length(v_digits);
BEGIN
  IF v_length = 0 THEN RETURN ''; END IF;
  IF v_length >= 11 THEN
    RETURN v_prefix || pg_catalog.left(v_digits, 3)
      || pg_catalog.repeat('*', v_length - 7) || pg_catalog.right(v_digits, 4);
  END IF;
  IF v_length <= 7 THEN
    RETURN v_prefix || pg_catalog.left(v_digits, 1)
      || pg_catalog.repeat('*', GREATEST(v_length - 3, 3))
      || pg_catalog.right(v_digits, 2);
  END IF;
  RETURN v_prefix || pg_catalog.left(v_digits, 2)
    || pg_catalog.repeat('*', GREATEST(v_length - 4, 3))
    || pg_catalog.right(v_digits, 2);
END;
$function$;

CREATE OR REPLACE FUNCTION wedding_private.require_admin()
RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM wedding_private.admin_users AS a WHERE a.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = '无权访问管理员功能。';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.wedding_submit(
  p_kind text,
  p_name text,
  p_phone text,
  p_attendance text,
  p_guest_count integer,
  p_message text,
  p_publish_message boolean,
  p_consent boolean,
  p_request_id uuid,
  p_website text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
DECLARE
  v_kind text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_kind, '')));
  v_name text := pg_catalog.btrim(COALESCE(p_name, ''));
  v_phone text;
  v_attendance text;
  v_guests integer := 0;
  v_message text := pg_catalog.btrim(COALESCE(p_message, ''));
  v_publish boolean;
  v_hash bytea;
  v_prior wedding_private.request_receipts%ROWTYPE;
  v_id uuid;
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF COALESCE(p_website, '') <> '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '提交未被接受，请重新打开请帖后再试。';
  END IF;
  IF p_consent IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '请先同意婚礼联系与资料使用说明。';
  END IF;
  IF p_request_id IS NULL OR v_kind NOT IN ('wish', 'rsvp') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '提交参数不完整或格式不正确。';
  END IF;
  IF pg_catalog.char_length(v_name) NOT BETWEEN 1 AND 40 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '称呼请填写 1–40 个字，且不要包含换行或控制字符。';
  END IF;
  IF pg_catalog.char_length(COALESCE(p_phone, '')) > 80 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '联系电话格式不正确。';
  END IF;
  v_phone := pg_catalog.regexp_replace(COALESCE(p_phone, ''), '[[:space:]().-]', '', 'g');
  IF v_phone <> '' AND v_phone !~ '^\+?[0-9]{6,15}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '联系电话请填写 6–15 位数字，可带开头的加号。';
  END IF;
  IF pg_catalog.char_length(v_message) > 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '留言请控制在 500 个字以内。';
  END IF;
  IF v_kind = 'wish' THEN
    IF v_message = '' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '请填写祝福内容。';
    END IF;
    v_attendance := NULL;
    v_guests := 0;
  ELSE
    IF v_phone = '' THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '出席登记需要填写联系电话。';
    END IF;
    v_attendance := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_attendance, '')));
    IF v_attendance NOT IN ('yes', 'no', 'maybe') THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '请选择出席、不出席或待定。';
    END IF;
    IF v_attendance = 'yes' THEN
      IF p_guest_count IS NULL OR p_guest_count NOT BETWEEN 1 AND 20 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '出席人数请填写 1–20 人。';
      END IF;
      v_guests := p_guest_count;
    ELSE
      IF COALESCE(p_guest_count, 0) <> 0 THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '不出席或待定时，出席人数应为 0。';
      END IF;
      v_guests := 0;
    END IF;
  END IF;
  v_publish := COALESCE(p_publish_message, false) AND v_message <> '';
  v_hash := pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('kind', v_kind, 'name', v_name, 'phone', v_phone,
      'attendance', v_attendance, 'guest_count', v_guests, 'message', v_message,
      'publish_message', v_publish, 'consent', true)::text, 'UTF8'));

  -- 同一婚礼的写入串行化，保证幂等核对、限速与插入之间没有竞争窗口。
  PERFORM pg_catalog.pg_advisory_xact_lock(735104172809::bigint);
  SELECT * INTO v_prior FROM wedding_private.request_receipts AS r
    WHERE r.request_id = p_request_id;
  IF FOUND THEN
    IF v_prior.payload_hash IS DISTINCT FROM v_hash THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '请求无效或已处理，请刷新后重新提交。';
    END IF;
    -- 无论正文仍在或已删除，都不回传旧资料，也不创建、覆盖或恢复正文。
    RETURN pg_catalog.jsonb_build_object('id', v_prior.submission_id, 'accepted', true);
  END IF;
  IF (SELECT pg_catalog.count(*) FROM wedding_private.request_receipts AS r
      WHERE r.created_at > v_now - interval '1 minute') >= 120 THEN
    RAISE EXCEPTION USING ERRCODE = 'PT429', MESSAGE = '提交较多，请稍后再试。';
  END IF;
  IF v_phone <> '' AND (SELECT pg_catalog.count(*) FROM wedding_private.submissions AS s
      WHERE s.phone = v_phone AND s.created_at > v_now - interval '10 minutes') >= 5 THEN
    RAISE EXCEPTION USING ERRCODE = 'PT429', MESSAGE = '此联系电话提交较频繁，请稍后再试。';
  END IF;
  v_id := pg_catalog.gen_random_uuid();
  INSERT INTO wedding_private.submissions
    (id, kind, name, phone, attendance, guest_count, message, publish_message, consent, created_at)
  VALUES (v_id, v_kind, v_name, v_phone, v_attendance, v_guests, v_message, v_publish, true, v_now);
  INSERT INTO wedding_private.request_receipts (request_id, submission_id, payload_hash, created_at)
  VALUES (p_request_id, v_id, v_hash, v_now);
  RETURN pg_catalog.jsonb_build_object('id', v_id, 'accepted', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.wedding_public_wishes(
  p_limit integer DEFAULT 12, p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
  v_offset integer := GREATEST(0, LEAST(COALESCE(p_offset, 0), 100000));
  v_items jsonb;
  v_has_more boolean;
BEGIN
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', page.id, 'name', page.name, 'phone_masked', wedding_private.mask_phone(page.phone),
    'message', page.message, 'created_at', page.created_at
  ) ORDER BY page.created_at DESC, page.id DESC), '[]'::jsonb)
  INTO v_items
  FROM (SELECT s.id, s.name, s.phone, s.message, s.created_at
    FROM wedding_private.submissions AS s
    WHERE s.publish_message AND s.message <> ''
    ORDER BY s.created_at DESC, s.id DESC LIMIT v_limit OFFSET v_offset) AS page;
  SELECT EXISTS (SELECT 1 FROM wedding_private.submissions AS s
    WHERE s.publish_message AND s.message <> ''
    ORDER BY s.created_at DESC, s.id DESC LIMIT 1 OFFSET v_offset + v_limit) INTO v_has_more;
  RETURN pg_catalog.jsonb_build_object('items', v_items, 'has_more', v_has_more);
END;
$function$;

CREATE OR REPLACE FUNCTION public.wedding_admin_list(
  p_limit integer DEFAULT 100, p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_offset integer := GREATEST(0, LEAST(COALESCE(p_offset, 0), 100000));
  v_items jsonb;
  v_has_more boolean;
  v_stats jsonb;
BEGIN
  PERFORM wedding_private.require_admin();
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', page.id, 'kind', page.kind, 'name', page.name, 'phone', page.phone,
    'attendance', page.attendance, 'guest_count', page.guest_count,
    'message', page.message, 'publish_message', page.publish_message, 'created_at', page.created_at
  ) ORDER BY page.created_at DESC, page.id DESC), '[]'::jsonb)
  INTO v_items
  FROM (SELECT s.* FROM wedding_private.submissions AS s
    ORDER BY s.created_at DESC, s.id DESC LIMIT v_limit OFFSET v_offset) AS page;
  SELECT EXISTS (SELECT 1 FROM wedding_private.submissions AS s
    ORDER BY s.created_at DESC, s.id DESC LIMIT 1 OFFSET v_offset + v_limit) INTO v_has_more;
  SELECT pg_catalog.jsonb_build_object(
    'responses', pg_catalog.count(*) FILTER (WHERE s.kind = 'rsvp'),
    'attending', pg_catalog.count(*) FILTER (WHERE s.kind = 'rsvp' AND s.attendance = 'yes'),
    'people', COALESCE(pg_catalog.sum(s.guest_count) FILTER (WHERE s.kind = 'rsvp' AND s.attendance = 'yes'), 0),
    'wishes', pg_catalog.count(*) FILTER (WHERE s.publish_message AND s.message <> '')
  ) INTO v_stats FROM wedding_private.submissions AS s;
  RETURN pg_catalog.jsonb_build_object('items', v_items, 'has_more', v_has_more, 'stats', v_stats);
END;
$function$;

CREATE OR REPLACE FUNCTION public.wedding_admin_delete(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM wedding_private.require_admin();
  IF p_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '请选择要删除的记录。';
  END IF;
  DELETE FROM wedding_private.submissions AS s WHERE s.id = p_id;
  RETURN pg_catalog.jsonb_build_object('deleted', true);
END;
$function$;

-- CREATE FUNCTION 默认授予 PUBLIC EXECUTE；逐项撤回后，仅给需要的浏览器角色。
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA wedding_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wedding_submit(text,text,text,text,integer,text,boolean,boolean,uuid,text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wedding_public_wishes(integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wedding_admin_list(integer,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wedding_admin_delete(uuid) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wedding_submit(text,text,text,text,integer,text,boolean,boolean,uuid,text)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wedding_public_wishes(integer,integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wedding_admin_list(integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.wedding_admin_delete(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
