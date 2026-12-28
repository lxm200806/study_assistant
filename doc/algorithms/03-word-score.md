# 单词记忆电量（Word Battery）算法详细设计

本文替换旧版「掌握分」设计。核心变化：**总分不再是静态的成就分，而是一个会随时间衰减的「电量」**——练对充电、按遗忘曲线放电、到期见底。用户可见的数字从六七个收敛为两个：**总电量（活的）**和**今日分（当天的）**。

相关概念：

- **FSRS** 决定「什么时候复习」（`due / stability / difficulty`），也决定电量「掉得多快」；
- **峰值电量（peak）** 决定「刚复习完能充到多满」，按天结算一次，存 `stat.score`（0–100）；
- **有效电量（battery）** 是展示值：`峰值 × 剩余保持率`，从复习完的满格一路掉到到期见底；
- **今日分** 记录「今天练得怎么样」，存 0–100 的 `dailyScore`，隔天自然清零。

电量不参与 FSRS 间隔计算（FSRS 按评级走，见 §7 的 Easy 升级除外——多练带来的收益体现在间隔上）。

代码位置：

- 纯规则（峰值状态机、合成）：`server/src/services/word-score.ts`（`word-score.test.ts`）
- 电量推导/快照/列表映射：`server/src/services/word-score-logic.ts`（`word-score-logic.test.ts`）
- 结算、缓存、汇总：`server/src/services/word-score.service.ts`
- 日聚合与 FSRS 结算：`server/src/services/daily-review.service.ts`、`review-engine.service.ts`
- 练习入口：`server/src/services/training.service.ts`、`typing.service.ts`、`screen.service.ts`
- 历史回填：`server/src/services/word-score-backfill.ts`（手工入口 `server/scripts/backfill-word-scores.ts`）
- 前端：`appx/utils/word-ring.ts`、`appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`

---

## 1. 模型总览

```
电量(显示, t) = 峰值 × relR(t)                    0–100，没练过为 null
relR(t) = clamp((R(t) − 0.9) / 0.1, 0, 1)        R = FSRS 遗忘曲线当前保持率
```

- 刚复习完：R ≈ 1 → 电量 ≈ 峰值（充满）；
- 间隔过半：R ≈ 0.95 → 电量 ≈ 峰值的一半；
- 到期日：R ≈ 0.9 → 电量 ≈ 0 → 红圈「该复习了」（到期判定仍看 `dueInDays ≤ 0`，两者天然一致）；
- 逾期越久电量越低，夹在 0。

**掉得快慢 = 忘得快慢**：间隔 1 天的词一天掉光；间隔 365 天的词一年才掉光。Learning/Relearning 卡片刚答过（t≈0，R≈1）显示满格；New 卡片从未练过，电量为 null（灰圈「—」）。

**峰值**是慢变量（长期掌握度）：首次练对 60×w，之后每次按天结算最多涨十几分，答错 −10，封顶 100。显示值掉到 0 不影响峰值——复习练对后又会充回峰值以上。

## 2. 数据模型

沿用现有表，**列语义变更，无结构迁移**：

| 表/字段 | 新含义 |
| --- | --- |
| `zy_usr_vocabulary_stat.score` | 该技能线的**峰值电量**（0–100，原 0–90/99） |
| `zy_usr_vocabulary_stat.score_successes` | 历史成功结算次数（首次成功建立 60×w 地板） |
| `zy_usr_vocabulary_stat.wrong_streak` | 连续 Again 结算次数 |
| `zy_usr_typing_mode_stat.*` | 同上，按拼读模式（follow/self/recall/dictation）分别记录 |
| `zy_log_daily_word_review.daily_score` | 当天实时今日分（0–100，不变） |
| `zy_log_daily_word_review.score_settled_at` | 峰值电量已结算时间（幂等标记，不变） |
| `zy_usr_word_score` | 词级缓存：`score`＝词级峰值、`recognize_score`＝认读峰值、`write_score`＝拼写峰值、`typing_score`＝拼读综合峰值、`today_score/today_date`、`practiced` |

`wrong_streak_high` 已停用，保留列不再读写。

## 3. 峰值状态机（`applyScoreOutcome`，按天结算一次）

