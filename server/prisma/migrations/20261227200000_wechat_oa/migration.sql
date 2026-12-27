-- 服务号（公众号）粉丝与消息流水：回调处理关注/菜单/留言并入库，管理后台客服消息页回复。
CREATE TABLE "zy_usr_wechat_oa_follower" (
  "id" TEXT NOT NULL,
  "openid" TEXT NOT NULL,
  "subscribed" BOOLEAN NOT NULL DEFAULT true,
  "scene" TEXT NOT NULL DEFAULT '',
  "subscribed_at" TIMESTAMP(3),
  "unsubscribed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "zy_usr_wechat_oa_follower_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zy_usr_wechat_oa_follower_openid_key" ON "zy_usr_wechat_oa_follower"("openid");
CREATE INDEX "zy_usr_wechat_oa_follower_subscribed_updated_at_idx" ON "zy_usr_wechat_oa_follower"("subscribed", "updated_at");

CREATE TABLE "zy_log_wechat_oa_message" (
  "id" TEXT NOT NULL,
  "openid" TEXT NOT NULL,
  "direction" TEXT NOT NULL DEFAULT 'in',
  "msg_type" TEXT NOT NULL DEFAULT 'text',
  "dedupe_key" TEXT,
  "event" TEXT NOT NULL DEFAULT '',
  "event_key" TEXT NOT NULL DEFAULT '',
  "content" TEXT NOT NULL DEFAULT '',
  "replied_by" TEXT,
  "read_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "zy_log_wechat_oa_message_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zy_log_wechat_oa_message_dedupe_key_key" ON "zy_log_wechat_oa_message"("dedupe_key");
CREATE INDEX "zy_log_wechat_oa_message_openid_created_at_idx" ON "zy_log_wechat_oa_message"("openid", "created_at");
CREATE INDEX "zy_log_wechat_oa_message_direction_read_at_idx" ON "zy_log_wechat_oa_message"("direction", "read_at");
