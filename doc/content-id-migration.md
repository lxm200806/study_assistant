# 内容 ID 确定性迁移（预检与方案）

## 背景

`zy_cf_vocabulary.id`、`zy_cf_book.id` 改造前是 Prisma 随机 UUID：

- 正常 `content:sync` / 启动同步会按 `word` / `code` 复用已有行，ID 不变；
- 但重建词汇库、跨环境导入学习记录时，随机 UUID 会重新生成，旧学习记录里的
  `wordId` / `bookId` 就无法对应。

目标：把**内容主数据**改为确定性 UUID，用户、学习者、支付等运行数据保持随机 ID。

## 推荐方案：UUID v5

固定命名空间（`server/src/utils/content-id.ts`）：

```text
CONTENT_ID_NAMESPACE = 9f0e114c-71ce-4f62-a9b4-db4f9d43eadf
```

规则：

```text
zy_cf_vocabulary.id = UUIDv5(namespace, "vocabulary:" + word)
zy_cf_book.id       = UUIDv5(namespace, "book:" + code)
```

- `word` / `code` 使用数据库中最终存储的原文，不做 trim/lower；
- 命名空间和 key 前缀永远不要修改；
- `zy_cf_book_vocabulary.id` 仍可随机，它只是关联行，学习进度使用 `bookId/wordId`；
- 用户、学习者、订单、会话等继续使用随机 UUID。

## 预检（只读）

新增：

```bash
cd server
npm run content:id-preflight
```

只执行 `SELECT`，不会修改数据库。默认输出到：

```text
server/data/artifacts/english/migration-reports/content-id-<时间戳>/
  summary.json
  vocabulary-map.preview.json
  book-map.preview.json
```

检查内容：

- zy_cf_vocabulary / zy_cf_book 总数，现有 ID 中非标准 UUID 数量；
- 生成确定性新 ID，统计需变更/已经一致的数量；
- 新 ID 哈希冲突、与现有其他内容 ID 冲突（阻塞项）；
- word 首尾/连续空白、大小写变体，book code 同类问题；
- 各引用表行数（zy_usr_vocabulary_stat、zy_log_training_record、zy_log_daily_word_review、
  zy_usr_typing_mode_stat、zy_usr_learner_word_mark、zy_cf_book_vocabulary、zy_usr_book_word_check 等）；
- `zy_usr_book_study_progress.practiced_word_ids` 行数、元素数、未知 wordId、重复 wordId。

## 迁移步骤（预检通过后再做）

1. 备份数据库，在副本演练；
2. 生成临时映射表：
   - `vocab_id_map(old_id, new_id, word)`
   - `book_id_map(old_id, new_id, code)`
3. 先处理数组字段：`zy_usr_book_study_progress.practiced_word_ids` 不是外键，需要按映射重写；
4. 更新父表 ID：
   ```sql
   UPDATE "zy_cf_vocabulary" v SET id = m.new_id
   FROM vocab_id_map m WHERE v.id = m.old_id;

   UPDATE "zy_cf_book" b SET id = m.new_id
   FROM book_id_map m WHERE b.id = m.old_id;
   ```
   现有外键迁移大多带 `ON UPDATE CASCADE`，子表外键会跟随更新；
   执行前仍需在副本确认所有相关外键的 `confdeltype/confupdtype`。
5. 校验：
   - 父表 ID 全部为 v5；
   - 子表无孤儿；
   - 抽样用户掌握数据仍 join 到同一个 word；
   - `zy_usr_book_study_progress` 数组映射正确。
6. 更新应用创建路径，让 `syncBookByCode` / seed / 测试在创建时显式传入确定性 ID；
7. 之后再从 schema 去掉 `zy_cf_vocabulary.id`、`zy_cf_book.id` 的 `@default(uuid())`。

如果上线前没有历史用户数据，直接切换最省事，无需执行 ID 迁移。

## 边界情况

- **单词拼写修改**：仍会生成新 ID；需要额外的“旧词→新词”迁移映射，UUID v5 本身
  不解决改名。
- **zy_cf_book.code 修改**：同上；建议把 code 当作永久键，或维护 code rename 映射。
- **删除 zy_cf_vocabulary 行**：即使 ID 确定，删除再重建仍可能影响外键和数组引用；
  内容下架应移除书-词关联，不要删全局 zy_cf_vocabulary。
- **跨环境用户数据**：用户/学习者 ID 仍是随机的，迁移用户数据仍需独立映射；
  确定性 ID 只保证内容主数据可对应。

## 命令

```bash
cd server
npm run content:id-preflight                 # 只读预检
npm run content:id-migrate                   # 迁移 dry-run
npm run content:id-migrate -- --apply        # 真正执行（先备份）
```

迁移脚本会：

1. 生成 UUID v5 映射；
2. 在事务内创建临时映射表；
3. 重写 `zy_usr_book_study_progress.practiced_word_ids` 数组；
4. 更新 `zy_cf_vocabulary.id` / `zy_cf_book.id`，依赖 `ON UPDATE CASCADE` 更新子表外键；
5. 检查孤儿引用和数组引用，任何异常整体回滚；
6. 复核所有内容 ID。

## 当前状态

- 本地开发库已完成迁移：zy_cf_vocabulary 11,567 个、zy_cf_book 33 本，全部为 UUID v5；
- 引用计数迁移前后一致，`zy_usr_book_study_progress` 241 个 wordId 全部有效；
- 新内容创建路径（`syncBookByCode`、seed、集成测试）已显式使用确定性 ID；
- Prisma schema 已移除 `zy_cf_book.id` / `zy_cf_vocabulary.id` 的 `@default(uuid())`；
- 后端 335 个测试（含 DB 集成）通过。

生产/其他环境仍需按“备份 → 预检 → migrate --apply → 部署新代码”的顺序单独执行；
不要在新旧代码混跑期间让旧版本继续创建随机 ID。
