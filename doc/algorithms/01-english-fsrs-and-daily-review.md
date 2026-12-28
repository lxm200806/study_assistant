# 英语 FSRS 调度与每日复习结算

## 1. 职责划分

英语学习有三套并行但互不越权的状态：

| 状态 | 存储 | 用途 |
| --- | --- | --- |
| FSRS 调度状态 | `zy_usr_vocabulary_stat`（认读/听力/口语/写作）、`zy_usr_typing_mode_stat`（拼读模式）、`zy_usr_article_sentence_card`（文章句子） | 决定下次 `due`、稳定性、难度、可提取性 |
| 每日作答聚合 | `zy_log_daily_word_review` | 去重「当天是否已出现」「是否 review 词」「当天最终表现」，触发延迟结算和终身分结算 |
| 展示分/掌握度 | `WordScore` + 各 stat 上的 `score_*` 字段；`computeDisplayMastery` 派生值 | 给用户看的掌握程度；不参与 FSRS 间隔计算 |

纯逻辑位置：

- `server/src/services/review-engine.service.ts`：ts-fsrs 封装、评分映射、失败原因、优先级分。
- `server/src/services/daily-review.service.ts`：日聚合、当天角色、延迟/立即 FSRS、分数结算。
- `server/src/services/screening-logic.ts`、`screen.service.ts`：快速筛选。
- `server/src/services/training.service.ts`：认读四技能的 `POST /api/training/practice` 写入入口。
- `server/src/services/typing.service.ts`、`typing-schedule.ts`：拼读写入入口。
- `server/src/services/word-score.service.ts`：在日聚合上追加终身分结算（详见 `03-word-score.md`）。

---

## 2. FSRS 引擎

### 2.1 调度器配置

`review-engine.service.ts` 用 `ts-fsrs` 创建单例 scheduler：

```ts
fsrs({
  request_retention: 0.9,
  maximum_interval: 365,
  enable_fuzz: true,
  enable_short_term: true,
  learning_steps: ['10m', '1d'],
  relearning_steps: ['10m']
})
```

- 目标保持率 90%，最长间隔 365 天；
- 开启 short-term 与 10 分钟学习/重学步骤；
- `enable_fuzz: true`：相同输入在不同 card 上可能得到细微不同的间隔（生产行为；单测一般只断言范围/状态）。

### 2.2 状态字段与数据库映射

`VocabularyStatInput` 与 `TypingModeStat` 共用以下 FSRS 字段：

`due`, `stability`, `difficulty`, `reps`, `lapses`, `fsrsState`（`New | Learning | Review | Relearning`）, `lastReview`, `lastPractice`, `retrievability`, `recentLapse`, `learningSteps`, `scheduledDays`，以及展示计数 `practiceCount`, `correctCount`。

`statToCard(stat, now)`：

- 若 `practiceCount === 0` 且无 `reps/stability/difficulty` → `createEmptyCard(now)`（全新卡）；
- 否则用 stat 字段拼出 Card：`due ?? now`，`stability ?? 0`，`difficulty ?? 0`，`elapsed_days = lastReview ? floor((now - lastReview)/86400000) : 0`，`state = nameToState(fsrsState ?? 'New')`，`last_review = lastReview ?? lastPractice`。

`cardToStatFields(card, now)` 回写：

- `retrievability = computeRetrievability(card, now)`；
- `lastReview = card.last_review ?? now`；
- 间隔天数按应用时区的日期计算：`ts-fsrs` 只认 UTC 日期，`scheduleNext` 把时间换成当地钟面时间传入、结果再换回，换日点是当地零点而不是北京时间 8 点；
- `due`：FSRS 算出的时间落在 `now` 之后的日期时，记为那天 00:00（应用时区），按天到期；同一天内的短步骤保留精确时间。此前写入的精确时间在下次复习时自动改为按天；
- `recentLapse` 不在 `cardToStatFields` 中，由 `processPracticeWithRating` 按 `rating === Again` 单独赋值。

### 2.3 可提取性与展示掌握度

```text
computeRetrievability(card, now):
  if state == New or reps == 0: return 0
  return scheduler.get_retrievability(card, now, false)

displayMastery(reps, retrievability) =
  clamp(round(retrievability * min(1, reps / 3) * 5), 0, 5)
```

- `MIN_REPS_FOR_MASTERED = 3`：复现次数达到 3 才可能拿到满 5 的深度系数；
- 这是 0–5 的展示掌握度，**不是**用户侧的满分 100「单词掌握分」；不要混用。

### 2.4 掌握状态与薄弱原因

