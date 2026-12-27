-- 后台用户/订单管理：微信头像昵称、最近登录来源、最近支付时间，以及用户列表排序索引。
ALTER TABLE "zy_usr_user" ADD COLUMN "wx_nickname" TEXT;
ALTER TABLE "zy_usr_user" ADD COLUMN "wx_avatar_url" TEXT;
ALTER TABLE "zy_usr_user" ADD COLUMN "wx_profile_updated_at" TIMESTAMP(3);
ALTER TABLE "zy_usr_user" ADD COLUMN "last_login_at" TIMESTAMP(3);
ALTER TABLE "zy_usr_user" ADD COLUMN "last_login_source" TEXT;
ALTER TABLE "zy_usr_user" ADD COLUMN "last_paid_at" TIMESTAMP(3);

UPDATE "zy_usr_user" u
SET "last_login_at" = s.max_used
FROM (
  SELECT "user_id", MAX("last_used_at") AS max_used
  FROM "zy_log_auth_session"
  GROUP BY "user_id"
) s
WHERE s."user_id" = u."id";

UPDATE "zy_usr_user" u
SET "last_paid_at" = p.max_paid
FROM (
  SELECT "user_id", MAX("paid_at") AS max_paid
  FROM "zy_pay_payment_order"
  WHERE "status" = 'paid' AND "paid_at" IS NOT NULL
  GROUP BY "user_id"
) p
WHERE p."user_id" = u."id";

CREATE INDEX "zy_usr_user_created_at_idx" ON "zy_usr_user"("created_at");
CREATE INDEX "zy_usr_user_last_login_at_idx" ON "zy_usr_user"("last_login_at");
CREATE INDEX "zy_usr_user_last_paid_at_idx" ON "zy_usr_user"("last_paid_at");
