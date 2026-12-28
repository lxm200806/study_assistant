# 数据库表说明

本文档依据 `server/prisma/schema.prisma` 整理，对应 PostgreSQL 库 `zhiyu`。  
Prisma 模型名与真实表名不一致时，以表名为准。

当前共 41 张业务表，全部使用 `zy_` 前缀：

- `zy_cf_`：内容/配置，用户侧只读
- `zy_log_`：每日/按次持续增长
- `zy_usr_`：用户状态数据，有上界、不按天膨胀
- `zy_pay_`：资金、会员、权限、点数、订单

`_prisma_migrations` 是 Prisma 内部表，保留原名。

## 总览

| 模块 | 表名 | 作用 |
| --- | --- | --- |
| 账号 | `zy_usr_user` | 能登录的家庭账号。用户数、付费、日活、留存都统计这张表 |
| 账号 | `zy_usr_learner` | 学习者（孩子）。学习进度、课程、掌握度都挂在这里 |
| 账号 | `zy_log_account_daily_active` | 账号按日活跃，用于 DAU / 留存 |
| 英语 | `zy_cf_book` | 英语词书 |
| 英语 | `zy_cf_vocabulary` | 单词/词条内容 |
| 英语 | `zy_cf_book_vocabulary` | 词书与单词的多对多关系 |
| 英语 | `zy_usr_book_study_progress` | 某本词书本轮已练过的词 |
| 英语 | `zy_usr_vocabulary_stat` | 单词掌握度与 FSRS 复习状态 |
| 英语 | `zy_usr_word_score` | 词级掌握分缓存（总分 0–100 + 今日分） |
| 英语 | `zy_log_training_record` | 单次练习对错流水 |
| 英语 | `zy_usr_user_book_unlock` | 账号已解锁的词书 |
| 英语 | `zy_log_daily_study_log` | 每日英语学习量和连续天数 |
| 英语 | `zy_log_daily_word_review` | 每日词级作答聚合；Review 词一天只结算一次 FSRS |
| 对话 | `zy_log_chat_record` | AI 对话消息 |
| 对话 | `zy_log_speech_usage_log` | 语音识别/合成用量 |
| 语文 | `zy_cf_chinese_resource` | 语文资料包及同步状态 |
| 语文 | `zy_cf_chinese_published` | 题卡（草稿 / 已发布 / 废弃） |
| 语文 | `zy_cf_chinese_entry` | 语文词条（一首诗、一个成语等） |
| 语文 | `zy_cf_chinese_entry_grade` | 词条适用年级 |
| 语文 | `zy_cf_chinese_entry_level` | 词条适用级别 |
| 语文 | `zy_usr_chinese_course` | 学习者的语文课程 |
| 语文 | `zy_usr_chinese_course_item` | 课程包含哪些题卡 |
| 语文 | `zy_usr_chinese_review_state` | 语文 SM-2 复习状态 |
| 语文 | `zy_log_chinese_review_log` | 语文答题流水 |
| 拼读 | `zy_usr_learner_word_mark` | 收藏 / 跳过已掌握 / 错词本标记 |
| 拼读 | `zy_usr_article_sentence_card` | 短文句子的 FSRS 卡片 |
| 拼读 | `zy_usr_typing_mode_stat` | 键盘练习分模式的 FSRS 状态 |
| 拼读 | `zy_log_typing_session_log` | 键盘练习用时/字数流水 |
| 会员 | `zy_pay_membership_plan` | 套餐（免费/学科会员/加购/点数包） |
| 会员 | `zy_pay_payment_order` | 支付订单与套餐快照 |
| 权限 | `zy_pay_permission` | 细粒度权限目录 |
| 权限 | `zy_pay_plan_permission` | 套餐→权限映射与配额 |
| 权限 | `zy_pay_subscription` | 账号购买的套餐周期 |
| 权限 | `zy_pay_entitlement_grant` | 实际授权（订阅/赠送/试用/管理员） |
| 权限 | `zy_pay_usage_counter` | 每日/每月次数配额 |
| AI | `zy_pay_credit_wallet` | AI 点数余额 |
| AI | `zy_pay_credit_ledger` | AI 点数流水 |
| 账号 | `zy_log_auth_session` | 设备会话 |
| 账号 | `zy_log_admin_audit_log` | 管理端写操作审计 |
| 账号 | `zy_usr_push_token` | App/小程序推送 token |

---

## 账号与学习者

