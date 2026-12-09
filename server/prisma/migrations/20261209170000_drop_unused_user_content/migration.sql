-- 用户自建词单/短文功能已移除；删除停用表与自建词字段。
DROP TABLE IF EXISTS zy_usr_practice_list_item;
DROP TABLE IF EXISTS zy_usr_practice_list;
DROP TABLE IF EXISTS zy_usr_practice_article;
DROP TABLE IF EXISTS zy_usr_book_word_check;
ALTER TABLE zy_cf_vocabulary DROP COLUMN IF EXISTS "ownerLearnerId";
