# 算法设计文档总览

本目录把知语（Study Assistant）里的学习算法按领域拆成可独立阅读的设计文档。每篇文档都按「输入与数据表 → 公式/状态机 → 触发时机 → 边界条件 → 单测与审计结论」组织，便于在产品规则或代码改动时同步更新。

> 约定
>
> - 所有「日期」都以 `todayKey()` 为准，默认时区 `APP_TIMEZONE=Asia/Shanghai`（`server/src/utils/date-key.ts`）；不要用 UTC 日期直接切天。
> - 纯逻辑尽量与 Prisma 访问分离（`*-logic.ts`、`sm2.ts`、`grade.ts`、`vst-logic.ts`、`typing-logic.ts`、`word-score.ts` 等），随机源或当前时间通过参数注入，便于固定单测。
> - 每个算法的代码改动都要同时更新本文档对应章节与 `server/src/**` / `appx/tests/**` 下的回归单测。

## 文档索引

| 文档 | 范围 | 主要代码 | 主要单测 |
| --- | --- | --- | --- |
| [01-english-fsrs-and-daily-review.md](./01-english-fsrs-and-daily-review.md) | 英语 FSRS 调度、掌握度派生、每日聚合与延迟结算、快速筛选评级 | `server/src/services/review-engine.service.ts`、`daily-review.service.ts`、`screening-logic.ts`、`screen.service.ts`、`training.service.ts`、`typing-schedule.ts` | `review-engine.test.ts`、`screening-logic.test.ts`、`daily-review-repeat.test.ts`、`typing-schedule.test.ts`、`integration/critical-flows.test.ts` |
| [02-english-session-selection.md](./02-english-session-selection.md) | 掌握度聚合、覆盖/薄弱/复习/智能/单元选词、智能组卷配额、词书循环 | `server/src/services/mastery-aggregate.service.ts`、`coverage-logic.ts`、`coverage.service.ts`、`smart-queue.ts` | `coverage-logic.test.ts`、`coverage-crossbook.test.ts`、`smart-queue.test.ts`、`mastery-aggregate.test.ts` |
| [03-word-score.md](./03-word-score.md) | 0–99 终身掌握分、今日分、技能传导与综合分、结算/缓存/汇总、回填 | `server/src/services/word-score.ts`、`word-score-logic.ts`、`word-score.service.ts`、`server/scripts/backfill-word-scores.ts` | `word-score.test.ts`、`word-score-logic.test.ts`、`integration/critical-flows.test.ts` |
| [04-vst.md](./04-vst.md) | 词汇量测试（VST）：抽样池、干扰项、classic/CAT 流程、分带估分雷达、续测与历史 | `server/src/services/vst-logic.ts`、`vst.service.ts`、`server/src/data/vocabulary/vst-pool.ts`、`appx/utils/vst-report.ts` | `vst-logic.test.ts`、`vst.service.test.ts`、`appx/tests/vst.test.ts` |
| [05-typing.md](./05-typing.md) | 拼读/键盘练习：服务端队列与调度、错词本毕业、每日去重、前后端文本归一化、拼写阶梯、逐字反馈 | `server/src/services/typing-logic.ts`、`typing.service.ts`、`typing-schedule.ts`、`typing-article.service.ts`、`appx/utils/typing*.ts`、`appx/typing-engine/*` | `typing-logic.test.ts`、`typing-schedule.test.ts`、`appx/tests/typing*.test.ts` |
| [06-chinese.md](./06-chinese.md) | 语文 SM-2、判分、0–100 掌握度与衰减、题卡能量、课程/今日计划、学习/测试/背诵/筛选模式、快速筛选 placement | `server/src/chinese/sm2.ts`、`grade.ts`、`mastery.ts`、`cards.ts`、`schedule.ts`、`study-modes.ts`、`review.service.ts`、`course-logic.ts`、`course.service.ts`、`progress.ts` | `chinese/chinese.test.ts`、`course-logic.test.ts`、`review.service.test.ts` |
| [07-stats-speech-and-content.md](./07-stats-speech-and-content.md) | 每日学习量/连续天数/周报、图鉴汇总（平均 vs 求和）、口语评分、聊天词汇匹配、音标/音节/词图/选项/认读辅助算法 | `server/src/services/daily-study.service.ts`、`graph-logic.ts`、`speech.service.ts`、`vocab-match.service.ts`、`appx/utils/*` | `daily-study.service.test.ts`、`graph-logic.test.ts`、`speech.service.test.ts`、`vocab-match.test.ts`、`appx/tests/*` |
| [08-business-rules.md](./08-business-rules.md) | 注册节流、短信验证码、权益合成、订单/退款、知豆发放、班级码/有效期、微信账单解析 | `server/src/services/register-throttle.ts`、`sms-code.ts`、`wechat-bill-logic.ts`、`billing-logic.ts`、`zhidou-logic.ts`、`class-logic.ts`、`server/src/entitlements/entitlement-logic.ts` | `register-throttle.test.ts`、`sms-code.test.ts`、`wechat-bill-logic.test.ts`、`billing-logic.test.ts`、`zhidou-logic.test.ts`、`class-logic.test.ts`、`entitlement.service.test.ts` |

