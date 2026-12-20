-- 每日学习记录把短语单独计数，避免把短语算进「新学单词数」。
ALTER TABLE "zy_log_daily_study_log" ADD COLUMN "phrase_count" INTEGER NOT NULL DEFAULT 0;
