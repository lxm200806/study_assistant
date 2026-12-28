# 单词掌握分（Word Score）算法详细设计

本文是 `doc/word-score.md` 的详细版，把各项终身分、今日分、总分、结算时机、缓存、汇总口径和回填全部展开，便于逐条核对实现。相关概念：

- **FSRS** 决定「什么时候复习」，存 `due / stability / difficulty / retrievability`；
- **掌握分（Word Score）** 决定「现在掌握得多好」，总分满分 100，按天结算一次；
- **今日分** 记录「今天练得怎么样」，存 0–100 的 `dailyScore`，隔天自动清零；
- 分数不参与 FSRS 间隔计算。

代码位置：

- 纯规则：`server/src/services/word-score.ts`（`word-score.test.ts`）
- 快照/列表映射：`server/src/services/word-score-logic.ts`（`word-score-logic.test.ts`）
- 结算、缓存、汇总：`server/src/services/word-score.service.ts`
- 日聚合接入：`server/src/services/daily-review.service.ts`
- 练习入口：`server/src/services/training.service.ts`、`typing.service.ts`、`screen.service.ts`
- 回填脚本：`server/scripts/backfill-word-scores.ts`
- 前端：`appx/utils/round-report.ts`、`appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`

---

## 1. 数据模型

### 1.1 技能分状态列

`zy_usr_vocabulary_stat`（认读四技能）与 `zy_usr_typing_mode_stat`（拼读四模式）各有一套：

| 列 | 含义 |
| --- | --- |
| `score` | 单项终身掌握分：认读类 0–90，拼写类 0–99 |
| `score_successes` | 历史成功次数（`success` = Good/Hard 结算次数）；`0` 时第一次成功直接建立 60 |
| `wrong_streak` | 当前连续 Again 结算次数 |
| `wrong_streak_high` | 已停用（旧规则的高分段连错阈值），保留列不再读写 |

### 1.2 词级缓存 `WordScore`（`zy_usr_word_score`）

| 列 | 含义 |
| --- | --- |
| `score` | 总分 `overall`（0–100） |
| `recognize_score` | 认读分（0–90） |
| `write_score` | 拼写分（0–99） |
| `typing_score` | 拼读加权综合分（0–99） |
| `today_score` / `today_date` | 今天的实时综合分；`today_date` 不等于今天时跨天失效 |
| `practiced` | 是否已有任一技能/拼读练习证据 |

### 1.3 每日聚合 `DailyWordReview`

`zy_log_daily_word_review.daily_score` 保存当天实时分（0–100），`score_settled_at` 标记终身分已结算。按 `(learnerId, wordId, skill, date)` 唯一；拼读的 `mode_stats` 记录当天各模式 attempts/correct（`__allowRepeat`、`__recognized`＝当天已给认读记分、`__scored`＝当天已记分的方式，为附加标记）。

---

## 2. 终身分状态机（`applyScoreOutcome`）

输入 `WordScoreState { score, scoreSuccesses, wrongStreak }`、结算事件 `outcome ∈ {'good','hard','again'}` 和结算后的 FSRS 稳定期 `stability`（天）。函数不改入参。

换算 `scoreFromStability(S) = clamp(round(60 + 19·log10(S / 2.3)), 0, 99)`（S≤0 记 0）。

单项上限 `laneMax(skill)`：reading/listening 为 90，其余 99；起点和结果都不超过上限。

- **again**：`score − 10`；`wrongStreak` 到 2 且仍高于 60 时拉回 60。
- **good / hard**：
  - `scoreSuccesses == 0`：`max(score, 60)`；
  - 否则 `max(score, min(scoreFromStability(S), score + 10))`：答对不降分，一天最多涨 10（同一天连着答对会把稳定期抬得很快）。
  - `wrongStreak` 清零。

Hard 和 Good 的差别体现在稳定期里，分数不再单独减半。

按期全对的轨迹：60（第 0 天）→ 70（第 1 天）→ 80（第 8 天）→ 90（第 37 天）→ 99（约 5 个月）。

### 2.3 分档标签 `scoreLabel`

| 分数 | 标签 |
| --- | --- |
| `>= 90` | 掌握 |
| `>= 80` | 熟练 |
| `>= 70` | 熟悉 |
| `>= 60` | 了解 |
| `< 60` | 生疏 |