## 全量算法清单（代码盘点）

### 英语学习

| 算法/模块 | 位置 | 说明 |
| --- | --- | --- |
| FSRS 调度与掌握度 | `server/src/services/review-engine.service.ts` | ts-fsrs 配置、rating 映射、`displayMastery`、薄弱原因、薄弱优先分、历史回放 |
| 每日词级聚合 | `server/src/services/daily-review.service.ts` | `zy_log_daily_word_review`、当天去重、延迟 FSRS 结算、分数结算入口 |
| 快速筛选 | `server/src/services/screening-logic.ts`、`screen.service.ts` | 筛选评级、placement 调度、队列排除、错词本标记、立即结算 |
| 掌握度聚合与优先级 | `server/src/services/mastery-aggregate.service.ts` | 四技能聚合、`min(recognize, write)`、`getPriorityScore` |
| 会话选词 | `server/src/services/coverage-logic.ts`、`coverage.service.ts` | coverage/smart/weak/review/unit 五种模式、跨书覆盖、循环重置 |
| 智能组卷配额 | `server/src/services/smart-queue.ts` | 新词 30%、最近错词 20%、leech 上限 3、当天稳定抖动 |
| 单词掌握分 | `server/src/services/word-score.ts`、`word-score-logic.ts`、`word-score.service.ts` | 0–99 终身分状态机、今日分、综合分、结算与缓存 |
| 拼读/键盘练习 | `server/src/services/typing-logic.ts`、`typing.service.ts`、`typing-schedule.ts`、`typing-article.service.ts` | 队列来源、错词本毕业、当天角色、句子拆句、短文卡片、历史聚合 |
| 口语/聊天词汇 | `server/src/services/speech.service.ts`、`vocab-match.service.ts` | 口语得分、通过阈值、ASR 路由与额度；书内词整词匹配并记听说练习 |
| 认读/拼读前端 | `appx/utils/typing-session.ts`、`typing-flow.ts`、`typing.ts`、`typing-char-state.ts`、`quiz-options.ts`、`recognition-session.ts`、`round-report.ts`、`appx/typing-engine/*` | 拼写关卡、进度、选项去重、逐字标记、成绩单、键盘输入归一化 |

### 语文学习

