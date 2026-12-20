-- 班级VIP团购包默认折扣价：10人 7折、30人 6折、50人 5折（月卡原价 9.9 元/人，年卡原价 99 元/人）
-- 仅更新仍是旧默认价的记录，后台自定义过的价格保持不变。
UPDATE "zy_pay_membership_plan" SET "price_cents" = 6930 WHERE "code" = 'class_vip_code_month_10' AND "price_cents" = 8900;
UPDATE "zy_pay_membership_plan" SET "price_cents" = 17820 WHERE "code" = 'class_vip_code_month_30' AND "price_cents" = 24900;
UPDATE "zy_pay_membership_plan" SET "price_cents" = 24750 WHERE "code" = 'class_vip_code_month_50' AND "price_cents" = 39900;
UPDATE "zy_pay_membership_plan" SET "price_cents" = 69300 WHERE "code" = 'class_vip_code_year_10' AND "price_cents" = 89900;
UPDATE "zy_pay_membership_plan" SET "price_cents" = 178200 WHERE "code" = 'class_vip_code_year_30' AND "price_cents" = 249900;
UPDATE "zy_pay_membership_plan" SET "price_cents" = 247500 WHERE "code" = 'class_vip_code_year_50' AND "price_cents" = 399900;