`getMasteryStatus(stat, now)`：

| 条件（按优先级） | 返回 |
| --- | --- |
| `practiceCount === 0 || reps === 0` | `unpracticed` |
| `due <= now` 或 `retrievability < 0.75` 或 `fsrsState === 'Relearning'` | `unfamiliar` |
| `reps >= 3 && retrievability >= 0.85 && fsrsState === 'Review' && due > now` | `mastered` |
| 其余 | `learning` |

`getWeakReason(stat, now)`（`practiceCount === 0` 返回 `undefined`）：

1. `recentLapse || fsrsState === 'Relearning'` → `recent_lapse`；
2. `due <= now` → `overdue`；
3. `retrievability < 0.75` → `low_retention`；
4. 否则 `undefined`。

### 2.5 答案 → FSRS Rating

`mapAnswerToRating(isCorrect, stat)`：

```text
if !isCorrect:            Again
else if stat.recentLapse: Hard
else if (stat.reps ?? 0) >= 2: Easy
else:                     Good
```

说明：`recentLapse` 表示**上一次**评级是 Again；答对后本次若上次刚 lapse，会给 Hard 而不是直接 Easy。一个普通布尔作答会被扩成这四档之一。

### 2.6 一次练习的状态推进

`processPracticeWithRating(stat, rating, isCorrect, now)`：

1. `card = statToCard(stat, now)`；
2. `{ card: nextCard } = scheduler.next(card, now, rating)`；
3. `practiceCount = stat.practiceCount + 1`；
4. `correctCount = stat.correctCount + (isCorrect ? 1 : 0)`；
5. `fields = cardToStatFields(nextCard, now)`；
6. `recentLapse = (rating === Again)`；
7. `mastery = computeDisplayMastery(fields.reps, fields.retrievability)`；
8. 返回 `practiceCount, correctCount, mastery, ...fields, lastPractice: now, recentLapse`。

`processPractice(stat, isCorrect, now)` = 先 `mapAnswerToRating`，再 `processPracticeWithRating`。

### 2.7 薄弱优先分

`computeWeakPriorityScore(fields, now)`：

```text
if practiceCount === 0: return 500
overdueDays = max(0, now - due) / 86400000   // due 为空则 0
return overdueDays * 100
     + (1 - retrievability) * 80
     + (5 - mastery) * 20
```

用于 weak/review 选词以及非薄弱模式携带 `typeStat` 时的基础分（见 `02-english-session-selection.md`）。

### 2.8 回放与聚合初始化

- `replayPracticeHistory(records, now)`：从空 stat 起，按时间顺序逐条 `processPractice`；若记录为空返回空 stat 字段；否则返回最后一个记录时间点的字段（`buildFsrsFieldsFromStat(stat, last.createdAt)`）。
- `initializeFromAggregates(practiceCount, correctCount, now)`：把累计对错假设为「先 `correctCount` 天答对、其余答错」的逐日历史回放（保守基线，用于没有逐条记录时的初始化）；`practiceCount <= 0` 返回空卡。

---

## 3. 每日词级聚合（`zy_log_daily_word_review`）

### 3.1 键与字段

唯一键：`(learnerId, wordId, skill, date)`，`date = todayKey(now)`（应用时区）。

- `skill`：认读类为 `reading | listening | speaking | writing`，拼读固定 `typing`。
- 计数：`attempts`, `correctCount`。
- 表现：`firstTryCorrect`（第一次是否对，创建时固定）、`lastCorrect`（当天最后一次是否对）、`dailyScore`（0–100 今日分）。
- 模式：`wasReview`（创建该行前是否已有该技能练习记录）、`modeStats`（拼读按模式 `{attempts, correct}`，以及 `__allowRepeat` 标记）。
- 结算：`settledAt`（FSRS 已结算时间，仅 `wasReview` 行使用）、`scoreSettledAt`（终身分已结算时间，所有行使用）。

### 3.2 记录一次作答

`recordDailyReviewAttemptInTx(tx, params)`（调用方必须在 Serializable 事务内）：

- 查找当天同 `(learnerId, wordId, skill, date)` 行。
- **已存在**时更新：
  - `attempts + 1`；若答对 `correctCount + 1`；
  - `lastCorrect = isCorrect`；
  - `dailyScore = nextDailyScore(existing.dailyScore, isCorrect, existing.correctCount)`：
    - 答错：`max(0, current - 10)`；
    - 答对：`correctCountBefore === 0 ? +60 : +10`，上限 100；
  - 若本次带 `mode` 或 `allowRepeat`：合并 `modeStats[mode]`（正确数累加），并把 `__allowRepeat` 写入/清除；`allowRepeat` 为 `true` 才保留，否则删除键。
  - 刷新 `WordScore` 今日分缓存（`refreshWordScoreInTx`）。
