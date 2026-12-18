-- mastery 是由 reps + retrievability 推导的展示分，不再落库；
-- 读取时用 computeDisplayMastery 计算，避免存储值与当前记忆强度脱节。
ALTER TABLE "zy_usr_vocabulary_stat" DROP COLUMN IF EXISTS "mastery";
ALTER TABLE "zy_usr_typing_mode_stat" DROP COLUMN IF EXISTS "mastery";
ALTER TABLE "zy_usr_article_sentence_card" DROP COLUMN IF EXISTS "mastery";
