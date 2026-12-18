-- 专有名词/类别展示：May、Monday、YouTube 等展示词形与类别。
ALTER TABLE "zy_cf_vocabulary"
ADD COLUMN "display_word" TEXT NOT NULL DEFAULT '',
ADD COLUMN "word_class" TEXT NOT NULL DEFAULT '';