输入 `WordScoreState { score, scoreSuccesses, wrongStreak }`、结算事件 `outcome ∈ {'good','hard','again'}`、当天该技能线**答对次数** `correctCount`、活动权重 `w`。

**活动权重 w：**

| 活动 | w |
| --- | --- |
| 认读 reading / 听力 listening / 口语 speaking / 拼写 writing | 1 |
| 默写 dictation / 听写 recall | 1 |
| 闪记 self | 0.7 |
| 跟打 follow | 0.3 |

**结算规则：**

```text
again:  score = max(0, score − 10)，wrongStreak + 1；
        连错 2 次且仍 > 60 时拉回 60（与旧版一致）

hard:   score = max(score, 60×w)（首次成功）；否则 + round(5×w)
        wrongStreak 清零，scoreSuccesses + 1

good:   gain = 10 + 2×min(3, correctCount − 1)         // 1 遍 +10、2 遍 +12、3 遍 +14、4 遍以上 +16
        score = max(score, 60×w)（首次成功）；否则 + round(gain×w)
        wrongStreak 清零，scoreSuccesses + 1

封顶 100，下限 0
```

- **练两遍 ≠ 练一遍**：同一天全对的遍数进入 `correctCount`，增益 10→16 封顶。封顶必须保留——同天集中重复对长期记忆增益很小，放开累加就会一天刷满、与真实记忆脱钩。
- **多练的额外收益走间隔**：全天全对且 ≥3 遍的结算，FSRS 评级升级为 Easy（§7），间隔拉长、掉电更慢。
- **Hard 与 Good 不再同分**：有错改对只 +5×w，全程一次对的 +10~16×w。旧版文档曾写「Hard 减半」但代码未实现，本版落实。
- **跟打不再带认读**：旧版 `follow>0 → 认读 40` 的地板删除；跟打只以 w=0.3 充拼写电池（照着打不能证明认识）。
- 例：认读第一天全对 1 遍 → 60；按时复习第 2 轮全对 2 遍 → 72；第 3 轮全对 3 遍 → 86；第 4 轮 → 100（封顶）。

## 4. 电量推导（展示值，读取时计算）

`word-score-logic.ts` 提供 `effectiveBattery(stat, now)`：

```text
未练（New 或 practiceCount=0）→ null
relR = clamp((R(now) − 0.9) / 0.1, 0, 1)     R 用 computeRetrievability（Learning 卡 t≈0 → R≈1）
电量 = round(峰值 × relR)
```

- 认读/拼写各取最近一次复习的技能线（与 `dueInDays` 一致）：
  - 认读线：reading / listening（有练过记录的）；
  - 拼写线：follow/self/recall/dictation 里最近练的，没有时用 writing。
- **认读有效电量** = max(reading, listening 各线的有效电量)；
- **拼写有效电量** = max(writing 线有效电量, 各拼读模式有效电量)；
- **总电量** = round(0.9 × 认读有效电量 + 0.1 × 拼写有效电量)。

只有认读的词最高 90 分（0.9×100）——「会认是掌握、会写是加分」的旧语义保留；只练拼写最高 10 分。

## 5. 今日分（`nextDailyScore`，不变）

`daily_word_review.daily_score`，每次作答实时更新，日期变化自然归零：

```text
答错:  current − 10（下限 0）
答对:  correctCountBefore === 0 ? +60 : +10（上限 100）
```

今日分只用于即时反馈（成绩单「今日」栏），不参与峰值和 FSRS。

## 6. 合成（`composeWordScore`）

```text
认读峰值 = max(reading, listening)                          // 各线 practiced 才计入
拼读综合峰值 = max(recall, dictation, self, follow)           // 峰值已在结算时按活动权重增长，合成不再二次加权
拼写峰值 = max(writing, 拼读综合峰值)                        // 0–100
词级峰值 = round(0.9 × 认读峰值 + 0.1 × 拼写峰值)             // 0–100，存 WordScore.score
```

- `recognizePracticed` 仅当有认读记录或默写类拼对过（拼写带认读，§7）；只有拼错记录不算认读过。
- `practiced = recognizePracticed || writePracticed`。
- 掌握口径：**`practiced && 词级峰值 ≥ 80`**（原 ≥90；含「熟练」「掌握」两档）。标签表不变：≥90 掌握 / ≥80 熟练 / ≥70 熟悉 / ≥60 了解 / <60 生疏（按峰值标）。