登录账号和孩子必须分开：用户数、会员、日活看 `zy_usr_user`；练习记录看 `zy_usr_learner`。  
一个账号下多个孩子都在 `zy_usr_learner` 里，用 `account_id` + `name` 区分，归档用 `archived_at`。

### `zy_usr_user`

能登录的家庭账号。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 账号 ID |
| `username` | TEXT | 唯一 | 登录名 |
| `password_hash` | TEXT | 必填 | 密码哈希，不存明文 |
| `is_admin` | BOOLEAN | 默认 `false` | 是否管理员 |
| `plan` | TEXT | 默认 `free` | 会员档位：`free` / `premium` |
| `plan_expires_at` | TIMESTAMP | 可空 | 会员到期时间 |
| `wx_open_id` | TEXT | 唯一，可空 | 微信 OpenID |
| `has_onboarded` | BOOLEAN | 默认 `false` | 是否完成首次引导 |
| `active_subject` | TEXT | 默认 `english` | 当前学科：`english` / `chinese` |
| `display_name` | TEXT | 可空 | 显示名 |
| `active_learner_id` | TEXT | 唯一，可空，外键 → `zy_usr_learner.id` | 当前选中的孩子 |
| `active_role` | TEXT | 默认 `parent` | 当前界面角色：`parent` / `student` |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |
| `updated_at` | TIMESTAMP | 自动更新 | 更新时间 |

接口仍返回 `accountType: 'parent'`，这是给前端用的展示字段，库里不再存账号类型。

### `zy_usr_learner`

学习者。英语练习、语文课程、对话用量都挂在这里。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 学习者 ID |
| `account_id` | TEXT | 外键 → `zy_usr_user.id`，级联删除 | 所属账号 |
| `name` | TEXT | 必填 | 孩子姓名 |
| `active_subject` | TEXT | 默认 `english` | 该孩子当前学科 |
| `archived_at` | TIMESTAMP | 可空 | 归档时间；有值表示已停用 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |
| `updated_at` | TIMESTAMP | 自动更新 | 更新时间 |

索引：`account_id`。

### `zy_log_account_daily_active`

账号日活。鉴权成功后按登录账号写入，不按学习者。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `user_id` | TEXT | 联合主键，外键 → `zy_usr_user.id`，级联删除 | 账号 |
| `date` | TEXT | 联合主键 | 日期 `YYYY-MM-DD`（UTC） |
| `last_seen_at` | TIMESTAMP | 默认 now | 当日最后一次鉴权时间 |

---

## 英语词书与练习

### `zy_cf_book`

一本英语词书，例如某年级教材词汇。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID v5（`bookContentId(code)`） | 词书 ID |
| `name` | TEXT | 必填 | 词书名称 |
| `code` | TEXT | 唯一 | 词书编码，接口常用这个查书 |
| `description` | TEXT | 可空 | 简介 |
| `level` | TEXT | 必填 | 程度或年级标记 |
| `word_count` | INTEGER | 默认 0 | 词数缓存 |
| `is_free` | BOOLEAN | 默认 `false` | 是否免费书；否则需会员或解锁 |
| `content_hash` | TEXT | 可空 | 词书 JSON 内容指纹，用于判断是否需要重新同步 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |

### `zy_cf_vocabulary`

一条英语单词或短语。全库按拼写唯一：多本书共用一行；课本里的规范释义和例句也放在这里，`zy_cf_book_vocabulary` 只保留排序和可选的逐书覆盖。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID v5（`vocabularyContentId(word)`） | 单词 ID |
| `word` | TEXT | 唯一，必填 | 英文写法 |
| `meaning` | TEXT | 必填 | 全局中文释义 |
| `book_meaning` | TEXT | 默认空 | 课本规范释义（多本书共用；书级差异用 BookVocabulary.meaning 覆盖） |
| `phonetic` | TEXT | 可空 | 音标 |
| `image_url` | TEXT | 可空 | 配图地址 |
| `example_sentence` | TEXT | 可空 | 单词的单个例句（旧展示字段） |
| `example_items` | JSONB | 可空 | 规范例句及翻译（`[{ en, zh, role }]`；书级差异用 BookVocabulary.example_items 覆盖） |
| `english_meaning` | TEXT | 可空 | 英文释义 |
| `content_type` | TEXT | 可空 | 内容分类，用于知识图谱筛选 |
| `topic` | TEXT | 可空 | 主题分类 |
| `tags` | TEXT[] | 默认空数组 | 标签 |
| `sense_key` | TEXT | 默认空 | 旧义项键，保留兼容，不再拆义项 |
| `sense_label` | TEXT | 默认空 | 旧义项标签 |
| `phonetic_uk` | TEXT | 可空 | 英音音标 |
| `phonetic_us` | TEXT | 可空 | 美音音标 |
| `synonyms` | TEXT | 默认空 | 同义词 |
| `roots` | TEXT | 默认空 | 词根 |
| `etymology` | TEXT | 默认空 | 词源 |
| `phrases` | TEXT | 默认空 | 短语 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |


