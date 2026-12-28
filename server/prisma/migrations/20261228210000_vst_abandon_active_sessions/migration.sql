-- 词汇量测试改了题库难度排序（教材词按年级学期严格在前），
-- 旧版进行中的会话按新排序重放会算出不一致的分数，记为已放弃。
-- 已完成的旧记录保留原样。
UPDATE "zy_log_vst_session" SET "status" = 'abandoned' WHERE "status" = 'active';