## 7. 结算流程

### 7.1 触发时机（不变）

1. 每次作答：`recordDailyReviewAttemptInTx` 更新当天聚合/今日分，并 `refreshWordScoreInTx` 写缓存（今日分立即可见）。
2. FSRS 结算入口之后（会话完成、拼读一轮结束、智能队列加载、`settleDailyReviews`）：
   - 查所有 `scoreSettledAt: null` 的日聚合行（含新词、所有技能），`date <= today`（或 `< today`）；今天 `lastCorrect=false` 且 `settleOnlyFinished=true` 跳过；
   - 调用 `applyScoreForDailyRowInTx(tx, row, now)`。

### 7.2 `applyScoreForDailyRowInTx`

1. 若 `row.scoreSettledAt` 非空：返回 false（幂等）。
2. `outcome = outcomeOverride ?? gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name`。
3. 拼读行（`skill === 'typing'`）：遍历 `modeStats` 中有 `attempts>0` 的模式；跳过 `__scored` 已记分的；每个模式用同一个 `outcome`、该模式权重 w、当天 `correctCount`（该模式当天答对数）调 `applyScoreOutcome`；upsert `TypingModeStat.score` 等列。
4. 拼读行随后按 §7.3 给认读记分。
5. 其他技能行：`applyScoreOutcome`（w=1，`correctCount = row.correctCount`），upsert `VocabularyStat`；认读行若当天已由拼写记过分且本次答对，不再加分（答错照扣）。
6. 更新日聚合行 `scoreSettledAt = now`。
7. `refreshWordScoreInTx` 重算该词缓存。

新状态机不需要稳定性，`applyScoreForDailyRowInTx` 不再读取/传递 `stability`；FSRS 结算（Phase A）与峰值结算（Phase B）相互独立，各自幂等。

### 7.3 拼写带认读（保留）

拼读行结算结果为 Good/Hard，且 self/recall/dictation 至少有一次拼对时：

1. 当天已有 reading/listening 聚合行 → 不记；
2. 当天已记过（`__recognized`）→ 不记；
3. 否则对 `VocabularyStat(type='reading')` 走一次 FSRS（Good/Hard），并按 w=1、当天拼读答对数记一次认读峰值结算，写 `__recognized`。

之后当天认读再答对不重复涨；答错照常扣。跟打（follow）不触发认读记分。

### 7.4 多练升级 Easy（新）

`settleDailyReviewsInTx` 结算 FSRS 时：`grade === Good && row.correctCount >= 3` 的日聚合行，评级由 Good 升级为 **Easy**。全天全对且练够 3 遍说明记得很牢，间隔拉长、掉电更慢；这是「多练」收益的主要落点。快速筛选不适用（其评级按次即时落，不按天聚合）。

### 7.5 快速筛选的 override（不变）

`submitScreenAnswer` 按 `gradeScreeningAnswer` 得到 name（Good/Hard/Again），先标记 FSRS `settledAt`，再调 `applyScoreForDailyRowInTx(tx, daily, now, name)` 立即落峰值并写 `scoreSettledAt`，避免当天二次结算。

## 8. 汇总口径

| 接口/函数 | 口径 | 公式 |
| --- | --- | --- |
| `getWordScoreSummary`（`/api/vocab/scores.summary`） | 求和（**峰值**） | `totalScore = Σ 已学词词级峰值`；`todayScore = Σ 今天有练习词的 todayScore` |
| `getStudyHistory` 的 `practiceScore` | 求和 | 每个日期 `DailyWordReview._sum.dailyScore` |
| `buildScoreSummary`（图谱 `scoreSummary`） | 平均（**峰值**） | 已学词词级峰值平均、今日分平均 |

- **知语分 = Σ 词级峰值，只增不减**：观己页的成就分数不会随到期掉电而「流失」；掉电只体现在每个词的圆环和红圈上。每天结算后重新快照。
- `masteredWords`：`practiced && score >= 80`（峰值，新口径）；`bands` 五档不变（按峰值）。
- `getWordScoreList`：排序 `score asc, wordId asc`（薄弱优先），`label` 按峰值；`todayScore` 仅在 `todayDate === today` 生效；返回行新增 `battery`（当前有效总电量，见 §9）。