- **不存在**时创建：
  - `firstTryCorrect = params.firstTryCorrect ?? params.isCorrect`；
  - `lastCorrect = params.isCorrect`；
  - `dailyScore = nextDailyScore(0, params.isCorrect, 0)`（第一次对=60，错=0）；
  - `wasReview = params.hadPriorPractice`；
  - `modeStats = 合并初始`。

两种情况都把 `updatedAt` 显式写成本次作答时间 `params.now`，延迟结算以它为复习时间（见 §3.5）。

### 3.3 当天重复出现角色

`sameDayRepeatRole(lastCorrect, allowRepeat)`（认读与拼读共用语义）：

| `lastCorrect` | `allowRepeat` | 角色 |
| --- | --- | --- |
| false | 任意 | `must`（下一组必须再出现） |
| true | true | `eligible`（可以再出现，不强制） |
| true | false | `exclude`（当天不再出现） |

`readAllowRepeat` / `withAllowRepeat` 读写 `modeStats.__allowRepeat`，保留 `modeStats` 其它模式计数。

### 3.4 新词 vs Review 词的 FSRS 推进

**新词**（创建日聚合时 `hadPriorPractice=false`，`wasReview=false`）：

- 每次作答都实时推进 FSRS（`processPractice` / `processPracticeWithRating`），并同步 stat 展示计数。
- 拼读入口 `submitTypingAnswer`：新词每次作答都走 `scheduleCard`（内部就是 `processPractice`）；默写/听写同时把调度镜像到 `VocabularyStat(type='writing')`。
- 认读入口 `training.service.practice`：新词每次作答 `processPractice` 后 upsert/update `VocabularyStat`。
- 快速筛选答对/答错：直接按 `placeScreeningAnswer().schedule` 推进一次 FSRS（见 §5）。

**Review 词**（`hadPriorPractice=true`，`wasReview=true`）：

- **不逐次推进 FSRS**。作答写入日聚合，并用 `deferredPracticeFields` 返回「当前 stat FSRS + 当天未落库的 attempts/correct」作为展示值。
- 当天结算时机：
  - 会话完成 `completeBookSession` / 拼读一轮结束 `POST /api/typing/reviews/flush`；
  - 智能队列加载前（`getSessionWords` smart 模式、`getTypingQueue` smart 模式）；
  - `settleDailyReviews` / `settleDailyReviewsInTx` 的直接调用。
- 结算规则（`gradeDailyReview(firstTryCorrect, lastCorrect)`）：
  - `lastCorrect=false` → `Again`；
  - `firstTryCorrect=true && lastCorrect=true` → `Good`；
  - `firstTryCorrect=false && lastCorrect=true` → `Hard`。
- 多练升级 Easy：`Good` 且当天答对遍数 ≥ 3 时评级升级为 `Easy`（间隔拉长，多练的收益落在间隔上；见 `03-word-score.md` §7.4）。
- 默认参数 `includeToday=true`, `settleOnlyFinished=true`：今天尚未改对（`lastCorrect=false`）的行跳过，隔天或补对后再结算；`settleOnlyFinished=false` 可强制结算。
- 一旦 `settledAt` 非空，当天再次提交只累计展示计数（`settledPracticeFields` / typing 返回 `existingStat`），不再推进 FSRS。

### 3.5 认读类 Review 词结算

结算用的复习时间不是结算发生的时间，而是 `settlementTime(row, stat.lastReview)`：当天最后一次作答时间（`row.updatedAt`），不晚于 `row.date` 当天结束，也不早于上一次复习。所以中途退出、隔很多天才结算，结果与当场完成一致。`settledAt` 仍记实际结算时间。

`settleVocabularyRowInTx(tx, row)`：

1. 取 `VocabularyStat(learnerId, wordId, type=row.skill)`；若不存在返回 `false`（行不标记 `settledAt`，留待后续）。
2. `grade = gradeDailyReview(row.firstTryCorrect, row.lastCorrect).grade`；
3. `fields = processPracticeWithRating(stat, grade, row.lastCorrect, settlementTime(row, stat.lastReview))`；
4. 更新 stat：
   - FSRS 字段来自 `fields`（`mastery` 不入库）；
   - `practiceCount = stat.practiceCount + row.attempts`；
   - `correctCount = stat.correctCount + row.correctCount`。
