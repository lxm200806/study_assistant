-- needs_reconfirm 是旧跨书核对功能的遗留标记：当前没有写入路径，
-- 掌握度已改为按 FSRS 状态和新的掌握分展示，直接删除该列。
ALTER TABLE "zy_usr_vocabulary_stat" DROP COLUMN IF EXISTS "needs_reconfirm";
