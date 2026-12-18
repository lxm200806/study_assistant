ALTER TABLE "zy_pay_payment_order" ADD COLUMN "class_group_id" TEXT;

CREATE INDEX "zy_pay_payment_order_class_group_id_idx" ON "zy_pay_payment_order"("class_group_id");