### `zy_cf_book_vocabulary`

词书和单词的多对多关系，记录该书中的顺序和可选的逐书覆盖。
书内释义/例句默认从 `zy_cf_vocabulary.book_meaning` / `example_items` 读取；只有与规范值不同才写入本表的覆盖列。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `book_id` | TEXT | 联合主键，外键 → `zy_cf_book.id` | 词书 |
| `word_id` | TEXT | 联合主键，外键 → `zy_cf_vocabulary.id` | 单词 |
| `sort_order` | INTEGER | 默认 0 | 在该书中的排序。Prisma 字段名是 `sortOrder`，物理列是 `sort_order` |
| `meaning` | TEXT | 可空 | 本书独有的中文释义覆盖；NULL 时用 Vocabulary.book_meaning |
| `example_items` | JSONB | 可空 | 本书独有的例句覆盖；NULL 时用 Vocabulary.example_items；API 的 exampleSentences 由 `example_items[].en` 派生 |

主键：`(book_id, word_id)`。  
索引：`(book_id, sort_order)`。

### `zy_usr_book_study_progress`

学习者在某本词书当前一轮练过哪些词，用来避免重复抽题。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `book_id` | TEXT | 联合主键，外键 → `zy_cf_book.id` | 词书 |
| `cycle_started_at` | TIMESTAMP | 默认 now | 本轮开始时间 |
| `practiced_word_ids` | TEXT[] | 默认空数组 | 本轮已练过的单词 ID |

主键：`(learner_id, book_id)`。

### `zy_usr_vocabulary_stat`

某学习者对某单词、某种练习类型的 FSRS 复习状态。  
`practice_count` / `correct_count` / `last_practice` 是随练习更新的展示缓存；正式次数和正确率以 `zy_log_training_record` 流水为准。`mastery` 不再落库，读取时由 `reps + retrievability` 计算；缓存仍会参与 FSRS、图谱和覆盖率计算，不要删。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `word_id` | TEXT | 联合主键，外键 → `zy_cf_vocabulary.id` | 单词 |
| `type` | TEXT | 必填 | 练习类型：`listening` / `speaking` / `reading` / `writing` |
| `practice_count` | INTEGER | 默认 0 | 练习次数（展示缓存） |
| `correct_count` | INTEGER | 默认 0 | 正确次数（展示缓存） |
| `last_practice` | TIMESTAMP | 可空 | 最近一次练习时间 |
| `score` | INTEGER | 默认 0 | 用户可理解的掌握分（0–99，按天结算） |
| `score_successes` | INTEGER | 默认 0 | 历史成功次数；第一次成功建立 60 基础分 |
| `wrong_streak` | INTEGER | 默认 0 | 连续失败次数 |
| `wrong_streak_high` | BOOLEAN | 默认 `false` | 本轮连错是否从 90+ 开始（决定 2 次还是 3 次判定忘记） |
| `due` | TIMESTAMP | 可空 | 下次应复习时间 |
| `stability` | DOUBLE | 默认 0 | FSRS 记忆稳定度 |
| `difficulty` | DOUBLE | 默认 0 | FSRS 难度 |
| `reps` | INTEGER | 默认 0 | 成功复习次数 |
| `lapses` | INTEGER | 默认 0 | 遗忘次数 |
| `fsrs_state` | TEXT | 默认 `New` | FSRS 状态，如 `New` / `Learning` / `Review` |
| `last_review` | TIMESTAMP | 可空 | 最近一次复习时间 |
| `retrievability` | DOUBLE | 默认 0 | 当前可提取概率 |
| `recent_lapse` | BOOLEAN | 默认 `false` | 最近是否刚遗忘 |
| `learning_steps` | INTEGER | 默认 0 | FSRS 学习步进 |
| `scheduled_days` | INTEGER | 默认 0 | FSRS 计划间隔天数 |

主键：`(learner_id, word_id, type)`。  
索引：`(learner_id, type, due)`。

