-- AlterTable
ALTER TABLE "zy_cf_book" RENAME CONSTRAINT "zy_cf_book_id_pkey" TO "zy_cf_book_pkey";

-- AlterTable
ALTER TABLE "zy_cf_book_vocabulary" RENAME CONSTRAINT "zy_cf_book_vocabulary_id_pkey" TO "zy_cf_book_vocabulary_pkey";

-- AlterTable
ALTER TABLE "zy_cf_chinese_entry" RENAME CONSTRAINT "zy_cf_chinese_entry_id_pkey" TO "zy_cf_chinese_entry_pkey";

-- AlterTable
ALTER TABLE "zy_cf_chinese_entry_grade" RENAME CONSTRAINT "zy_cf_chinese_entry_grade_entry_key_grade_pkey" TO "zy_cf_chinese_entry_grade_pkey";

-- AlterTable
ALTER TABLE "zy_cf_chinese_entry_level" RENAME CONSTRAINT "zy_cf_chinese_entry_level_entry_key_level_pkey" TO "zy_cf_chinese_entry_level_pkey";

-- AlterTable
ALTER TABLE "zy_cf_chinese_published" RENAME CONSTRAINT "zy_cf_chinese_published_id_pkey" TO "zy_cf_chinese_published_pkey";

-- AlterTable
ALTER TABLE "zy_cf_chinese_resource" RENAME CONSTRAINT "zy_cf_chinese_resource_id_pkey" TO "zy_cf_chinese_resource_pkey";

-- AlterTable
ALTER TABLE "zy_cf_vocabulary" RENAME CONSTRAINT "zy_cf_vocabulary_id_pkey" TO "zy_cf_vocabulary_pkey";

-- AlterTable
ALTER TABLE "zy_log_account_daily_active" RENAME CONSTRAINT "zy_log_account_daily_active_user_id_date_pkey" TO "zy_log_account_daily_active_pkey";

-- AlterTable
ALTER TABLE "zy_log_admin_audit_log" RENAME CONSTRAINT "zy_log_admin_audit_log_id_pkey" TO "zy_log_admin_audit_log_pkey";

-- AlterTable
ALTER TABLE "zy_log_auth_session" RENAME CONSTRAINT "zy_log_auth_session_id_pkey" TO "zy_log_auth_session_pkey";

-- AlterTable
ALTER TABLE "zy_log_chat_record" RENAME CONSTRAINT "zy_log_chat_record_id_pkey" TO "zy_log_chat_record_pkey";

-- AlterTable
ALTER TABLE "zy_log_chinese_review_log" RENAME CONSTRAINT "zy_log_chinese_review_log_id_pkey" TO "zy_log_chinese_review_log_pkey";

-- AlterTable
ALTER TABLE "zy_log_daily_study_log" RENAME CONSTRAINT "zy_log_daily_study_log_id_pkey" TO "zy_log_daily_study_log_pkey";

-- AlterTable
ALTER TABLE "zy_log_daily_word_review" RENAME CONSTRAINT "zy_log_daily_word_review_id_pkey" TO "zy_log_daily_word_review_pkey";

-- AlterTable
ALTER TABLE "zy_log_speech_usage_log" RENAME CONSTRAINT "zy_log_speech_usage_log_id_pkey" TO "zy_log_speech_usage_log_pkey";

-- AlterTable
ALTER TABLE "zy_log_training_record" RENAME CONSTRAINT "zy_log_training_record_id_pkey" TO "zy_log_training_record_pkey";

-- AlterTable
ALTER TABLE "zy_log_typing_session_log" RENAME CONSTRAINT "zy_log_typing_session_log_id_pkey" TO "zy_log_typing_session_log_pkey";

-- AlterTable
ALTER TABLE "zy_pay_credit_ledger" RENAME CONSTRAINT "zy_pay_credit_ledger_id_pkey" TO "zy_pay_credit_ledger_pkey";

-- AlterTable
ALTER TABLE "zy_pay_credit_wallet" RENAME CONSTRAINT "zy_pay_credit_wallet_account_id_pkey" TO "zy_pay_credit_wallet_pkey";

-- AlterTable
ALTER TABLE "zy_pay_entitlement_grant" RENAME CONSTRAINT "zy_pay_entitlement_grant_id_pkey" TO "zy_pay_entitlement_grant_pkey";

