# 英语会话选词与智能组卷

本文描述 `GET /api/books/:code/session`（`coverage.service.getSessionWords`）与拼读 `GET /api/typing/queue`（`typing.service.getTypingQueue`）共用的选词/评分算法。拼读服务端特有逻辑见 `05-typing.md`。

## 1. 输入与归一化

`getSessionWords(userId, bookCode, count, mode='coverage', trainingType?, topic?, opts?)`

- `mode`：`coverage | smart | weak | review | unit`；传入 `random` 在服务端视为 `smart`。
- `trainingType`：`listening | speaking | reading | writing`（可选；决定「已练」按哪个技能统计，也是 `getTypeStat` 查 skill 的键）。
- `topic`：先按词书词条的 `topic` 过滤。
- `opts.unitId`：unit 模式使用；`opts.excludeIds`：unit 模式排除已发词。
- `count`：由路由校验 `1..10000`（默认 10）。
- 词书词表按 `BookVocabulary.sortOrder` 升序（`getBookByCode` 已按 `sortOrder` 查询）。

### 1.1 skipMastered 过滤

非 unit 模式会在 `topicWords` 上查询 `LearnerWordMark.skipMastered=true` 并剔除这些词，因此：

- `coverage / smart / weak / review` 都不会再安排已跳过词；
- `unit` 模式在 skip 查询之前就返回，**不应用** `skipMastered` 过滤（按教材单元顺序完整过一遍，测试/回顾时使用）。

### 1.2 结算前置

进入非 unit 分支后，先对 `topicWords`（含刚被 skip 的词）调用：

```ts
settleDailyReviews(userId, { wordIds, includeToday: true, settleOnlyFinished: true })
```

把已完成/已改对的 Review 词当天聚合落成 FSRS，避免选词依据旧状态；被 skip 的词也一起结算，防止待结算行一直悬着。

### 1.3 词级统计聚合（`mastery-aggregate.service.ts`）

`loadUserWordStats` 只读取 `VocabularyStat` 中 `type in ['listening','speaking','reading','writing']` 的记录（VST 的 `type='vst'` 不参与）。

`WordStatEntry` 的 `mastery` 与 `retrievability` 由 `buildFsrsFieldsFromStat` 按读取时刻现算（0–5 掌握度随时间下降），不用上次复习时存下的值；同时保留其余 FSRS 原始字段。

`skillSnapshot(stats)`：

- `recognize = reading ?? listening`（没有 reading 才用 listening）；
- `write = writing`；
- `recognizeOk = recognize != null && recognize >= 4`；
- `writeOk = write != null && write >= 4`。

| 情况 | `skill` | `mastery` | `skillLabel` |
| --- | --- | --- | --- |
| recognize 与 write 均 null | `none` | 0 | 未练习 |
| 两者都 >=4 | `mastered` | `min(recognize, write)` | 认识且会写 |
| 两者都非 null 但未同时 >=4 | `partial` | `min(recognize, write)` | 两项都练过 |
| 只有 recognize | `recognize` | `recognize` | 只会认 |
| 只有 write | `write` | `write` | 只会写 |

`aggregateWordMastery(stats)`：

- `byType[stat.type] = stat.mastery`，再补 `byType.recognize/write`；
- `practiceCount` 累加，`lastPractice` 取最新；
- `primaryState` 取 `retrievability` 最低技能的 `fsrsState`（`retrievability ?? 1`，初值 `Infinity`，并列取遍历中先出现者）；
- `due` 取所有技能中**最早**的 `due`（独立于最低保持率技能）；
- 返回的 `retrievability`：`skill.practiced ? lowestRetrievability : 0`。

`practicedForType(stats, type?)`：无 type 时任一 stat `practiceCount>0`；有 type 时仅该 type。

### 1.4 覆盖集合 `coveredSet`

`buildCoveredSet(progress.practicedWordIds, aggregated, isPracticed)`：

- 起点 = `BookStudyProgress.practicedWordIds`（本书本轮循环已覆盖）；
- 再遍历本书所有词，只要 `isPracticed(wordId)`（**同一 trainingType 的全局已练**）就加入；
- 效果：KET→PET 共享词不会在 PET 里重新当「新学」，`covered` 标记也用于新词降权/加权。

---

## 2. 优先级与评分

### 2.1 `getPriorityScore(mastery, inCurrentCycle, typeStat?, now)`

位置：`server/src/services/mastery-aggregate.service.ts`。