### 2.4 下次复习天数（`dueInDays`）

认读（reading/listening）和拼写（拼读模式，没有时用 writing）各取**最近一次复习**的技能（与练习页待复习一致）：`recentLapse` 或当天该项最后一次答错记 0，否则为到期日与今天相差的天数（最小 0）。`all` 取两项较小值。

- 词汇地图用 `dueInDays`：0 红色「该复习了」，否则「N 天后再见」；
- `charge`（0–100）= 剩余天数 / 本轮间隔天数，取 `all` 对应的那一项，到期为 0；圆环按它填色；
- 成绩单只说这次练的一项（`recognizeDueInDays` / `writeDueInDays`），并显示本局分数变化。

---
## 3. 今日分（`nextDailyScore`）

`daily_word_review.daily_score`，每次作答实时更新，日期变化自然归零：

```text
if !isCorrect:
  return clamp(current - 10, 0, 100)
gain = correctCountBefore === 0 ? 60 : 10
return clamp(current + gain, 0, 100)
```

- 当天第一次答对（`correctCountBefore=0`，即使之前答错）直接 +60；
- 之后每次答对 +10；
- 每次答错 −10，最低 0；
- `correctCountBefore` 是更新前当天的 `correctCount`（`recordDailyReviewAttemptInTx` 传入 `existing.correctCount`；新行为 0）。

今日分只用于即时反馈和「今日分」展示，不参与终身分和 FSRS；当天的 `todayBreakdown` 由各技能今天的 `dailyScore` 用与终身分相同的合成规则算出（见 §4）。

---

## 4. 总分与拼写带认读（`composeWordScore`）

### 4.1 合成

```text
typing     = max(recall, dictation, round(self*0.7), round(follow*0.3))   // 没练过为 null
recognize  = min(90, max(reading, listening, follow>0 ? 40 : 0))
write      = max(writing, typing)
overall    = recognize + round(write / 99 * 10)                            // 0–100
```

`recognizePracticed` 仅当有认读记录或跟写拼对过；只有拼错记录时不算认读过。

例：

- 只认对过一次 → 60；认读练熟 → 90；
- 第一次默写对 → 认读 60（结算时记入）+ 拼写 6 = 66；
- 只跟写对过 → 40 + 2 = 42；
- 认读、拼写都练熟 → 100。

### 4.2 拼写带认读（结算时，`creditRecognitionInTx`）

拼读行结算结果为 Good/Hard，且 self/recall/dictation 至少有一次拼对时：

1. 当天已有 reading/listening 聚合行 → 不记（认读以自己的结果为准）；
2. 当天已记过（`__recognized`）→ 不记；
3. 否则对 `VocabularyStat(type='reading')` 走一次 FSRS（Good/Hard），分数上限 90，写 `__recognized`。

之后当天认读再答对，认读分不重复涨；答错照常扣。

### 4.3 当天换拼读方式

拼读行当天只结算一次。记分后又练了新方式时，`recordDailyReviewAttemptInTx` 清掉 `score_settled_at` 并记下已记分的方式（`__scored`），下次结算只给新方式记分。

### 4.4 今日分合成

`buildWordScoreRefreshSnapshot` 对当天各 `daily_word_review` 做同样合成：

- reading/listening/writing 用当天 `dailyScore`；
- typing 把当天 `dailyScore` 填给当天练过的各方式（没有 `mode_stats` 时按 recall）；默写等拼对时，认读也取这个分；
- `hasToday = dailyRows.some(attempts > 0)`；`todayScore = hasToday ? todayBreakdown.overall : 0`；
- 只要当天有 attempts，即使终身分还没结算，`wordScore.todayScore` 也能写入；`practiced` 仅由终身分证据决定。

---

## 5. 结算流程（`word-score.service.ts`）

### 5.1 触发时机

1. 每次作答：`recordDailyReviewAttemptInTx` 更新当天聚合/今日分，并 `refreshWordScoreInTx` 写缓存（今日分立即可见）。
2. FSRS 结算入口之后（会话完成、拼读一轮结束、智能队列加载、`settleDailyReviews`）：
   - 查所有 `scoreSettledAt: null` 的日聚合行（含新词、所有技能），`date <= today`（或 `< today`）；今天 `lastCorrect=false` 且 `settleOnlyFinished=true` 跳过；
   - 调用 `applyScoreForDailyRowInTx(tx, row, now)`。