## 9. API 与前端展示

- 响应字段：`charge` 更名 **`battery`**（0–100，有效总电量，未练 null），`/api/vocab/scores` 与图谱/词表页接口同步；`score` 保留为词级峰值。`validation/response/learning.ts` 同步，`npm run gen:api` 再生成前端类型。
- **词图圆环**（`appx/utils/word-ring.ts`）：环内数字与绿色弧都显示 `battery`（同一个活的值）；到期整圈变红 +「该复习了」；未练灰圈「—」。旧 `charge` 弧逻辑删除。
- **词卡详情**：大数字 = `battery`；下方小字展示稳定不掉的峰值分解「认读 X · 拼写 Y」（不再做 `+ =` 加法，两个子电池不随时间掉）。
- **成绩单**：`综合 X（+N）· 今日 Y` 不变——X 用词级峰值（刚练完峰值≈电量），`+N` 是本次练习峰值增量；`今天还要练 / 明天再见 / N 天后再见` 不变。
- **掌握筛选**：`practiced && score >= 80`（峰值）。
- **观己页**：知语分不变（Σ 峰值），历史曲线不变。

## 10. 历史回填

`WORD_SCORE_RULE_VERSION` 改为 **`battery-v1`**，发布后学员接口就绪即后台重放，线上无需手工命令；机制（版本标记、按词 Serializable 事务、失败不记版本）不变。

重放比旧版更简单——**不再重放 FSRS 稳定性**（新状态机不需要）：

1. 按日期回放 `DailyWordReview`：每行算 `gradeDailyReview` → 按 §3 状态机（含活动权重、当天答对数）推进各技能线峰值；
2. 拼写带认读规则同 §7.3；
3. 没有日聚合覆盖的旧统计，用 `seedState(practiceCount, correctCount)` 按对错交替构造保守峰值基线；
4. 只靠拼写认得、原来没有认读记录的词，补建 `VocabularyStat(reading)`；
5. 写回 stat 峰值列、每日行 `scoreSettledAt`、`__recognized` 标记，重建 `zy_usr_word_score`。

手工重跑：

```bash
cd server
npm run backfill:word-scores                 # 所有学习者
npm run backfill:word-scores -- --learner <learnerId>
```

## 11. 可调参数（集中一处，改动需回填）

| 参数 | 值 | 位置 |
| --- | --- | --- |
| 首次成功地板 | 60×w | `word-score.ts` |
| 每日全对基础增益 / 遍数增益 / 封顶 | 10 / +2×min(3,n−1) / 16 | `word-score.ts` |
| Hard 增益 | 5×w | `word-score.ts` |
| Again 扣分 / 连错拉回 | −10 / 2 次 >60 → 60 | `word-score.ts` |
| 活动权重 w | follow 0.3 / self 0.7 / 其余 1 | `word-score.ts` |
| 认读:拼写合成比 | 0.9 : 0.1 | `word-score.ts` |
| 电量衰减锚点 | R_due = 0.9（FSRS request_retention） | `word-score-logic.ts` |
| 掌握阈值 | 峰值 ≥ 80 | 前端 + `getWordScoreSummary` |
| Easy 升级条件 | Good 且当天答对 ≥3 | `daily-review.service.ts` |
| 回填版本 | `battery-v1` | `word-score-backfill.ts` |

## 12. 与旧版的差异清单

1. `scoreFromStability`（60 + 19·log10(S/2.3)）删除——分数不再由稳定期换算，改为「首次 60 + 每日有限增益」的直接状态机；
2. 认读/拼写封顶 90/99 删除——所有线峰值 0–100，总分用 0.9/0.1 加权；
3. `spellingBonus`（拼写/99×10）删除——被 0.9/0.1 加权取代；
4. `follow>0 → 认读 40` 地板删除——跟打只充拼写；
5. `charge`（剩余天数/间隔）删除——被 `battery`（峰值 × 剩余保持率）取代；
6. Hard 与 Good 分数区分（5×w vs 10~16×w）；
7. 同日全对遍数进入增益（10~16 封顶）；
8. 多练升级 Easy（间隔收益）；
9. 掌握阈值 90 → 80；
10. 回填不再重放 FSRS 稳定性。