```text
if typeStat 存在:
  return computeWeakPriorityScore(buildFsrsFieldsFromStat(typeStat, now), now)

if !mastery.practiced:        return 1000
if mastery.mastery < 2:       return 800 - mastery.mastery * 50
if mastery.mastery < 4:       return 400 - mastery.mastery * 30
if inCurrentCycle:            return 50
return 200 - mastery.mastery * 10
```

说明：

- 传入 `typeStat` 时直接改用 FSRS 薄弱优先分（含逾期天数、可提取性、display mastery），所以带技能状态的覆盖评分与 weak/review 评分一致；
- `now` 必须一路传下来（`coverage-logic.ts` 的 `computeCoverageScore` 与 `computeSmartCoverageScore`、`coverage.service.ts` 的 `scoreOf` 都传当前 `now`）；这是本次修复的时间一致性点。

### 2.2 `computeCoverageScore(...)`

```text
typeStat = getTypeStat(statsMap, bvWordId, trainingType)

if mode in ('weak', 'review'):
  if typeStat: return computeWeakPriorityScore(buildFsrsFieldsFromStat(typeStat, now), now)
  if !aggregated.practiced: return 500
  return getPriorityScore(aggregated, inCycle, undefined, now)

return getPriorityScore(aggregated, inCycle, typeStat, now)
```

当没有 `typeStat` 时，未练词固定 500（比 `coverage` 的 1000 低、比已学高），已练词回落到掌握度优先级。

### 2.3 `computeSmartCoverageScore(...)`

用于 smart 模式候选；`dayKey = todayKey(now)`：

```text
fsrs = typeStat ? buildFsrsFieldsFromStat(typeStat, now) : null
due  = fsrs?.due != null && fsrs.due <= now

score = getPriorityScore(aggregated, inCycle, typeStat, now)

if due:
  overdueHours  = (now - fsrs.due) / 3_600_000
  overdueUrgency = min(overdueHours, 336) * 3        // 336h = 14 天封顶
  score += 2000 + overdueUrgency

if !practiced:
  score += 600
  if !inCycle: score += 800                           // 其它书已学过且没进本轮 → 大幅加价
else if !due:
  score -= 1500                                       // 已练未到期 → 大幅降权

if fsrs:
  score += (1 - fsrs.retrievability) * 300            // 遗忘惩罚
  if getWeakReason(fsrs, now): score += 200           // 薄弱加分
  score -= min(180, fsrs.lapses * 30)                 // 遗忘曲线次数扣分，封顶 180

score += stableUnit(`${dayKey}:${userId}:${bvWordId}`) * 10
```

`stableUnit` 是 FNV-1a 32-bit 哈希除以 `2^32` 得到 [0,1)；同一用户、词、日期内稳定，跨天变化，用于避免刷新页面时组卷顺序抖动。

---

## 3. 智能组卷 `pickSmartQueue`

位置：`server/src/services/smart-queue.ts`。纯函数，输入 `SmartQueueCandidate[]` 与配额，输出词 ID 顺序。

候选字段：`id, order, score, isNew, due, weak, recentWrong, lapses`。

### 3.1 默认常量与配额

```text
SMART_NEW_RATIO = 0.3
SMART_RECENT_WRONG_RATIO = 0.2
SMART_LEECH_LAPSES = 3
SMART_LEECH_CAP = 3

count = max(0, floor(options.count))
newRatio/wrongRatio/leechCap/leechLapses 可由 options 覆盖
dailyNewRemaining = max(0, floor(options.dailyNewRemaining))

rawNewQuota = count < 5 ? min(1, count) : floor(count * newRatio)
newQuota    = min(rawNewQuota, dailyNewRemaining)
wrongQuota  = count < 5 ? 0 : floor(count * wrongRatio)
weakTarget  = max(0, count - newQuota)
```

### 3.2 选择流程

候选先按 `score` 降序排序；同分时，给了 `dueMs` 的按逾期最久优先（拼读传入，认读不传），再按 `order` 升序。`take(candidate)` 统一保证：

1. 不重复；已选过返回 false；
2. **新词硬上限**：`candidate.isNew && newTaken >= dailyNewRemaining` 时拒绝；
3. leech 上限：`candidate.lapses >= leechLapses && leeches >= leechCap` 时拒绝；
4. 入选后累计 `newTaken` 与 `leeches`。

循环：