5. 调用方把日聚合行 `settledAt = now`。

注意：`processPracticeWithRating` 内部先 `practiceCount+1`，随后被 `stat.practiceCount + row.attempts` 覆盖，所以展示计数精确等于历史累计 + 当天全部 attempts，不重复加 1。

### 3.6 拼读 Review 词结算

`settleTypingRowInTx(tx, row)`：

1. 读取 `modeStats`，按 `TYPING_MODE_ORDER = ['follow','self','recall','dictation']` 遍历有 attempts 的模式；
2. 每个模式取 `typingStatInputForMode`：
   - 已有该模式 `TypingModeStat` → 直接用；
   - 否则取同词其它模式中 `reps` 最高的记录作为初始：保留 `stability/difficulty/lapses/lastReview/lastPractice/retrievability`，但 `reps = min(1, prior.reps)`，`fsrsState='Learning'`，`practiceCount/correctCount=0`，`recentLapse=false`，`learningSteps=0`，`scheduledDays=0`（避免新模式继承过高熟练度）；
   - 都没有 → 空 stat。
3. 对每个模式套用**同一个**当天评级 `gradeDailyReview(row.firstTryCorrect, row.lastCorrect)` 调用 `processPracticeWithRating(input, grade, row.lastCorrect, settlementTime(row, input.lastReview))`；
4. upsert 该模式 `TypingModeStat`：调度字段 + `practiceCount = input.practiceCount + attempt.attempts`、`correctCount = input.correctCount + attempt.correct`；
5. 若模式是 `recall` 或 `dictation`，同步到 `VocabularyStat(type='writing')`：写入同一份 FSRS 调度字段（去掉 `practiceCount/correctCount`），`practiceCount` 增量 `attempt.attempts`，正确计数增量 `attempt.correct`。若同一天同时有 recall 和 dictation，两者都会向 writing 累加计数，FSRS 调度以遍历顺序靠后的 `dictation` 写入结果为准。

设计边界：同一词同一天多个拼读模式共用当天最终表现评级；模式间的个人表现差异不会分别反映到 FSRS（展示分上的 `modeStats` 仍按模式各自累计）。

### 3.7 分数结算入口

`settleDailyReviewsInTx` 在 FSRS 结算后，单独查询所有 `scoreSettledAt: null` 的行（含新词、含所有技能）：

- `date <= today`（`includeToday=false` 时 `< today`）；
- 今天 `lastCorrect=false` 且 `settleOnlyFinished=true` 时跳过；
- 调用 `applyScoreForDailyRowInTx(tx, row, now)`：按日聚合 grade（或快速筛选的 override）更新技能/模式的单项分（拼对时给认读记分），标记 `scoreSettledAt=now`，刷新 `WordScore` 缓存。
- 详见 `03-word-score.md`。

### 3.8 快速筛选（Screening）

#### 队列 `getScreenQueue`

- 校验词书访问；`skill` 为 `reading | typing`。
- 排除：
  - `LearnerWordMark.skipMastered=true` 或 `inWrongBook=true` 的词；
  - 已练习过的词：`reading` 看 `VocabularyStat(type='reading', practiceCount>0)`；`typing` 看任意 `TypingModeStat(practiceCount>0)` 或 `VocabularyStat(type='writing', practiceCount>0)`；
  - 今天已有对应日聚合行的词（`reading` 看 skill=reading，`typing` 看 skill=typing）。
- 剩余按词书 `sortOrder` 升序取 `clamp(count, 1, 100)`。

#### 评级与 placement

`gradeScreeningAnswer(firstTryCorrect, eventuallyCorrect)`：

- 最终没对 → Again；
- 第一次对且最终对 → Good；
- 先错后改对 → Hard（分数评级）。

`placeScreeningAnswer(firstTryCorrect, eventuallyCorrect)`：

```text
schedule     = eventuallyCorrect ? Good : Again
allowRepeat  = eventuallyCorrect && !firstTryCorrect
lastCorrect  = eventuallyCorrect
```

- 调度不用 Hard：最终做对走 Good（新词约一天后再到期），不落在 10 分钟学习步骤；
- 先错后对：`allowRepeat=true`，当天可再出现但不强制；
- 一次选对：`allowRepeat=false`，当天排除；
- 没做对：`lastCorrect=false`，当天必须再出现。

#### 提交 `submitScreenAnswer`

