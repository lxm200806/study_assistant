-- 班级扩容码：后台生成并绑定班级，群主输入兑换后增加班级成员容量
CREATE TABLE "zy_grp_capacity_code" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "members" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unused',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redeemed_by" TEXT,
    "redeemed_at" TIMESTAMP(3),

    CONSTRAINT "zy_grp_capacity_code_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zy_grp_capacity_code_code_key" ON "zy_grp_capacity_code"("code");
CREATE INDEX "zy_grp_capacity_code_group_id_idx" ON "zy_grp_capacity_code"("group_id");

ALTER TABLE "zy_grp_capacity_code" ADD CONSTRAINT "zy_grp_capacity_code_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "zy_grp_class_group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