### 5.2 `applyScoreForDailyRowInTx`

1. 若 `row.scoreSettledAt` 非空：返回 false（幂等）。
2. `outcome = outcomeOverride ?? gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name`。
3. 拼读行（`skill === 'typing'`）：
   - 遍历 `modeStats` 中有 `attempts>0` 的模式；
   - 读取已有 `TypingModeStat`，没有则创建；
   - 跳过 `__scored` 里已记分的模式；其余模式用**同一个** `outcome` 调 `nextScoreColumns`（即 `applyScoreOutcome`）；
   - upsert `TypingModeStat` 的分数字段。
4. 拼读行随后按 §4.2 给认读记分。
5. 其他技能行：读取/创建 `VocabularyStat(type=row.skill)`，按 `laneMax` 应用同一状态机；认读行若当天已由拼写记过分且本次是答对，不再加分。
6. 更新日聚合行 `scoreSettledAt = now`。
7. `refreshWordScoreInTx(tx, learnerId, wordId, now)` 重算该词 `WordScore`。

注意：若拼读行在结算时 `modeStats` 为空，不会写任何模式分，但仍会标记 `scoreSettledAt` 并刷新缓存。结算顺序与 FSRS 结算相互独立：`settledAt`（FSRS）和 `scoreSettledAt`（终身分）各自幂等。

### 5.3 快速筛选的 override

`screen.service.submitScreenAnswer` 按 `gradeScreeningAnswer` 得到 `name`（Good/Hard/Again），写日聚合行时只保存 `firstTryCorrect/lastCorrect`（无法区分 Hard 与 Good），因此会先标记 FSRS `settledAt`，再调用：

```ts
applyScoreForDailyRowInTx(tx, daily, now, name)
```

用筛选评级直接落终身分并写 `scoreSettledAt`，避免当天二次结算；Hard 会按「改对」减半增益。

### 5.4 缓存刷新 `refreshWordScoreInTx`

1. `today = todayKey(now)`；
2. 读该词全部 `VocabularyStat`、`TypingModeStat`、当天 `DailyWordReview`；
3. `buildWordScoreRefreshSnapshot(stats, typingStats, dailyRows, today)`：
   - 终身 breakdown：reading/listening/writing 取 stat 的 `score`（`practiceCount>0` 才算 practiced），typing 取四模式分数；
   - 今日 breakdown：reading/listening/writing 取当天 `dailyScore`，typing 映射到 `recall`；
   - `practiced = breakdown.recognizePracticed || breakdown.writePracticed`；
4. upsert `WordScore`：`score/recognizeScore/writeScore/typingScore/todayScore/todayDate/practiced`；无当天 attempts 时 `todayDate=''`、`todayScore=0`。

---

## 6. 汇总口径（重要：求和 vs 平均）

代码中目前有**两种**展示口径，前端使用位置不同：

| 接口/函数 | 口径 | 公式 | 使用场景 |
| --- | --- | --- | --- |
| `getWordScoreSummary`（`GET /api/vocab/scores` 的 `summary`） | **求和** | `totalScore = Σ 已学单词综合分`；`todayScore = Σ 今天有练习词的 todayScore` | 「知语分」、每日轨迹 `zhiyuScore`、进度页 |
| `getStudyHistory` 的 `practiceScore` | **求和** | 每个日期 `DailyWordReview._sum.dailyScore`（各技能/词当天今日分之和） | 学习历史曲线 |
| `buildScoreSummary`（图谱 `scoreSummary`，`graph.service` 的 book/global/mine map） | **平均** | `totalScore = round(Σ practiced.score / practicedWords)`；`todayScore = round(Σ todayWords.todayScore / todayWords)` | 词书/全局/我的图谱概览 |

`getWordScoreSummary` 还返回：

- `practicedWords`：`WordScore.practiced=true` 的词数；
- `todayWords`：`WordScore.todayDate === today` 的词数（注意：当天练过但得分为 0 的词也会计入）；
- `masteredWords`：`practiced && score >= 90`；
- `bands`：`>=90`, `80..89`, `70..79`, `60..69`, `<60` 五档。

`getWordScoreList`：

