-- 词汇量测试改了出题和估分方式，旧版做到一半的会话没法接着算，记为已放弃。
-- 已完成的旧记录保留原样。
UPDATE "zy_log_vst_session" SET "status" = 'abandoned' WHERE "status" = 'active';
