CREATE TABLE "zy_usr_learning_word_projection" (
    "learner_id" TEXT NOT NULL,
    "word_id" TEXT NOT NULL,
    "practiced" BOOLEAN NOT NULL DEFAULT false,
    "due_at" TIMESTAMP(3),
    "weak" BOOLEAN NOT NULL DEFAULT false,
    "score" INTEGER NOT NULL DEFAULT 0,
    "practice_types" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "zy_usr_learning_word_projection_pkey" PRIMARY KEY ("learner_id", "word_id"),
    CONSTRAINT "zy_usr_learning_word_projection_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "zy_usr_learner"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "zy_usr_learning_word_projection_word_id_fkey" FOREIGN KEY ("word_id") REFERENCES "zy_cf_vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "zy_usr_learning_word_projection_learner_id_practiced_due_at_idx" ON "zy_usr_learning_word_projection"("learner_id", "practiced", "due_at");
CREATE INDEX "zy_usr_learning_word_projection_learner_id_weak_updated_at_idx" ON "zy_usr_learning_word_projection"("learner_id", "weak", "updated_at");