| 算法/模块 | 位置 | 说明 |
| --- | --- | --- |
| SM-2 复习 | `server/src/chinese/sm2.ts` | 间隔、难度因子、遗忘重置、placement 长间隔 |
| 判分 | `server/src/chinese/grade.ts` | 标点归一、编辑距离、95%/80% 阈值、判断/选择题、展示答案 |
| 掌握度 | `server/src/chinese/mastery.ts` | 0–100 增长/下降/衰减、复习间隔、标签、日志/卡片状态重建、到期判定 |
| 题卡能量与分组 | `server/src/chinese/cards.ts` | 各题型/文体能量表、分钟换算、分组/拆卷/展示 |
| 课程与今日计划 | `server/src/chinese/schedule.ts`、`course.service.ts`、`course-logic.ts` | 词条聚类与排序、新词/复习打包、课程预览、今日预算与已用扣减、额外分钟 |
| 学习模式 | `server/src/chinese/study-modes.ts`、`review.service.ts` | learn/test/recite/filter 行为、答案保护、筛选 placement、同词条联动 |
| 进度文案与统计 | `server/src/chinese/progress.ts`、`course.service.ts` | 掌握汇总、薄弱类型、连续正确、剩余时间、家长/学生文案 |

### 通用统计与业务规则

| 算法/模块 | 位置 | 说明 |
| --- | --- | --- |
| 每日学习记录 | `server/src/services/daily-study.service.ts` | 新词/短语计数、连续天数、时长 2h 封顶、知语分快照、历史与周报 |
| 图鉴汇总 | `server/src/services/graph-logic.ts`、`graph.service.ts` | 状态计数、覆盖率、平均综合分、主题/体裁统计、最弱主题 |
| 注册节流/短信 | `server/src/services/register-throttle.ts`、`sms-code.ts` | 分档等待、每日次数、验证码哈希与 5 分钟过期 |
| 权益与计费 | `server/src/entitlements/entitlement-logic.ts`、`billing-logic.ts`、`zhidou-logic.ts` | 免费基线+付费覆盖、额度合并、订阅顺延、订单数量/金额/退款、每日知豆 |
| 班级与账单 | `server/src/services/class-logic.ts`、`wechat-bill-logic.ts` | 邀请码/VIP 码生成、有效期顺延、微信交易/退款 CSV 解析与状态映射 |

## 本次审计发现并修复的问题

| # | 问题 | 影响 | 修复 | 回归单测 |
| --- | --- | --- | --- | --- |
| 1 | VST classic 模式把 `wrongStreak >= 2` 当成结束条件，前两题连错会提前结束 40 题固定卷 | classic 成绩与雷达不完整 | `finished` 的连错停只在 `flow === 'cat'` 生效（`vst.service.ts`） | `vst.service.test.ts`「classic 前两题连错也不提前结束…」 |
| 2 | 当天 `dailyStudyLog` 若先被计时或知语分快照以 `streak=0` 创建，后续学词只加计数不补 `streak` | 当天/次日/周报连续天数错误 | 已有行在首次产生学习量且 `streak<=0` 时按昨天记录补算（`daily-study.service.ts`） | `daily-study.service.test.ts` |
| 3 | 语文今日计划在复习用完全部预算后，新词用 `remainingEnergy || available` 回退到完整预算 | 超出每日学习预算 | 新词预算直接使用 `remainingEnergy`（`chinese/schedule.ts`） | `chinese.test.ts`「does not give new cards the full budget again…」 |
| 4 | 语文快速筛选答对当前题卡仍按普通 SM-2 排到 1 天后，而同词条兄弟卡是 21 天 placement | 筛选通过的当前卡与词条其它卡间隔不一致，且没有兑现 `placement` 语义 | `sm2.schedule(..., placement=true)` 直接给 `n=4, interval=21`；`review.service.ts` 在筛选答对时启用 | `chinese.test.ts` SM-2 placement、`review.service.test.ts` |
| 5 | 智能组卷中带 `weak` 标记的新词会在第二/第四轮绕过每日新词额度 | 可能超出当天新词上限 | `take()` 统一强制新词上限；第二/第四轮明确跳过新词（`smart-queue.ts`） | `smart-queue.test.ts` |
| 6 | 覆盖优先级 `getPriorityScore` 内部重建 FSRS 字段时未使用调用方传入的 `now` | 固定时间/临界日期下评分与预期不一致 | `now` 透传到 `getPriorityScore` 与 `computeWeakPriorityScore`；`coverage.service.ts` 也传入 `now` | `coverage-logic.test.ts` |
| 7 | 掌握度聚合在全部技能 `retrievability=1` 时保留初始 `New` 状态，且 `due` 只跟随最低保持率技能而非全局最早到期 | 聚合状态/到期字段不准确 | 最低保持率从 `Infinity` 起算，`due` 独立取全部技能最早值（`mastery-aggregate.service.ts`） | `mastery-aggregate.test.ts` |
| 8 | `pickWeakestTopics` 依赖调用方预排序 | 传入未排序主题统计时取错最弱主题 | 函数内复制并按 `avgMastery` 升序排序（`graph-logic.ts`） | `graph-logic.test.ts` |
| 9 | `SPEECH_PASS_THRESHOLD` 配置非数字时阈值为 `NaN`，所有口语评测判不通过 | 配置错误导致全量失败 | 非法/空值回退 70，并裁剪到 0–100（`speech.service.ts`） | `speech.service.test.ts` |
| 10 | 拼读页重新打开默写/听写开关时按所有词补卡，可能为已完成的词重复补卡；当前卡就是该模式时又完全不补剩余词 | 重复练习或漏掉该模式 | 按 `done + future` 中已存在的 `(wordIndex, mode)` 去重，只补缺失词（`appx/utils/typing-flow.ts`） | `appx/tests/typing-flow.test.ts` |

