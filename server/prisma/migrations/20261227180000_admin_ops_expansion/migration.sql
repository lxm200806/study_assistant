-- 管理后台扩展：管理员角色、账号风控（禁用/备注/标签/合并）、用户反馈工单。
ALTER TABLE "zy_usr_user" ADD COLUMN "admin_role" TEXT NOT NULL DEFAULT 'super_admin';
ALTER TABLE "zy_usr_user" ADD COLUMN "disabled_at" TIMESTAMP(3);
ALTER TABLE "zy_usr_user" ADD COLUMN "disabled_reason" TEXT NOT NULL DEFAULT '';
ALTER TABLE "zy_usr_user" ADD COLUMN "admin_note" TEXT NOT NULL DEFAULT '';
ALTER TABLE "zy_usr_user" ADD COLUMN "tags" TEXT NOT NULL DEFAULT '';
ALTER TABLE "zy_usr_user" ADD COLUMN "merged_into_id" TEXT;

CREATE TABLE "zy_sys_feedback" (
  "id" TEXT NOT NULL,
  "user_id" TEXT,
  "category" TEXT NOT NULL DEFAULT 'other',
  "content" TEXT NOT NULL,
  "contact" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'open',
  "admin_note" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "resolved_at" TIMESTAMP(3),
  CONSTRAINT "zy_sys_feedback_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "zy_sys_feedback_status_created_at_idx" ON "zy_sys_feedback"("status", "created_at");
CREATE INDEX "zy_sys_feedback_user_id_created_at_idx" ON "zy_sys_feedback"("user_id", "created_at");

ALTER TABLE "zy_sys_feedback"
  ADD CONSTRAINT "zy_sys_feedback_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "zy_usr_user"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