### `zy_usr_word_score`

词级综合掌握分缓存。由各技能分数合成，供图鉴、词表和总览快速读取；终身分每天随结算更新，今日分随作答更新。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `word_id` | TEXT | 联合主键，外键 → `zy_cf_vocabulary.id`，级联删除 | 单词 |
| `score` | INTEGER | 默认 0 | 总分（0–100）= 认读分 + 拼写加分 |
| `recognize_score` | INTEGER | 默认 0 | 认读分（可由拼读推算，封顶 85） |
| `write_score` | INTEGER | 默认 0 | 拼写分（拼读综合或 writing） |
| `typing_score` | INTEGER | 默认 0 | 拼读综合分 |
| `today_score` | INTEGER | 默认 0 | 今日分（0–100） |
| `today_date` | TEXT | 默认空 | 今日分所属日期 |
| `practiced` | BOOLEAN | 默认 `false` | 是否练过 |
| `updated_at` | TIMESTAMP | 自动更新 | 更新时间 |

主键：`(learner_id, word_id)`。

索引：`(learner_id, score)`、`(learner_id, today_date)`。

综合分规则见 `doc/word-score.md`。

### `zy_log_daily_word_review`

每日词级作答聚合。同一学习者、词、技能、日期只保留一行：

- 认读类技能按 `zy_usr_vocabulary_stat.type` 聚合，拼读固定为 `typing`；
- 当天第一次作答前已经有练习记录的 Review 词，作答只写这张表，不逐次推进 FSRS；
- 会话/一组结束时结算：当天最后一次没对且尚未补救的行留到当天补救，隔天按 Again 结算；
- 结算评级：当天最后一次没对 → Again，一次全对 → Good，有错但最后改对 → Hard；
- `settled_at` 非空后，当天不再结算第二次；智能队列据此排除当天已写对的词、优先补救当天没写对的词。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `word_id` | TEXT | 联合主键，外键 → `zy_cf_vocabulary.id`，级联删除 | 单词 |
| `skill` | TEXT | 必填 | 认读技能或 `typing` |
| `date` | TEXT | 必填，YYYY-MM-DD | 应用时区日期 |
| `attempts` | INTEGER | 默认 0 | 当天作答次数 |
| `correct_count` | INTEGER | 默认 0 | 当天答对次数 |
| `first_try_correct` | BOOLEAN | 默认 `false` | 当天第一次作答是否正确 |
| `last_correct` | BOOLEAN | 默认 `false` | 当天最后一次作答是否正确 |
| `was_review` | BOOLEAN | 默认 `false` | 当天第一次作答前是否已有该技能练习 |
| `mode_stats` | JSONB | 默认 `{}` | 拼读各模式的当天次数与正确数 |
| `settled_at` | TIMESTAMP | 可空 | FSRS 已结算时间；非空表示当天不再结算 |
| `daily_score` | INTEGER | 默认 0 | 当天实时分（0–100），隔天由 date 自然归零 |
| `score_settled_at` | TIMESTAMP | 可空 | 终身掌握分已结算时间；非空后当天不再计分 |
| `created_at` / `updated_at` | TIMESTAMP | 自动 | 创建/更新时间 |

主键：`(learner_id, word_id, skill, date)`。索引：`(learner_id, date, skill)`、`(learner_id, settled_at)`、`(learner_id, score_settled_at)`。

### `zy_log_training_record`

单次英语练习流水，用于统计正确率和历史。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 记录 ID |
| `learner_id` | TEXT | 外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `word_id` | TEXT | 外键 → `zy_cf_vocabulary.id` | 单词 |
| `type` | TEXT | 必填 | 练习类型，与 `zy_usr_vocabulary_stat.type` 一致（`listening` / `speaking` / `reading` / `writing`） |
| `is_correct` | BOOLEAN | 必填 | 本次是否正确 |
| `created_at` | TIMESTAMP | 默认 now | 作答时间 |

### `zy_usr_user_book_unlock`

账号已解锁的非免费词书。会员也可直接访问，不依赖本表。解锁挂在账号上，不按孩子拆。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 解锁记录 ID |
| `user_id` | TEXT | 外键 → `zy_usr_user.id` | 账号 |
| `book_id` | TEXT | 外键 → `zy_cf_book.id` | 词书 |
| `created_at` | TIMESTAMP | 默认 now | 解锁时间 |

唯一约束：`(user_id, book_id)`。

### `zy_log_daily_study_log`

