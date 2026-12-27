# 单词掌握分（Word Score）算法详细设计

本文是 `doc/word-score.md` 的详细版，把 0–99 终身分、今日分、综合分、结算时机、缓存、汇总口径和回填全部展开，便于逐条核对实现。相关概念：

- **FSRS** 决定「什么时候复习」，存 `due / stability / difficulty / retrievability`；
- **掌握分（Word Score）** 决定「现在掌握得多好」，存 0–99 的 `score`，按天结算一次；
- **今日分** 记录「今天练得怎么样」，存 0–100 的 `dailyScore`，隔天自动清零；
- 分数不参与 FSRS 间隔计算。

代码位置：

- 纯规则：`server/src/services/word-score.ts`（`word-score.test.ts`）
- 快照/列表映射：`server/src/services/word-score-logic.ts`（`word-score-logic.test.ts`）
- 结算、缓存、汇总：`server/src/services/word-score.service.ts`
- 日聚合接入：`server/src/services/daily-review.service.ts`
- 练习入口：`server/src/services/training.service.ts`、`typing.service.ts`、`screen.service.ts`
- 回填脚本：`server/scripts/backfill-word-scores.ts`
- 前端：`appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`

---

## 1. 数据模型

### 1.1 技能分状态列

`zy_usr_vocabulary_stat`（认读四技能）与 `zy_usr_typing_mode_stat`（拼读四模式）各有一套：

| 列 | 含义 |
| --- | --- |
| `score` | 0–99 终身掌握分 |
| `score_successes` | 历史成功次数（`success` = Good/Hard 结算次数）；`0` 时第一次成功直接建立 60 |
| `wrong_streak` | 当前连续 Again 结算次数 |
| `wrong_streak_high` | 本轮连错开始时 `score >= 90` 为 true（阈值 3 次），否则 false（阈值 2 次） |

### 1.2 词级缓存 `WordScore`（`zy_usr_word_score`）

| 列 | 含义 |
| --- | --- |
| `score` | 综合分 `overall`（0–99） |
| `recognize_score` | 认读分（0–99） |
| `write_score` | 拼写分（0–99） |
| `typing_score` | 拼读加权综合分（0–99） |
| `today_score` / `today_date` | 今天的实时综合分；`today_date` 不等于今天时跨天失效 |
| `practiced` | 是否已有任一技能/拼读练习证据 |

### 1.3 每日聚合 `DailyWordReview`

`zy_log_daily_word_review.daily_score` 保存当天实时分（0–100），`score_settled_at` 标记终身分已结算。按 `(learnerId, wordId, skill, date)` 唯一；拼读的 `mode_stats` 记录当天各模式 attempts/correct（`__allowRepeat` 为附加标记，不参与计分）。

---

## 2. 终身分状态机（`applyScoreOutcome`）

输入 `WordScoreState { score, scoreSuccesses, wrongStreak, wrongStreakHigh }` 与结算事件 `outcome ∈ {'good','hard','again'}`（来自 `gradeDailyReview(firstTryCorrect, lastCorrect)` 或快速筛选 override）。函数不改入参，返回新状态。

### 2.1 Again（当天最后一次没对）

```text
streakStartedHigh = state.wrongStreak > 0
  ? state.wrongStreakHigh
  : state.score >= 90
wrongStreak = state.wrongStreak + 1
threshold = streakStartedHigh ? 3 : 2

if wrongStreak > threshold:
  // 已经判定忘记后继续错
  score = max(0, state.score - 10)
else:
  // 单次失败扣分：高分段（当前 score>=90）误触宽容只扣 5，否则扣 10
  score = max(0, state.score - (state.score >= 90 ? 5 : 10))
  if wrongStreak == threshold and score > 60:
    score = 60

return { score: clampScore(score), scoreSuccesses 不变, wrongStreak, wrongStreakHigh: streakStartedHigh }
```

要点：