1. **最近错词**：按排序遍历 `recentWrong`，直到已选数量达到 `wrongQuota`；
2. **复习词补足 weakTarget**：跳过 `recentWrong` 和非 `due && weak` 的候选，并且**跳过 `isNew`**，直到 `selected.length >= weakTarget`；
3. **新词补位**：按排序取 `isNew`，直到 `selected.length >= count` 或 `newTaken >= dailyNewRemaining`；
4. **兜底复习词**：跳过 `recentWrong`、`isNew` 和非 `due && weak`，直到选满 `count`；不拿未到期熟词补位。

因为 `weakTarget = count - newQuota`，在复习词充足时，总复习词（含最近错词名额）约占 70%，新词约占 30%；没有复习词时，第 3 轮可以把 `dailyNewRemaining` 额度全部用满。`count < 5` 时 `wrongQuota=0`，最近错词不会通过第 1/2/4 轮进入（第 2/4 轮跳过 recentWrong），只会在第 3 轮若本身是新词才可能进入（实际 recentWrong 一般是已练词）。

### 3.3 本次修复

- 旧实现第 2/4 轮没有显式跳过 `isNew`，且 `take` 只在第 3 轮检查额度；带 `weak=true` 的新词会在第 2/4 轮提前进入甚至绕过 `dailyNewRemaining`。
- 现实现：`take` 强制全部循环共享新词硬上限，第 2/4 轮显式跳过新词；`smart-queue.test.ts` 新增回归用例覆盖 `dailyNewRemaining=0/1` 与 `new+weak` 候选。

### 3.4 调用方语义

- **认读 smart**（`coverage.service.ts`）：
  - 先取当天 `DailyWordReview`（按 `trainingType` 作为 skill）：
    - `must`（`lastCorrect=false`）→ `remedialWords`，按 `sortOrder` 排序取前 `count` 个，优先放入结果；
    - `exclude`（答对且不熟悉标记）→ `finishedIds`，从候选排除；
    - `eligible`（`allowRepeat`）→ `eligibleRepeatIds`，候选 `weak=true`。
  - 候选 `buildSmartCoverageCandidates`：
    - 排除 `remedialIds` 与 `finishedIds`；
    - `practiced = isPracticed(wordId)`（trainingType）；
    - `fsrs = typeStat ? buildFsrsFieldsFromStat(typeStat, now) : null`；
    - `due = fsrs?.due <= now`；
    - `weak = due || eligibleRepeatIds.has(wordId) || (fsrs ? getWeakReason(fsrs, now) != null : false)`；
    - `recentWrong = typeStat?.recentLapse === true`；
    - `lapses = typeStat?.lapses ?? 0`；
    - `score = computeSmartCoverageScore(...)`。
  - `pickSmartQueue(candidates, { count: remaining, dailyNewRemaining })`，其中 `remaining = count - remedialWords.length`；结果 = `remedialWords + picked` 再截断到 `count`。
  - 每日新词上限（`planDailyNew`）：`dailyNewRemaining = min(remaining, 30 - 当天新学词数)`，按技能分开计。当天新学词数 = 当天 `wasReview=false` 且 `settledAt` 为空的日聚合行（快速筛选的行带 `settledAt`，不占名额；单元顺序学的新词占名额但不受限）。到上限且词书还有新词时返回 `newLimitReached=true`；请求带 `extraNew=1`（页面上的「再学一组」）时本组不受限。
  - 返回的每个词带 `practiced`（该技能练过没有）。认读页面只让没练过的词进学习页，练过的直接检测；`unit` 模式不带此字段，全部先学。
- **拼读 smart**（`typing.service.ts`）：候选 `buildTypingSmartCandidates`，`recentWrong = inWrongBook`、`lapses: 0`、`score` 简化分（recentLapse 100 > wrongbook 80 > due 60 > practiced 10 > new 0）；同样经 `planDailyNew` 限制每日新词（技能 `typing`）。详见 `05-typing.md`。

---

## 4. 其他四种会话模式

以下函数均为纯函数（`coverage-logic.ts`），接收 `bookWords` 与回调。

### 4.1 `unit`

- `resolveUnitBookWords(bookCode, bookWordsAll, uid)`：
  - 先查 `loadCurriculumUnits(bookCode)` 中 id 归一化匹配的单元；若 `unit.words` 非空，按单元词序把拼写小写映射到 `bookWordsAll`，去重保序，返回匹配到的词（若一个都没匹配到则继续回退）；
  - 否则按词条 tags 包含 `kew-unit:<uid>` 过滤。
- 排除 `opts.excludeIds`，按顺序 `slice(0, max(1, count))`；
- 返回 `unit` 元信息：`total`, `remainingAfter`, `complete`, `nextUnitId`（课程单元列表中下一个 `u*` 或 null）；
- 不应用 skipMastered，不结算/不前移记忆曲线（与 `getSessionWords` 非 unit 分支隔离）。