按自然日汇总英语学习量，并记录连续打卡天数。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `date` | TEXT | 联合主键 | 日期，通常为 `YYYY-MM-DD` |
| `word_count` | INTEGER | 默认 0 | 当日学习词数 |
| `streak` | INTEGER | 默认 0 | 截至当日的连续天数 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |

主键：`(learner_id, date)`。

---

## 对话与语音用量

### `zy_log_chat_record`

英语陪练聊天的一条消息。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 消息 ID |
| `learner_id` | TEXT | 外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `role` | TEXT | 必填 | `user` 或 `assistant` / `ai` |
| `content` | TEXT | 必填 | 消息正文 |
| `mode` | TEXT | 可空 | 对话模式，如自由聊、纠错等 |
| `created_at` | TIMESTAMP | 默认 now | 发送时间 |

### `zy_log_speech_usage_log`

语音识别或语音合成的调用记录，用于限额和统计。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 用量 ID |
| `learner_id` | TEXT | 外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `kind` | TEXT | 必填 | 用量类型，如 ASR / TTS |
| `created_at` | TIMESTAMP | 默认 now | 调用时间 |

索引：`(learner_id, created_at)`。

---

## 语文课程

语文内容按「词条 → 多张题卡」组织。  
成语不再绑定年级，只用 `difficulty` 分层：`primary` 基础、`xiaoshengchu` 拓展、`junior` 培优。

组课和学习只读 `status = 'published'` 的题卡。草稿、废弃也在同一张表，用 `status` 区分。

### `zy_cf_chinese_resource`

一份官方或用户上传的语文资料包，以及它同步到题库的版本。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 资源 ID |
| `owner_type` | TEXT | 必填 | `official` 官方包，或 `user` 用户上传 |
| `owner_id` | TEXT | 可空 | 资源归属，官方包可为空 |
| `path` | TEXT | 必填 | 文件相对路径 |
| `filename` | TEXT | 必填 | 原始文件名 |
| `mime` | TEXT | 可空 | MIME 类型 |
| `slug` | TEXT | 默认空 | 资料包标识，如 `elementary-idioms` |
| `status` | TEXT | 默认 `stored` | 处理状态，如 `stored` / `extracted` |
| `uploaded_by` | TEXT | 可空，外键 → `zy_usr_user.id` | 上传人（账号） |
| `synced_version` | INTEGER | 默认 0 | 已同步到题库的版本号 |
| `synced_hash` | TEXT | 默认空 | 已同步内容哈希，用于判断是否需要再同步 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |

索引：`(owner_type, slug)`。

### `zy_cf_chinese_published`

题卡总表。一门课里的每一道题都指向这里的一行。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 题卡 ID |
| `kind` | TEXT | 必填 | 内容种类：`poem` / `wenyan` / `idiom` / `saying` / `sentence` / `zi` |
| `level` | TEXT | 必填 | 旧级别 `L1`–`L4` |
| `grade` | TEXT | 默认空 | 年级；成语为空 |
| `prompt` | TEXT | 必填 | 题目 |
| `answer` | TEXT | 必填 | 答案 |
| `tags` | TEXT | 默认空 | 标签 |
| `source` | TEXT | 默认空 | 出处 |
| `source_resource_id` | TEXT | 可空，外键 → `zy_cf_chinese_resource.id` | 来源资料包 |
| `draft_id` | TEXT | 可空 | 历史草稿 ID，合并后可等于本行 `id` |
| `point_key` | TEXT | 唯一，可空 | 题卡稳定键，同步时用来判断插入还是更新 |
| `group_key` | TEXT | 默认空 | 学习组 |
| `sub_group_key` | TEXT | 默认空 | 组内子类 |
| `entry_key` | TEXT | 默认空 | 所属词条 |
| `lemma` | TEXT | 默认空 | 词条原文 |
| `question_type` | TEXT | 默认 `dictation` | 题型 |
| `audience` | TEXT | 默认 `all` | 适用对象 |
| `difficulty` | TEXT | 默认空 | 分层：`primary` / `xiaoshengchu` / `junior` |
| `is_active` | BOOLEAN | 默认 `true` | 是否上架 |
| `options` | JSONB | 默认 `{}` | 选项对象，如 `{"choices":["..."]}` |
| `status` | TEXT | 默认 `published` | `draft` / `published` / `discarded` |
| `created_by` | TEXT | 可空，外键 → `zy_usr_user.id` | 创建人 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |
| `published_at` | TIMESTAMP | 可空 | 发布时间；草稿为空 |