- `where`：默认 `practiced=true`；传 `ids` 时只按 `wordId in ids`（可返回未练词）；搜索词/释义仅在未传 `ids` 时生效；
- 排序 `score asc, wordId asc`（薄弱优先），分页 `limit 1..200`、`offset >= 0`；
- 返回每行 `label = scoreLabel(row.score)`，`todayScore` 仅当 `row.todayDate === today` 生效，否则 0（`mapWordScoreListRow` 防跨天残留）。

图鉴 `toMapWord` 的 `todayScore` 也按 `todayDate===today` 判定，否则 `null`；`getMineMap` 将 `score>=90` 的直接映射为 `mastered`，其余为 `learning`，不经过 `aggregated.skill`。

**文档纠错**：旧版 `doc/word-score.md` 写成「总计分 = 所有已学单词综合分的平均值」与代码不符；`/api/vocab/scores.summary.totalScore` 与知语分/每日轨迹实际是**求和**。图谱页的 `scoreSummary` 是**平均**。两者产品语义不同，不要混用；详见 §8。

---

## 7. 回填脚本 `backfill-word-scores`

命令：

```bash
cd server
npm run backfill:word-scores                 # 所有学习者
npm run backfill:word-scores -- --learner <learnerId>
```

逻辑（`server/scripts/backfill-word-scores.ts`）：

1. 清空该学习者所有 `VocabularyStat`、`TypingModeStat` 的 `score/scoreSuccesses/wrongStreak`；
2. 按日期回放 `DailyWordReview`，同一天先认读后拼读，拼写带认读的规则同 §4.2：
   - 跳过 `row.date === today && !row.lastCorrect` 的行（留给运行时按当天补救规则结算）；
   - 评级 `gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name`；
   - `skill === 'typing'`：按 `mode_stats` 每个模式分别 apply；无任何模式 key 时打警告并 `continue`（该行不进 `settledRowIds`）；
   - 其它技能：按 `skill` key apply；
   - 记录已回放的 `settledRowIds`；
3. 对没有日聚合覆盖的旧 stat（该 `(wordId, skill)` 或 `(wordId, mode)` 未在回放中出现）：
   - `practiceCount <= 0` 跳过；
   - `seedState(practiceCount, correctCount)` 按「先对后错、对错交替，一方耗尽后补另一方」的确定性顺序调用 `applyScoreOutcome` 构造基线；
   - 写入 `vocabStates/typingStates`；
4. 把状态列写回 `VocabularyStat`/`TypingModeStat`；
5. 把 `settledRowIds` 标记 `scoreSettledAt = now`；
6. 只靠拼写认得、原来没有认读记录的词补建 `VocabularyStat(reading)`；删除所有 `WordScore` 后逐词调 `refreshWordScoreInTx` 重建。

脚本可重复执行，连跑两次结果一致。建议在没人练习时运行。

---

## 8. 旧文档同步修正

`doc/word-score.md` 保留为快速规则说明，但已修正以下过期/不符点：

- 代码位置从前端旧路径 `src/pages/...`、`src/components/map/WordMasteryList.vue` 改为 `appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`；
- 「总计分 = 平均值」改为「`/api/vocab/scores.summary.totalScore` 为求和；图谱 `scoreSummary` 为平均」；
- 补充指向本详细文档。

---

## 9. 单测与审计结论

- `word-score.test.ts`：稳定期换算、首次 60、一天最多涨 10、答对不降分、起点单调、错一次 −10、连错 2 次拉回 60、今日分规则、标签、认读封顶 90、拼读权重、总分 = 认读 + 拼写加分。
- `word-score-logic.test.ts`：状态列转换、空快照、终身+今日合成（含 typing 映射 recall）、默写带动今日认读、电量、无终身证据时的今日分、列表 todayDate 门控。
- `integration/critical-flows.test.ts`：practice 后 `WordScore.score/todayScore` 为 60 且 `practiced=true`，以及快速筛选作答/结算的数据库集成路径。
- 快速筛选的评级与 placement 规则由 `screening-logic.test.ts` 覆盖；`applyScoreForDailyRowInTx` 的结算写入由 `integration/critical-flows.test.ts` 的快速筛选流程与 `word-score` 纯规则单测共同覆盖。

审计未发现需要改动 `word-score.ts` 状态机的错误；本次对文档口径与快速筛选衔接做了明确记录。