1. 计算 `name` 与 `placement`；
2. 校验词书/词链接；
3. 更新 `LearnerWordMark`：
   - `inWrongBook`：最终没对→true；最终对且第一次对→false；最终对但先错→保留原有 `existing.inWrongBook`；
   - `wrongSource`：最终没对→`'word'`；最终对但先错→保留已有或 `''`；其它清空；
   - `wrongStreak`：在错词本中保留原值，否则 0；
4. 根据 `skill`：
   - typing：对 `TypingModeStat(mode='recall')` 调用一次 `processPracticeWithRating(existing ?? 空, placement.schedule, eventuallyCorrect, now)`，写回并镜像 `VocabularyStat(type='writing')`；
   - reading：对 `VocabularyStat(type='reading')` 同样处理一次；
5. 写日聚合行：`recordDailyReviewAttemptInTx`，传入 `isCorrect=placement.lastCorrect`、`firstTryCorrect`、`allowRepeat`、`hadPriorPractice`、typing 时 `mode='recall'`；
6. 立即把日聚合行 `settledAt=now`（当天不再第二次推进 FSRS）；
7. 调用 `applyScoreForDailyRowInTx(tx, daily, now, name)`，用筛选评级（含 Hard）立即结算终身分并写入 `scoreSettledAt`；
8. 返回 `{ grade: name, skipMastered, inWrongBook, due }`。

**筛选一次选对不永久跳过**（不设置 `skipMastered`），只是按 Good 排到未来；最终没对进入错词本。

认读页面的筛选只认第一次选择：选错即提交 `eventuallyCorrect=false`。错词本认读与拼读共用，这个词也会出现在拼读推荐里。

---

## 4. 与练习入口的衔接

### 4.1 `training.service.practice`（认读四技能 / 口语记录）

事务流程：

1. `recordDailyReviewAttemptInTx`（skill = dto.type，`hadPriorPractice = existingStat?.practiceCount > 0`，`allowRepeat = familiar === false && isCorrect` 若传了 `familiar`）；
2. 写 `TrainingRecord`；
3. 若 `daily.settledAt && existingStat`：只累计展示计数（`settledPracticeFields`），不改 FSRS；
4. 若 `daily.wasReview && existingStat`：返回 `deferredPracticeFields` 展示值，不改 FSRS；
5. 否则（新词首次/当天未结算）：`processPractice(input, isCorrect, now)` 并写入/更新 stat。

### 4.2 拼读 `submitTypingAnswer`

事务流程（`typing.service.ts`）：

1. 查当前模式 stat、其它模式最高 reps stat、writing stat；
2. `recordDailyReviewAttemptInTx`（skill='typing'，mode，`hadPriorPractice` 为三者任一 `practiceCount > 0`）；
3. 错词本状态更新 `nextWrongBookState`（见 `05-typing.md`）；
4. 若 `daily.wasReview || daily.settledAt`：不再推进 FSRS，直接返回；
5. 否则 `scheduleCard` → `processPractice`：新词每次立即推进；新模式从最高 reps 的旧模式继承基础字段（reps 上限 1，Learning 起步，同 §3.6）；
6. `recall`/`dictation` 镜像调度到 `VocabularyStat(type='writing')`。

### 4.3 句子卡片

`typing-article.service.ts` 的 `ArticleSentenceCard` 复用同一套 FSRS 引擎（`typing-schedule.ts` 的 `cardInputFrom` 映射），与词级 `TypingModeStat`、`VocabularyStat` 独立；详见 `05-typing.md`。

---

## 5. 单测覆盖与审计结论

主要单测：

- `review-engine.test.ts`：首次正确/错误、连续正确可达 mastered、逾期 unfamiliar/overdue、历史回放稳定。
- `screening-logic.test.ts`：Good/Hard/Again 边界、placement 的 allowRepeat/lastCorrect。
- `daily-review-repeat.test.ts`：`sameDayRepeatRole`、`__allowRepeat` 读写、`settlementTime` 边界。
- `typing-schedule.test.ts`：拼读卡调度复用 `processPractice`。
- `integration/critical-flows.test.ts`：注册 → 会话 → practice → 完成、筛选与每日复习结算、拼读答题/标记/历史等真实数据库链路。

审计确认：

- 新词每次作答推进、Review 词一天只结算一次的两条路径与 `settledAt` 幂等保护一致；
- 今天未改对的 Review 行在 `settleOnlyFinished` 下不会提前结算，隔天或再次进入队列时按 Again/Hard/Good 结算；
- 快速筛选 `allowRepeat` 与 `placement` 正确写入日聚合与 单项分结算 override；
- 无代码错误需要在本次修改 FSRS 引擎核心。