常用索引：`kind+level+grade`、`entry_key`、`group_key`、`question_type`、`difficulty`、`is_active`、`status`。

#### 题型 `question_type`

| 值 | 含义 |
| --- | --- |
| `dictation` | 默写 |
| `recite` | 背诵 |
| `char_judge` | 写法对错（旧题型，成语已改为选择题） |
| `pinyin_choice` | 选正确拼音 |
| `spelling_choice` | 选正确写法 |
| `meaning_choice` | 选正确意思 |
| `context_choice` | 按语境选成语 |
| `usage_judge` | 判断句子里用法对不对 |

### `zy_cf_chinese_entry`

一个语文知识点本身，不存具体题目。  
年级、级别只存在关联表，不再在词条上重复存字符串。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 词条行 ID |
| `entry_key` | TEXT | 唯一 | 业务主键，如 `idiom:一丝不苟`、`poem:...` |
| `kind` | TEXT | 必填 | 内容种类 |
| `lemma` | TEXT | 默认空 | 展示名称 |
| `tags` | TEXT | 默认空 | 标签 |
| `source` | TEXT | 默认空 | 出处 |
| `updated_at` | TIMESTAMP | 自动更新 | 更新时间 |

### `zy_cf_chinese_entry_grade`

词条和年级的多对多。删除词条时级联删除。成语同步时会清掉这些关联。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `entry_key` | TEXT | 联合主键，外键 → `zy_cf_chinese_entry.entry_key` | 词条 |
| `grade` | TEXT | 联合主键 | 年级，如 `三年级上` |

索引：`grade`。

### `zy_cf_chinese_entry_level`

词条和级别的多对多。成语同步时同样会清掉。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `entry_key` | TEXT | 联合主键，外键 → `zy_cf_chinese_entry.entry_key` | 词条 |
| `level` | TEXT | 联合主键 | 级别 `L1`–`L4` |

### `zy_usr_chinese_course`

学习者的一门语文课。筛选条件决定以后「同步新词」会补进哪些题卡。  
每天学多久只看 `daily_minutes`；组课里的能量预算在内存里按分钟换算，不再落库。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 课程 ID |
| `learner_id` | TEXT | 外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `name` | TEXT | 必填 | 课程名 |
| `note` | TEXT | 默认空 | 备注 |
| `kinds` | TEXT | 默认空 | 勾选的内容种类，编码后的筛选串 |
| `levels` | TEXT | 默认空 | 勾选的级别 |
| `grades` | TEXT | 默认空 | 勾选的年级 |
| `difficulties` | TEXT | 默认空 | 勾选的分层：基础/拓展/培优 |
| `daily_minutes` | INTEGER | 默认 15 | 每天计划学习分钟数 |
| `review_default_test` | BOOLEAN | 默认 `false` | 有到期复习时，是否默认进入「测试」模式 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |

索引：`learner_id`。  
能量与时间换算：约 4 点能量 = 1 分钟，仅用于组课计算。

### `zy_usr_chinese_course_item`

课程里有哪些已发布题卡，以及展示顺序。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `course_id` | TEXT | 联合主键，外键 → `zy_usr_chinese_course.id`，级联删除 | 课程 |
| `point_id` | TEXT | 联合主键，外键 → `zy_cf_chinese_published.id` | 题卡 |
| `sort` | INTEGER | 默认 0 | 在课程中的顺序 |

### `zy_usr_chinese_review_state`

某学习者在某课程、某张题卡上的 SM-2 间隔重复状态。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `course_id` | TEXT | 联合主键，外键 → `zy_usr_chinese_course.id`，级联删除 | 课程 |
| `point_id` | TEXT | 联合主键，外键 → `zy_cf_chinese_published.id` | 题卡 |
| `n` | INTEGER | 默认 0 | 连续答对次数 |
| `ef` | DOUBLE | 默认 2.5 | 简易度因子 |
| `interval` | INTEGER | 默认 0 | 当前间隔天数 |
| `due` | DATE | 可空 | 下次复习日期 |
| `lapses` | INTEGER | 默认 0 | 遗忘次数 |
| `last` | DATE | 可空 | 最近一次复习日期 |

索引：`(learner_id, course_id, due)`。

### `zy_log_chinese_review_log`

