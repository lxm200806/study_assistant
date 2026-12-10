-- 单词按义项存：默认义项 sense_key = ''，同形异义词使用独立 senseKey。
-- 旧 word 唯一索引改为 (word, sense_key) 唯一。
DROP INDEX "zy_cf_vocabulary_word_key";
CREATE UNIQUE INDEX "zy_cf_vocabulary_word_sense_key_key" ON "zy_cf_vocabulary"("word", "sense_key");