-- AlterTable
ALTER TABLE "zy_pay_membership_plan" RENAME CONSTRAINT "zy_pay_membership_plan_code_pkey" TO "zy_pay_membership_plan_pkey";

-- AlterTable
ALTER TABLE "zy_pay_payment_order" RENAME CONSTRAINT "zy_pay_payment_order_id_pkey" TO "zy_pay_payment_order_pkey";

-- AlterTable
ALTER TABLE "zy_pay_payment_refund" RENAME CONSTRAINT "zy_pay_payment_refund_id_pkey" TO "zy_pay_payment_refund_pkey";

-- AlterTable
ALTER TABLE "zy_pay_permission" RENAME CONSTRAINT "zy_pay_permission_key_pkey" TO "zy_pay_permission_pkey";

-- AlterTable
ALTER TABLE "zy_pay_plan_permission" RENAME CONSTRAINT "zy_pay_plan_permission_plan_code_permission_key_pkey" TO "zy_pay_plan_permission_pkey";

-- AlterTable
ALTER TABLE "zy_pay_subscription" RENAME CONSTRAINT "zy_pay_subscription_id_pkey" TO "zy_pay_subscription_pkey";

-- AlterTable
ALTER TABLE "zy_pay_usage_counter" RENAME CONSTRAINT "zy_pay_usage_counter_id_pkey" TO "zy_pay_usage_counter_pkey";

-- AlterTable
ALTER TABLE "zy_usr_article_sentence_card" RENAME CONSTRAINT "zy_usr_article_sentence_card_learner_id_article_key_se_31836760" TO "zy_usr_article_sentence_card_pkey";

-- AlterTable
ALTER TABLE "zy_usr_book_study_progress" RENAME CONSTRAINT "zy_usr_book_study_progress_id_pkey" TO "zy_usr_book_study_progress_pkey";

-- AlterTable
ALTER TABLE "zy_usr_chinese_course" RENAME CONSTRAINT "zy_usr_chinese_course_id_pkey" TO "zy_usr_chinese_course_pkey";

-- AlterTable
ALTER TABLE "zy_usr_chinese_course_item" RENAME CONSTRAINT "zy_usr_chinese_course_item_course_id_point_id_pkey" TO "zy_usr_chinese_course_item_pkey";

-- AlterTable
ALTER TABLE "zy_usr_chinese_review_state" RENAME CONSTRAINT "zy_usr_chinese_review_state_learner_id_course_id_point_id_pkey" TO "zy_usr_chinese_review_state_pkey";

-- AlterTable
ALTER TABLE "zy_usr_learner" RENAME CONSTRAINT "zy_usr_learner_id_pkey" TO "zy_usr_learner_pkey";

-- AlterTable
ALTER TABLE "zy_usr_learner_word_mark" RENAME CONSTRAINT "zy_usr_learner_word_mark_learner_id_word_id_pkey" TO "zy_usr_learner_word_mark_pkey";

-- AlterTable
ALTER TABLE "zy_usr_push_token" RENAME CONSTRAINT "zy_usr_push_token_id_pkey" TO "zy_usr_push_token_pkey";

-- AlterTable
ALTER TABLE "zy_usr_typing_mode_stat" RENAME CONSTRAINT "zy_usr_typing_mode_stat_id_pkey" TO "zy_usr_typing_mode_stat_pkey";

-- AlterTable
ALTER TABLE "zy_usr_user" RENAME CONSTRAINT "zy_usr_user_id_pkey" TO "zy_usr_user_pkey";

-- AlterTable
ALTER TABLE "zy_usr_user_book_unlock" RENAME CONSTRAINT "zy_usr_user_book_unlock_id_pkey" TO "zy_usr_user_book_unlock_pkey";

-- AlterTable
ALTER TABLE "zy_usr_vocabulary_stat" RENAME CONSTRAINT "zy_usr_vocabulary_stat_id_pkey" TO "zy_usr_vocabulary_stat_pkey";

-- RenameIndex
ALTER INDEX "zy_pay_usage_counter_account_id_scope_id_permission_ke_b31e62fe" RENAME TO "zy_pay_usage_counter_account_id_scope_id_permission_key_per_key";