- 本轮的「高/低分段」只在连错第一下时按起手分数决定并保存在 `wrongStreakHigh`，后续连错沿用；
- 单次失败时若扣分前 `score >= 90` 只扣 5（即使这是高分段连错的第二下，此时分数已低于 90，仍按当前 `score >= 90` 判断单次扣分）；
- 达到阈值且扣完仍 >60 才强制拉到 60；已经低于 60 时保持自然下降（如 55→45→35，第二次达到阈值不回到 60）；
- 阈值后继续错每次 −10，下限 0。

### 2.2 Good / Hard（当天至少改对）

```text
firstSuccess = state.scoreSuccesses == 0

if firstSuccess:
  gain = max(0, 60 - state.score)
else if score < 80:  gain = 10
else if score < 85:  gain = 5
else:                gain = 1

if outcome == 'hard' and not firstSuccess:
  gain = state.score >= 90 ? 0 : max(1, ceil(gain / 2))

return {
  score: clampScore(state.score + gain),
  scoreSuccesses: state.scoreSuccesses + 1,
  wrongStreak: 0,
  wrongStreakHigh: false
}
```

- 第一次成功无论之前错过多少次、也无论是 Hard 还是 Good，直接建立到 60 基础分；
- 正常增长轨迹：`60 → 70 → 80 → 85 → 86 → … → 99`（`SCORE_MAX=99` 封顶）；
- Hard（当天先错后改对）在首次成功后增益减半向上取整：如 60→65、80→83、85→86；`score >= 90` 时 Hard 不再加分；
- 任何成功都会清零 `wrongStreak` 与 `wrongStreakHigh`。

### 2.3 分档标签 `scoreLabel`

| 分数 | 标签 |
| --- | --- |
| `>= 90` | 掌握 |
| `>= 80` | 熟练 |
| `>= 70` | 熟悉 |
| `>= 60` | 了解 |
| `< 60` | 生疏 |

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

## 4. 技能传导与综合分（`composeWordScore`）

方向性：**拼读可以带动认读，认读不能带动拼读**。

### 4.1 拼读综合分

```text
TYPING_MODE_WEIGHTS = { follow: 0.3, self: 0.7, recall: 1.0, dictation: 1.0 }

typingCompositeScore(input) =
  clampScore(max(
    round(follow * 0.3),
    round(self * 0.7),
    round(recall * 1.0),
    round(dictation * 1.0)
  ))
```

没有任何模式 practiced 时 `typing = null`（展示 0）。

### 4.2 认读分与拼写分

```text
directRecognize = 有 practiced 的 [reading, listening] 分数
typingRecognize = typing practiced
  ? min(85, round(min(typing, 99) / 99 * 85))   // recognizeFromTypingScore，<=0 返回 0
  : null

recognize = max(0, ...directRecognize, ...(typingRecognize != null ? [typingRecognize] : []))
recognizePracticed = directRecognize 非空 || typing != null

writingCandidates = [writing practiced ? score : null, typing]
write = max(0, ...writingCandidates)
writePracticed = writing practiced || typing != null
```

- 拼读满分 99 最多把「拼读推算的认读」推到 85，不会推出 90+ 的认读掌握；
- 拼写分取 `max(writing, typing)`：纯拼读满分的 write=99。

### 4.3 综合分

```text
overall = round(write * 0.6 + recognize * 0.4)      // 没练过的一项按 0
```

固定权重，所以任何一次答对都只会让综合分持平或上升。只练认读最高约 40 分。迁移 `20261227190000_word_score_fixed_weights` 按此规则重算了已缓存的 `zy_usr_word_score.score`。

所有返回字段经 `clampScore` 到 0–99。例：

- 只有 reading 70 → overall 28；
- reading 90，再默写答对一次（60）→ 36 升到 72；
- 只有 recall 90 → typing 90，recognize `round(90/99*85)=77`，write 90，overall `round(90*0.6+77*0.4)=85`；
- 只有 recall 满分 → typing 被封顶为 99，recognize 85，overall `round(99*0.6+85*0.4)=round(93.4)=93`。

