-- 班级扩容新档位：默认免费 10 人；+50 / +100 / +200 / +500 / +1000 人
-- 默认价格：2.8 / 9.8 / 19.8 / 49.8 / 88 元
INSERT INTO "zy_pay_membership_plan"
  ("code", "name", "kind", "subject", "group_key", "description", "days", "price_cents", "credit_amount", "active", "sort_order", "created_at")
VALUES
  ('class_capacity_50', '班级扩容 +50 人', 'class_capacity', 'class', NULL, '班级群成员容量 +50 人', 0, 280, 0, true, 100, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

UPDATE "zy_pay_membership_plan"
SET "name" = '班级扩容 +100 人', "description" = '班级群成员容量 +100 人', "price_cents" = 980, "active" = true, "sort_order" = 101
WHERE "code" = 'class_capacity_100';

UPDATE "zy_pay_membership_plan"
SET "name" = '班级扩容 +200 人', "description" = '班级群成员容量 +200 人', "price_cents" = 1980, "active" = true, "sort_order" = 102
WHERE "code" = 'class_capacity_200';

UPDATE "zy_pay_membership_plan"
SET "name" = '班级扩容 +500 人', "description" = '班级群成员容量 +500 人', "price_cents" = 4980, "active" = true, "sort_order" = 103
WHERE "code" = 'class_capacity_500';

UPDATE "zy_pay_membership_plan"
SET "name" = '班级扩容 +1000 人', "description" = '班级群成员容量 +1000 人', "price_cents" = 8800, "active" = true, "sort_order" = 104
WHERE "code" = 'class_capacity_1000';

-- 旧档位 +2000 不再售卖（保留历史订单关联）
UPDATE "zy_pay_membership_plan" SET "active" = false WHERE "code" = 'class_capacity_2000';

-- 旧的默认容量 50 调整为新的免费 10 人
UPDATE "zy_sys_setting" SET "value" = '10' WHERE "key" = 'class.default_capacity' AND "value" = '50';
