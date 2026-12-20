-- 班级 VIP 激活码额度拆分为月卡 / 年卡两类
ALTER TABLE "zy_grp_class_group" ADD COLUMN "vip_month_quota" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "zy_grp_class_group" ADD COLUMN "vip_year_quota" INTEGER NOT NULL DEFAULT 0;
UPDATE "zy_grp_class_group" SET "vip_month_quota" = "vip_code_quota" WHERE "vip_code_quota" > 0;
ALTER TABLE "zy_grp_class_group" DROP COLUMN "vip_code_quota";

-- 购买激活码额度的订单数量
ALTER TABLE "zy_pay_payment_order" ADD COLUMN "class_vip_quantity" INTEGER;

-- 班级 VIP 激活码额度套餐：月卡（30 天）9.9 元 / 年卡（365 天）99 元，后台可调价
INSERT INTO "zy_pay_membership_plan"
  ("code", "name", "kind", "subject", "group_key", "description", "days", "price_cents", "credit_amount", "active", "sort_order", "created_at")
VALUES
  ('class_vip_code_month', '班级VIP月卡激活码', 'class_vip_code', 'class', NULL, '可绑定1名成员的30天VIP激活码', 30, 990, 0, true, 200, CURRENT_TIMESTAMP),
  ('class_vip_code_year', '班级VIP年卡激活码', 'class_vip_code', 'class', NULL, '可绑定1名成员的365天VIP激活码', 365, 9900, 0, true, 201, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