语文每一次作答记录，用于今日进度、连续正确和统计。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 流水 ID |
| `learner_id` | TEXT | 外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `course_id` | TEXT | 外键 → `zy_usr_chinese_course.id`，级联删除 | 课程 |
| `point_id` | TEXT | 外键 → `zy_cf_chinese_published.id` | 题卡 |
| `quality` | INTEGER | 必填 | SM-2 质量分，越高表示越熟 |
| `is_new` | BOOLEAN | 必填 | 本次是否算新学 |
| `correct` | BOOLEAN | 必填 | 是否答对 |
| `created_at` | TIMESTAMP | 默认 now | 作答时间 |

索引：`(learner_id, course_id, created_at)`。

---

## 拼读 / 键盘练习

键盘练习的复习状态独立于英语四技能，不写入 `zy_usr_vocabulary_stat.writing`。跟写、听写、自测、默写分别记在 `zy_usr_typing_mode_stat`；短文句子记在 `zy_usr_article_sentence_card`。

### `zy_usr_learner_word_mark`

学习者对单词的收藏、跳过已掌握和错词本标记。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `word_id` | TEXT | 联合主键，外键 → `zy_cf_vocabulary.id`，级联删除 | 单词 |
| `favorite` | BOOLEAN | 默认 `false` | 是否收藏 |
| `skip_mastered` | BOOLEAN | 默认 `false` | 是否主动标记已掌握并跳过 |
| `in_wrong_book` | BOOLEAN | 默认 `false` | 是否在错词本 |
| `wrong_source` | TEXT | 默认空 | 错误来源：`word` 单词本身 / `sentence` 短文句子 |
| `wrong_streak` | INTEGER | 默认 0 | 错词本连续答对次数，达到阈值自动移出 |
| `updated_at` | TIMESTAMP | 自动更新 | 更新时间 |

主键：`(learner_id, word_id)`。  
索引：`(learner_id, in_wrong_book)`、`(learner_id, favorite)`。

### `zy_usr_article_sentence_card`

短文句子的 FSRS 卡片。`article_key` 为 `user:<文章 id>` 或 `builtin:<示例 id>`。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `article_key` | TEXT | 联合主键 | 文章键 |
| `sentence_index` | INTEGER | 联合主键 | 句子序号 |
| `text` | TEXT | 必填 | 句子原文 |
| `translation` | TEXT | 默认空 | 译文 |
| `practice_count` | INTEGER | 默认 0 | 练习次数（展示缓存） |
| `correct_count` | INTEGER | 默认 0 | 正确次数（展示缓存） |
| `last_practice` | TIMESTAMP | 可空 | 最近练习时间 |
| `due` | TIMESTAMP | 可空 | 下次复习时间 |
| `stability` | DOUBLE | 默认 0 | FSRS 稳定度 |
| `difficulty` | DOUBLE | 默认 0 | FSRS 难度 |
| `reps` | INTEGER | 默认 0 | 成功复习次数 |
| `lapses` | INTEGER | 默认 0 | 遗忘次数 |
| `fsrs_state` | TEXT | 默认 `New` | FSRS 状态 |
| `last_review` | TIMESTAMP | 可空 | 最近复习时间 |
| `retrievability` | DOUBLE | 默认 0 | 当前可提取概率 |
| `recent_lapse` | BOOLEAN | 默认 `false` | 最近是否刚遗忘 |
| `learning_steps` | INTEGER | 默认 0 | FSRS 学习步进 |
| `scheduled_days` | INTEGER | 默认 0 | FSRS 计划间隔天数 |

主键：`(learner_id, article_key, sentence_index)`。  
索引：`(learner_id, due)`。

### `zy_usr_typing_mode_stat`

