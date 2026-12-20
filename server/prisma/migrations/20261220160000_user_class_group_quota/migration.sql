-- 可创建班级数量上限（按用户覆盖；为空时使用全局默认，后台可配置）
ALTER TABLE "zy_usr_user" ADD COLUMN "class_group_quota" INTEGER;
