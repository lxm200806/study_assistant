-- 书内释义/例句上移到 Vocabulary：多本书共用一份，BookVocabulary 只保留
-- 链接、排序和可选的逐书覆盖，去掉完全重复的列和无人引用的代理主键。

-- 1) Vocabulary 增加规范字段
ALTER TABLE "zy_cf_vocabulary" ADD COLUMN "book_meaning" TEXT NOT NULL DEFAULT '',
ADD COLUMN "example_items" JSONB;

-- 2) 从书词关联回填规范释义/例句。当前数据每个词在各书中一致；
--    若未来出现不一致，保留在 BookVocabulary 的覆盖列里（见第 5 步）。
WITH canonical AS (
  SELECT DISTINCT ON (word_id)
    word_id,
    meaning,
    example_items
  FROM "zy_cf_book_vocabulary"
  ORDER BY word_id, book_id
)
UPDATE "zy_cf_vocabulary" AS v
SET "book_meaning" = COALESCE(c.meaning, ''),
    "example_items" = c.example_items
FROM canonical AS c
WHERE v.id = c.word_id;

-- 3) 全局单例句为空时，用规范例句的第一条补齐（全局图鉴的旧回退字段）。
UPDATE "zy_cf_vocabulary"
SET "example_sentence" = "example_items"->0->>'en'
WHERE "example_sentence" IS NULL
  AND "example_items" IS NOT NULL
  AND jsonb_array_length("example_items") > 0
  AND COALESCE("example_items"->0->>'en', '') <> '';

-- 4) BookVocabulary.meaning 改为可空覆盖列
ALTER TABLE "zy_cf_book_vocabulary" ALTER COLUMN "meaning" DROP NOT NULL,
ALTER COLUMN "meaning" DROP DEFAULT;

-- 5) 与规范值相同的行清空重复内容；不同的行保留为书级覆盖。
UPDATE "zy_cf_book_vocabulary" AS bv
SET "meaning" = NULL,
    "example_items" = NULL
FROM "zy_cf_vocabulary" AS v
WHERE bv.word_id = v.id
  AND bv.meaning IS NOT DISTINCT FROM v.book_meaning
  AND bv.example_items IS NOT DISTINCT FROM v.example_items;

-- 6) 删除完全冗余的列：英文释义可由 Vocabulary.english_meaning 读取，
--    例句可由 example_items[].en 派生。
ALTER TABLE "zy_cf_book_vocabulary" DROP COLUMN "english_meaning",
DROP COLUMN "example_sentences";

-- 7) 代理 id 无人引用；改为复合主键并去掉重复的唯一索引。
DROP INDEX "zy_cf_book_vocabulary_book_id_word_id_key";
ALTER TABLE "zy_cf_book_vocabulary" DROP CONSTRAINT "zy_cf_book_vocabulary_pkey";
ALTER TABLE "zy_cf_book_vocabulary" DROP COLUMN "id";
ALTER TABLE "zy_cf_book_vocabulary" ADD CONSTRAINT "zy_cf_book_vocabulary_pkey" PRIMARY KEY ("book_id", "word_id");