键盘练习按方式分开记复习。跟写、听写、自测、默写不共用 `writing` 卡片。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `learner_id` | TEXT | 联合主键，外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `word_id` | TEXT | 联合主键，外键 → `zy_cf_vocabulary.id`，级联删除 | 单词 |
| `mode` | TEXT | 联合主键 | `follow` / `dictation` / `self` / `recall` |
| `practice_count` | INTEGER | 默认 0 | 练习次数（展示缓存） |
| `correct_count` | INTEGER | 默认 0 | 正确次数（展示缓存） |
| `last_practice` | TIMESTAMP | 可空 | 最近练习时间 |
| `score` | INTEGER | 默认 0 | 用户可理解的掌握分（0–99） |
| `score_successes` | INTEGER | 默认 0 | 历史成功次数 |
| `wrong_streak` | INTEGER | 默认 0 | 连续失败次数 |
| `wrong_streak_high` | BOOLEAN | 默认 `false` | 本轮连错是否从 90+ 开始 |
| `due` | TIMESTAMP | 可空 | 下次复习时间 |
| `stability` | DOUBLE | 默认 0 | FSRS 稳定度 |
| `difficulty` | DOUBLE | 默认 0 | FSRS 难度 |
| `reps` | INTEGER | 默认 0 | 成功复习次数 |
| `lapses` | INTEGER | 默认 0 | 遗忘次数 |
| `fsrs_state` | TEXT | 默认 `New` | FSRS 状态 |
| `last_review` | TIMESTAMP | 可空 | 最近复习时间 |
| `retrievability` | DOUBLE | 默认 0 | 当前可提取概率 |
| `recent_lapse` | BOOLEAN | 默认 `false` | 最近是否刚遗忘 |
| `learning_steps` | INTEGER | 默认 0 | FSRS 学习步进 |
| `scheduled_days` | INTEGER | 默认 0 | FSRS 计划间隔天数 |

主键：`(learner_id, word_id, mode)`。  
索引：`(learner_id, mode, due)`。

### `zy_log_typing_session_log`

一组键盘练习的用时和字数，只属于当前学习者。速度图和练习热力图读这张表。

| 字段 | 类型 | 约束 | 含义 |
| --- | --- | --- | --- |
| `id` | TEXT | 主键，UUID | 会话 ID |
| `learner_id` | TEXT | 外键 → `zy_usr_learner.id`，级联删除 | 学习者 |
| `date` | TEXT | 必填 | 日期，通常为 `YYYY-MM-DD` |
| `duration_ms` | INTEGER | 必填 | 练习时长（毫秒） |
| `typed_chars` | INTEGER | 必填 | 输入字符数 |
| `correct_chars` | INTEGER | 必填 | 正确字符数 |
| `item_count` | INTEGER | 必填 | 题目数 |
| `correct_count` | INTEGER | 必填 | 正确题数 |
| `kind` | TEXT | 必填 | 练习类型 |
| `created_at` | TIMESTAMP | 默认 now | 创建时间 |

索引：`(learner_id, date)`。

---

## 主要关系

```text
zy_usr_user
 ├─ zy_usr_learner（account_id）
 │    ├─ zy_usr_book_study_progress / zy_usr_vocabulary_stat / zy_log_training_record / zy_log_daily_study_log
 │    ├─ zy_log_chat_record / zy_log_speech_usage_log
 │    ├─ zy_usr_learner_word_mark
 │    ├─ zy_usr_article_sentence_card
 │    ├─ zy_usr_typing_mode_stat / zy_log_typing_session_log
 │    └─ zy_usr_chinese_course
 │         ├─ zy_usr_chinese_course_item → zy_cf_chinese_published
 │         ├─ zy_usr_chinese_review_state → zy_cf_chinese_published
 │         └─ zy_log_chinese_review_log → zy_cf_chinese_published
 ├─ zy_log_account_daily_active
 ├─ zy_usr_user_book_unlock
 └─ zy_cf_chinese_resource / zy_cf_chinese_published.created_by

zy_cf_book ← zy_cf_book_vocabulary → zy_cf_vocabulary

zy_cf_chinese_entry ← zy_cf_chinese_entry_grade
zy_cf_chinese_entry ← zy_cf_chinese_entry_level
zy_cf_chinese_resource ← zy_cf_chinese_published
```

## 维护说明

- 改表结构请改 `server/prisma/schema.prisma` 并做迁移，然后同步更新本文档。
- 用户数 / DAU / 留存只统计 `zy_usr_user` 和 `zy_log_account_daily_active`，不要把 `zy_usr_learner` 算进去。
- 语文发布包同步时按 `point_key` 更新 `zy_cf_chinese_published`，按 `entry_key` 更新 `zy_cf_chinese_entry`。
- 成语词条的拼音、释义以 `server/data/build/chinese/idioms/` 下的分卷 JSON 为准，数据库只存发布后的题卡。
- 键盘拼读的复习状态写 `zy_usr_typing_mode_stat` / `zy_usr_article_sentence_card`，不要写 `zy_usr_vocabulary_stat.writing`。
- `zy_cf_book.id` / `zy_cf_vocabulary.id` 是确定性 UUID v5，分别由 `bookContentId(code)`、`vocabularyContentId(word)` 生成；用户、学习者、支付等运行数据仍是随机 UUID。新增内容必须显式传入确定性 ID，不要恢复 `@default(uuid())`。
