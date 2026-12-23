-- 词汇量测试（VST）会话：题序/作答/分带正确率存 Json；
-- 逐题流水落 zy_log_training_record(type='vst')，词级掌握落 zy_usr_vocabulary_stat(type='vst')。
CREATE TABLE "zy_log_vst_session" (
    "id" TEXT NOT NULL,
    "learner_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "total" INTEGER NOT NULL DEFAULT 0,
    "current_band" INTEGER NOT NULL DEFAULT 0,
    "wrong_streak" INTEGER NOT NULL DEFAULT 0,
    "answered_count" INTEGER NOT NULL DEFAULT 0,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "answers" JSONB NOT NULL DEFAULT '[]',
    "score" INTEGER NOT NULL DEFAULT 0,
    "radar" JSONB NOT NULL DEFAULT '{}',
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zy_log_vst_session_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "zy_log_vst_session_learner_id_created_at_idx" ON "zy_log_vst_session"("learner_id", "created_at");

ALTER TABLE "zy_log_vst_session" ADD CONSTRAINT "zy_log_vst_session_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "zy_usr_learner"("id") ON DELETE CASCADE ON UPDATE CASCADE;