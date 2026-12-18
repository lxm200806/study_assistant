ALTER TABLE "zy_usr_user" ADD COLUMN "class_owner_enabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "zy_sys_setting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "zy_sys_setting_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "zy_grp_class_group" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "invite_code" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 0,
    "vip_code_quota" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "zy_grp_class_group_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zy_grp_class_group_invite_code_key" ON "zy_grp_class_group"("invite_code");
CREATE INDEX "zy_grp_class_group_owner_id_idx" ON "zy_grp_class_group"("owner_id");

CREATE TABLE "zy_grp_class_member" (
    "id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMP(3),
    "vip_started_at" TIMESTAMP(3),
    "vip_expires_at" TIMESTAMP(3),
    CONSTRAINT "zy_grp_class_member_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zy_grp_class_member_group_id_account_id_key" ON "zy_grp_class_member"("group_id", "account_id");
CREATE INDEX "zy_grp_class_member_account_id_idx" ON "zy_grp_class_member"("account_id");

CREATE TABLE "zy_grp_vip_code" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unused',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "redeemed_at" TIMESTAMP(3),
    CONSTRAINT "zy_grp_vip_code_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zy_grp_vip_code_code_key" ON "zy_grp_vip_code"("code");
CREATE INDEX "zy_grp_vip_code_group_id_idx" ON "zy_grp_vip_code"("group_id");
CREATE INDEX "zy_grp_vip_code_member_id_idx" ON "zy_grp_vip_code"("member_id");

ALTER TABLE "zy_grp_class_group" ADD CONSTRAINT "zy_grp_class_group_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "zy_usr_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "zy_grp_class_member" ADD CONSTRAINT "zy_grp_class_member_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "zy_grp_class_group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "zy_grp_class_member" ADD CONSTRAINT "zy_grp_class_member_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "zy_usr_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "zy_grp_vip_code" ADD CONSTRAINT "zy_grp_vip_code_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "zy_grp_class_group"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "zy_grp_vip_code" ADD CONSTRAINT "zy_grp_vip_code_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "zy_grp_class_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "zy_grp_vip_code" ADD CONSTRAINT "zy_grp_vip_code_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "zy_usr_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