## 审计中记录、暂未改变行为的设计边界

这些点不是明确的代码错误，但会影响规则理解，已在对应文档中标注：

- **语文快速筛选的 mastery 日志**：`ChineseReviewLog` 没有 `mode` 字段，`masteryFromLogs` 里的 `log.mode === 'filter'` 分支实际不会命中；目前依靠 `isNew && quality >= 5` 让筛选首答直接获得 placement 增益。对「已学过但不是新卡」的题卡，筛选通过后卡片状态已是 21 天 long interval，但日志掌握分按普通答对增长。
- **拼读每日结算统一评级**：同一天同一词的 `modeStats` 可能包含多个拼读模式，FSRS 结算对每个模式套用同一个「当天最终表现」评级（Good/Hard/Again），而不是各模式独立评级。
- **拼读 smart 队列的「最近错词」是错词本成员**：`recentWrong = inWrongBook`，且候选 `lapses` 恒为 0，因此 20% 最近错词配额会限制错词本词条在一组中的占比；错词本成员在 `count < 5` 的小组里不会出现。毕业需要连续答对 3 次。
- **智能组卷的新词额度**：调用方把 `dailyNewRemaining` 传为「本组剩余名额」，因此 30% 新词比例只在复习词充足时生效；不足时新词可填满整组。小样本（`count < 5`）新词配额为 1，且不分配最近错词名额。
- **每日学习量按词书循环计数**：`completeBookSession` 的 `newlyCovered` 按本书 `BookStudyProgress` 增量计算，跨书已学词进入新词书后仍可能计入当日新学计数；`coverage` 选词本身会把它们视为 covered 并降权。
- **语文 planTodayGroups 的保底与最低配额**：`packEntries` 在配额大于 0 时允许第一张卡即使单卡能量超过配额也进入；复习最低配额为 8 energy（`max(8, floor(available*0.55))`）。当 `available=0` 时复习仍可能保底出现一张，新词只有在 `remainingEnergy>0` 时才会有第一张保底。这些是当前产品行为，改动需同步文案与测试。
- **口语评分去重**：`computeSpeechScore` 词重叠用 `Set` 判断参考词是否出现，参考文本中重复词会被重复计数，转写文本中重复词只算一次；这是 70% 词分 + 30% 字符分的简化算法。

## 验证命令

```bash
# 后端单测（数据库集成用例默认跳过）
cd server && npm run test

# 后端构建与 lint
cd server && npm run build
cd .. && npm run lint:server

# APPX 单测与 lint
npm run appx:test
npm run lint:appx
```

完整测试清单与 CI 说明见仓库根目录 `CLAUDE.md`。