### 4.4 今日分合成

`buildWordScoreRefreshSnapshot` 对当天各 `daily_word_review` 做同样合成：

- reading/listening/writing 用当天 `dailyScore`；
- typing 只把当天 `dailyScore` 填入 `recall`（权重 1.0），`practiced = attempts > 0`；其它模式当天不参与今日分拆分；
- `hasToday = dailyRows.some(attempts > 0)`；`todayScore = hasToday ? todayBreakdown.overall : 0`；
- 只要当天有技能 attempts，即使终身分尚无证据（例如只练了一次还没结算），`wordScore.todayScore` 也能写入；`practiced` 仅由终身分证据决定。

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
   - 对每个模式用**同一个** `outcome` 调 `nextScoreColumns(scoreStateOf(existing), outcome)`（即 `applyScoreOutcome`）；
   - upsert `TypingModeStat` 的分数字段。
4. 其他技能行：读取/创建 `VocabularyStat(type=row.skill)`，应用同一状态机并写入分数字段。
5. 更新日聚合行 `scoreSettledAt = now`。
6. `refreshWordScoreInTx(tx, learnerId, wordId, now)` 重算该词 `WordScore`。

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

### 5.5 闪记失败降分 `dropSpellingScoreInTx`

拼读 `self`（闪记）答错时，把该词所有 `TypingModeStat.score > 50` 压到 50，`VocabularyStat(type='writing').score > 50` 也压到 50，然后刷新缓存；这样下次 `spellModesForScore(writeScore)` 会回到跟写阶梯（见 `05-typing.md`）。分数只降不升，不改变 FSRS。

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

1. 清空该学习者所有 `VocabularyStat`、`TypingModeStat` 的 `score/scoreSuccesses/wrongStreak/wrongStreakHigh`；
2. 按 `date asc, createdAt asc` 回放 `DailyWordReview`：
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
6. 删除该学习者所有 `WordScore`，按回放后的状态 + 今天 `DailyWordReview` 重建 `WordScore` 缓存（今日分合成同 §4.4）。

脚本可重复执行：每次都清空并从日聚合/旧统计重建，不依赖上次结果。注意：回填后的 `WordScore` 没有额外补「跨天 todayDate」字段；`date===today` 的 `dailyRows` 决定 `todayDate`。

---

## 8. 旧文档同步修正

`doc/word-score.md` 保留为快速规则说明，但已修正以下过期/不符点：

- 代码位置从前端旧路径 `src/pages/...`、`src/components/map/WordMasteryList.vue` 改为 `appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`；
- 「总计分 = 平均值」改为「`/api/vocab/scores.summary.totalScore` 为求和；图谱 `scoreSummary` 为平均」；
- 补充指向本详细文档。

---

## 9. 单测与审计结论

- `word-score.test.ts`：60 基础分、60→70→80→85→86、上限 99、首次 Hard 仍 60、Hard 减半与 90+ 不再加分、90+ 单错 −5、低分连错 2 次/高分连错 3 次忘记、低于 60 继续下降、成功清零连错、先错后对仍 60、今日分规则、标签、拼读权重/封顶/综合分。
- `word-score-logic.test.ts`：状态列转换、空快照、终身+今日合成（含 typing 映射 recall）、纯拼读推算、无终身证据时的今日分、列表 todayDate 门控。
- `integration/critical-flows.test.ts`：practice 后 `WordScore.score/todayScore` 为 60 且 `practiced=true`，以及快速筛选作答/结算的数据库集成路径。
- 快速筛选的评级与 placement 规则由 `screening-logic.test.ts` 覆盖；`applyScoreForDailyRowInTx` 的结算写入由 `integration/critical-flows.test.ts` 的快速筛选流程与 `word-score` 纯规则单测共同覆盖。

审计未发现需要改动 `word-score.ts` 状态机的错误；本次对文档口径与快速筛选衔接做了明确记录。