### 4.2 `review`

`pickReviewWords({bookWords, count, isDue, isPracticed, scoreOf})`：

1. `dueWords = bookWords.filter(isDue)`，按词书原顺序 `slice(0, count)`（到期词内部不再按逾期程度排序）；
2. 不足时从 `fallbackPool` 补：
   - 若存在已练词（`practicedBookWords`），用已练词；
   - 整本从未学过时退回未练词（避免空会话）；
   - 排除已选，按 `scoreOf(bv, 'weak')` 降序补足。

### 4.3 `weak`

`pickWeakWords({bookWords, count, isPracticed, isCovered, scoreOf})`：

1. 已练词按 `scoreOf(bv, 'weak')` 降序，取前 `count`；
2. 不足时从未练词补：`score = scoreOf(bv, 'weak') + (isCovered ? -500 : 800)`，降序补足（本轮已覆盖的加权降权，未覆盖的加价）。

### 4.4 `coverage`

`pickCoverageWords({bookWords, count, isPracticed, isDue, isCovered, scoreOf})`：

1. 未练词 `newLearning`：`scoreOf(bv, 'coverage') + (isCovered ? -500 : 800)` 降序，取前 `count`；
2. 不足时补到期复习词 `practiced && isDue`：`scoreOf(bv, 'review')` 降序；
3. 仍不足时补剩余所有词（已去除已选）：`scoreOf(bv, 'weak')` 降序。

---

## 5. 覆盖率与词书循环

- `getBookProgress`：总词 ID = 词书所有 `BookVocabulary`；`summarizeBookProgress` 按 `isPhraseWord(word.word)` 区分单字与短语，统计总/已练数量，`coverageRate = round(practicedCount / wordCount * 100)`；`cycleSet` = 已保存 `practicedWordIds` + 全局已练词（不分技能，`mastery.practiced`），`cycleRemaining = max(0, wordCount - cycleSet.size)`。
- `completeBookSession(userId, bookCode, wordIds)`（Serializable 事务）：
  1. 对本次词 IDs 结算当天已完成 Review 行（`settleDailyReviewsInTx`，`settleOnlyFinished: true`）；
  2. `applyPracticedWords`：
     - 取去重 `wordIds`，`newWordIds = 不在已有 practicedWordIds 中的`，`newlyCovered = newWordIds.length`；
     - 若尚无进度行：创建仅含 `uniqueWordIds`；
     - 合并已有集合：若合并后数量 `>= bookVocabulary.count`，重置为本次 `uniqueWordIds` 并更新 `cycleStartedAt = new Date()`（`cycleReset=true`）；否则保存合并集合；
  3. 只有 `newlyCovered > 0` 才写 `recordDailyStudyInTx` 累加当日新学词/短语和连续天数；
  4. 返回 `newlyCovered`, `newlyCoveredWords/Phrases`, `newWordIds`, `cycleReset`, `dailyWordCount`, `dailyPhraseCount`, `streak`。

设计边界：`newlyCovered` 只看本书 `BookStudyProgress` 增量，跨书已学词首次进入新词书时仍会计入该次会话的 `newlyCovered` 与当日学习量；选词层则已用 `coveredSet` 把它们视为已覆盖。

---

## 6. 单测覆盖与审计结论

- `coverage-logic.test.ts`：unit 解析与标签回退、coveredSet、coverage/weak/smart 评分、review 到期优先与兜底、pick* 各模式顺序、smart 确定性抖动、due 词与 future 词分数差。
- `coverage-crossbook.test.ts`：跨书全局已练视为已覆盖、仅同技能生效。
- `smart-queue.test.ts`：30% 新词上限、dailyNewRemaining 0/4、纯新词池、leech 与 recentWrong 限制、无复习词时全组新词、不足时新词补位、日期抖动稳定。
- `mastery-aggregate.test.ts`：技能识别、`min(recognize, write)`、缺失词、retrievability=1 与最早 due 修复。

本次修复：

1. `computeCoverageScore` / `computeSmartCoverageScore` / `getPriorityScore` 现在统一使用调用方 `now`，避免固定时间下 overdue/retrievability 与预期不一致；
2. `aggregateWordMastery` 的 `lowestRetrievability` 初值改为 `Infinity`、`due` 独立取全部技能最早到期；
3. `pickSmartQueue` 的新词额度成为所有循环共享的硬约束。
