-- 仅在 Supabase 网站 SQL Editor 中运行；不要从浏览器页面调用。
-- 先在 Authentication → Users 创建管理员登录用户，再复制该用户的 UUID。
-- 此文件不创建账号、不设置密码，也不保存密码。
DO $admin_setup$
DECLARE
  v_admin_uuid_text text := '在此替换为管理员用户UUID';
  v_admin_uuid uuid;
BEGIN
  IF v_admin_uuid_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION '请先把 v_admin_uuid_text 的占位文字替换为 Authentication → Users 中的真实用户 UUID。';
  END IF;
  v_admin_uuid := v_admin_uuid_text::uuid;
  IF NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = v_admin_uuid) THEN
    RAISE EXCEPTION '这个 UUID 不在 auth.users 中，请先创建登录用户并核对 UUID。';
  END IF;
  INSERT INTO wedding_private.admin_users (user_id) VALUES (v_admin_uuid)
  ON CONFLICT (user_id) DO NOTHING;
END;
$admin_setup$;

-- 如需撤销管理员，在 SQL Editor 单独执行下面语句并替换 UUID（不要只删除网页按钮）：
-- DELETE FROM wedding_private.admin_users WHERE user_id = '真实管理员UUID'::uuid;
