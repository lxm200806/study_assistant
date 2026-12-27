-- 综合分改为固定按「拼写 60% + 认读 40%」合成，没练的一项按 0。
-- 用缓存里已有的两项分数重算旧数据；各技能分数本身不变。
UPDATE "zy_usr_word_score"
SET "score" = ROUND(("write_score" * 3 + "recognize_score" * 2) / 5.0);
