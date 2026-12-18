-- 这些表已有自然唯一键，代理 UUID 没有任何外键/查询引用；
-- 直接用自然键作主键，省掉 UUID 列和重复的唯一索引。

-- BookStudyProgress
DROP INDEX "zy_usr_book_study_progress_learner_id_book_id_key";
ALTER TABLE "zy_usr_book_study_progress" DROP CONSTRAINT "zy_usr_book_study_progress_pkey";
ALTER TABLE "zy_usr_book_study_progress" DROP COLUMN "id";
ALTER TABLE "zy_usr_book_study_progress" ADD CONSTRAINT "zy_usr_book_study_progress_pkey" PRIMARY KEY ("learner_id", "book_id");

-- VocabularyStat
DROP INDEX "zy_usr_vocabulary_stat_learner_id_word_id_type_key";
ALTER TABLE "zy_usr_vocabulary_stat" DROP CONSTRAINT "zy_usr_vocabulary_stat_pkey";
ALTER TABLE "zy_usr_vocabulary_stat" DROP COLUMN "id";
ALTER TABLE "zy_usr_vocabulary_stat" ADD CONSTRAINT "zy_usr_vocabulary_stat_pkey" PRIMARY KEY ("learner_id", "word_id", "type");

-- TypingModeStat
DROP INDEX "zy_usr_typing_mode_stat_learner_id_word_id_mode_key";
ALTER TABLE "zy_usr_typing_mode_stat" DROP CONSTRAINT "zy_usr_typing_mode_stat_pkey";
ALTER TABLE "zy_usr_typing_mode_stat" DROP COLUMN "id";
ALTER TABLE "zy_usr_typing_mode_stat" ADD CONSTRAINT "zy_usr_typing_mode_stat_pkey" PRIMARY KEY ("learner_id", "word_id", "mode");

-- DailyWordReview
DROP INDEX "zy_log_daily_word_review_learner_id_word_id_skill_date_key";
ALTER TABLE "zy_log_daily_word_review" DROP CONSTRAINT "zy_log_daily_word_review_pkey";
ALTER TABLE "zy_log_daily_word_review" DROP COLUMN "id";
ALTER TABLE "zy_log_daily_word_review" ADD CONSTRAINT "zy_log_daily_word_review_pkey" PRIMARY KEY ("learner_id", "word_id", "skill", "date");

-- DailyStudyLog
DROP INDEX "zy_log_daily_study_log_learner_id_date_key";
ALTER TABLE "zy_log_daily_study_log" DROP CONSTRAINT "zy_log_daily_study_log_pkey";
ALTER TABLE "zy_log_daily_study_log" DROP COLUMN "id";
ALTER TABLE "zy_log_daily_study_log" ADD CONSTRAINT "zy_log_daily_study_log_pkey" PRIMARY KEY ("learner_id", "date");
