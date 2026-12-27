# 语文学习算法设计

语文域与英语完全独立：调度使用 SM-2（不是 FSRS），掌握度使用 0–100 的按题卡日志衰减分，课程/题卡用「能量」表示工作量。内容包来源与同步流程见 `CLAUDE.md` 与 `doc/database-tables.md`，本文只写算法。

代码位置：

- `server/src/chinese/sm2.ts`、`grade.ts`、`mastery.ts`、`cards.ts`、`schedule.ts`、`study-modes.ts`、`review.service.ts`、`progress.ts`、`entries.ts`、`course-logic.ts`、`course.service.ts`
- 单测：`server/src/chinese/chinese.test.ts`、`course-logic.test.ts`、`review.service.test.ts`

---

## 1. SM-2 调度（`sm2.ts`）

### 1.1 日期约定

- `parseDay(text)`：取前 10 位匹配 `YYYY-MM-DD`，构造 **UTC 零点** `Date`；无效返回 null。
- `formatDay(value)`：字符串取前 10 位；`Date` 按 UTC 年月日格式化为 `YYYY-MM-DD`。
- `todayText(now)`：`todayKey(now)`（应用时区 `APP_TIMEZONE`，默认 Asia/Shanghai）。
- `addDays(dayText, n)`：在 UTC 日历上加减天数，跨月/年安全。

### 1.2 正常调度 `schedule(state, quality, today, placement=false)`

State：`n`（连续成功次数），`ef`（难度因子，默认 2.5），`interval`（天），`due`，`lapses`，`last`。

```text
score = Number(quality); 非有限 -> 0
if score < 3:
  n = 0
  interval = 1
  lapses += 1
else:
  if n == 0: interval = 1
  else if n == 1: interval = 6
  else: interval = max(1, round(interval * ef))
  n += 1
  gap = 5 - score
  ef = ef + (0.1 - gap * (0.08 + gap * 0.02))
  if ef < 1.3: ef = 1.3

ef = round(ef * 100) / 100
due = addDays(today, interval)
last = today
```

- 首次答对（quality>=3，n 从 0 起）间隔 1 天；
- 第二次答对间隔 6 天；
- 之后按 `interval * ef` 四舍五入，最小 1 天；
- 答错（quality 1/2）重置连续成功数、间隔 1 天、遗忘次数 +1，不更新 ef；
- `isMastered(state)`：`interval >= 21 || n >= 5`。

### 1.3 Placement（快速筛选通过）

```ts
export const PLACEMENT_INTERVAL_DAYS = 21
export const PLACEMENT_REPS = 4
```

`schedule(prev, quality, today, placement=true)`（忽略 quality 与正常阶梯）：

```text
n = 4
ef = prev.ef 合法正数 ? round(prev.ef * 100) / 100 : 2.5
interval = 21
due = addDays(today, 21)
lapses = max(0, floor(prev.lapses || 0))
last = today
```

**本次修复**：`review.service.ts` 之前对 filter 通过的当前卡仍调用普通 `schedule`（新卡排到 n=1、1 天后），而同词条兄弟卡通过 `markEntryKnown` 排到 n=4/21 天，且 `reviewOutcome('filter')` 返回的 `placement: true` 被忽略。现在调用：

```ts
nextState = sm2.schedule(prevState, result.quality, today, Boolean(outcome.placement && result.correct))
```

- filter 答对：当前卡和同词条其它卡一致进入 21 天抽查；
- filter 答错：`placement` 不生效，走正常 quality=1 的 Again 重置（n=0, interval=1, lapses+1）；
- 现有学习卡在 filter 通过时保留原 ef/lapses（与兄弟卡 update 行为一致，新卡 ef=2.5、lapses=0）。

---

## 2. 判分（`grade.ts`）

### 2.1 文本归一化与编辑距离

- `PUNCT = /[\s，。！？、；：,.!?;:'"“”‘’《》【】（）()[\]—…·]/g`；
- `normalize(text)`：null/undefined → 空串，否则去标点与空白；
- `levenshtein(a, b)`：标准动态规划编辑距离（字符级，按 JS 索引）；
- `diffChars(typed, expected)`：对归一后的 expected 每个字符，与归一后的 typed 同位置比较得到 `{char, ok}`（只用于展示错字）。

### 2.2 文本题 `gradeAnswer(userInput, expected)`

```text
typed = normalize(userInput), answer = normalize(expected)
if answer 为空: return quality=1, correct=false, ratio=0
if typed 为空:  return quality=1, correct=false

if typed === answer: return quality=5, ratio=1, correct=true

distance = levenshtein(typed, answer)
ratio = 1 - distance / max(typed.length, answer.length)
safeRatio = max(0, round(ratio * 100) / 100)

quality = safeRatio >= 0.95 ? 5
        : safeRatio >= 0.80 ? 3
        : 1
correct = quality === 5
```

要点：

- 95% 相似度即判对（quality 5）：长文本里 1 个错字可能仍算对（如 20 字错 1 字 ratio 0.95）；短文本（如 2 字）错 1 字 ratio 0.5 → quality 1，符合「守株侍兔 vs 守株待兔 → 1 分」的测试；
- quality 3 为「差不多对了」，SM-2 中 >=3 视为通过，但中文掌握度中 quality 3 只给较弱增益（见 §3）；correct 仅 quality 5 为 true，所以 quality 3 不算 correct；
- 空答案/空输入 quality 1。

### 2.3 判断 / 选择 / 按题型分发

- `normalizeJudge(value)`：先 `normalize`，再按小写别名映射：
  - `对 / 正确 / true / 1 / yes → 对`；
  - `错 / 错误 / false / 0 / no → 错`；其他原样返回。
- `gradeCharJudge(userInput, expected)`：归一后非空且相等 → quality 5 correct；否则 1 false。
- `gradeChoice(userInput, expected)`：同判断逻辑（非空相等→5；否则 1）。
- `gradeCard(point, userInput, reveal=false)`：
  - `qtype = normalizeQuestionType(point.question_type || point.questionType)`（未知/缺省为 `dictation`）；
  - `expected = point.answer || ''`；
  - `reveal=true`：
    - `char_judge/usage_judge` → `gradeCharJudge('', expected)`（即 quality 1，用于「看过答案」）；
    - 选择题（`pinyin_choice/spelling_choice/meaning_choice/context_choice`）→ `gradeChoice('', expected)`；
    - 其它 → `gradeAnswer('', expected)`；
  - 非 reveal：判断/选择题按对应 grader，其余按 `gradeAnswer`。

注意：`reveal` 只是判分返回 1 分；是否允许 reveal、reveal 后如何处理由学习模式决定（见 §6）。

---

## 3. 掌握度（`mastery.ts`）

这是语文课程/题卡的 0–100 掌握分，不是 SM-2 的 `ef`，也不是英语的 Word Score；它按题卡作答日志回放 + 时间衰减计算。

### 3.1 常量

| 常量 | 值 |
| --- | --- |
| `CORRECT_GAIN` | 0.22 |
| `WEAK_CORRECT_GAIN` | 0.12 |
| `PLACEMENT_GAIN` | 0.82 |
| `FAIL_KEEP` | 0.62 |
| `FAIL_DROP` | 8 |
| `MASTERY_DECAY_HALF_LIFE_DAYS` | 21 |
| `MASTERY_KNOWN` | 80 |
| `MASTERY_HIGH` | 85 |

### 3.2 单次事件 `applyAttempt(score, event)`

```text
next = Number(score) || 0
quality = Number(event.quality)
placement = Boolean(event.placement) || (event.isNew && quality >= 5)

if event.correct || quality >= 3:
  gain = placement ? 0.82
       : (quality >= 4 ? 0.22 : 0.12)        // quality 4/5 -> 0.22；quality 3 -> 0.12
  next += (100 - next) * gain
else:
  next = next * 0.62 - 8

return clamp(next, 0, 100)                   // 不取整，最终 computeMastery 才 round
```

- 首次新卡直接背诵/默写全对（`isNew && quality>=5`）自动按 placement 增益 0.82 跳高（0→82）；
- 显示答案（learn reveal）为 quality 3、correct false → 通过但只拿 WEAK_CORRECT_GAIN 0.12；
- 答错：先打 62 折再减 8，最低 0；
- `placement` 可来自事件字段，或 `isNew && quality>=5`。

### 3.3 衰减、间隔与标签

```text
decayMastery(score, daysSince):
  if daysSince <= 1 || score <= 0: return score
  return score * 0.5 ^ (daysSince / 21)

reviewIntervalDays(score):
  <30 -> 1
  <50 -> 2
  <65 -> 4
  <80 -> 7
  >=80 -> retestIntervalDays(score) = 21 + floor((score - 80) / 2)

masteryLabel(score, practiced=true):
  !practiced || score <= 0 -> 未学
  <80 -> 学习中
  <95 -> 已掌握
  >=95 -> 很熟

isMasteredScore(score) = score >= 80
```

`computeMastery(events, lastDay, today)`：

1. 事件按 `day` 字符串升序排序（同 day 保持输入顺序）；
2. 依次 `applyAttempt`；
3. `round(clampMastery(decayMastery(score, daysBetween(lastDay, today))))`；
4. 若今天与上次学习相差 ≤1 天不衰减；停滞时按 21 天半衰期衰减。

`daysBetween(from, to)`：格式化到天（UTC），差值 `round((to-from)/86400000)` 后不小于 0。

### 3.4 从日志 / 卡片状态重建

- `masteryFromLogs(logs, today)`：
  - 遍历日志，`day = formatDay(createdAt || created_at)`；
  - 记录 `{correct: Boolean(log.correct), quality: Number(log.quality||0), isNew: Boolean(log.isNew ?? log.is_new), placement: String(log.mode||'') === 'filter', day}`；
  - 统计 `attempts`、`errors = !correct` 次数、`lastDay = 最大 day`；
  - 返回 `{score: computeMastery(events,lastDay,today), lastDay, attempts, errors}`。
  - **已知限制**：`ChineseReviewLog` 表没有 `mode` 字段，`log.mode === 'filter'` 实际不会命中；新卡 filter 通过依赖 `isNew && quality>=5` 触发 placement，已学过卡片 filter 通过时掌握度日志仍按普通答对增长（卡片状态已是 21 天 interval）。
- `masteryFromCardStates(rows, today)`：把题卡当前状态近似还原为事件序列：
  - 只看 `row.last` 非空的题卡；
  - 对每张卡：生成 `lapses` 个失败事件 `{correct:false, quality:1, day:row.last}`；再生成 `max(n,1)` 个成功事件，`quality = n>=4 ? 5 : 4`，其中 `n>=4` 时第 1 个成功事件 `placement=true`；
  - `lastDay` 取所有 `row.last` 最大；最后 `computeMastery`。
- `entryLastDay(rows)`：所有行 `last` 的最大日期字符串。
- `entryIsDue(rows, today, score?)`：
  - 没练过（没有任何 `row.last`）→ false；
  - `mastery = score ?? masteryFromCardStates(rows, today)`；
  - `waited = daysBetween(entryLastDay(rows), today)`；
  - 若 `waited >= reviewIntervalDays(mastery)` → true；
  - 否则存在某行：`row.last` 非空且 `formatDay(row.due) <= today` 且 `!sm2.isMastered({n, interval})` → true；
  - 否则 false。

### 3.5 课程统计用到的派生（`course-logic.ts`）

- `reviewIntervalForScore(score)` 复制了 `reviewIntervalDays` 的规则；两处需保持同步（当前公式一致：<30→1、<50→2、<65→4、<80→7、否则 21+floor((score-80)/2)）。
- `failedIdsFromLogs(logs)`：只看每个 point 最新一条 log（按传入顺序覆盖），`quality < 3` 视为错题（用于今日复习池）。
- `summarizeCourseMastery(entries)`：
  - `mastered = entries.filter(mastered)`；`unseen = !last`；`learning = max(0, total - mastered - unseen)`；
  - `average = round(所有 entries.masteryScore 之和 / entries.length)`（含未学 0 分）；
  - 按 kind 累加 `attempts = study_count + review_count`、`errors = error_count`；`weakKinds` 过滤 `errors>0`，按 errors 降序取前 3。
- `course.service.courseStats` 对每个 entry 用 `masteryFromLogs(entryLogs, today)` 算分；`practiced = attempts>0 || 任一卡有 last`；`masteryScore = practiced ? score : 0`；`study_count/review_count` 按日志 `isNew`；`interval = reviewIntervalForScore(masteryScore)`。
- 图书馆 `libraryCoverage` 的「已掌握条目数」用 **SM-2 状态** `interval >= 21 || n >= 5` 统计与课程 mastery 的 `>=80` 是两套口径，展示场景不同。

---

## 4. 题卡能量模型（`cards.ts`）

「能量」是语文学习的工作量单位：1 分钟 = 4 能量（`ENERGY_PER_MINUTE=4`）。

### 4.1 单题能量 `pointEnergy(point)`

优先级：若 `point.energy` 为有限正数 → 直接使用；否则按题型/文体：

| 条件 | 能量 |
| --- | --- |
| `char_judge` | 成语 2，其它 1 |
| `usage_judge` | 成语 4，其它 2 |
| `pinyin_choice/spelling_choice/meaning_choice/context_choice` | 成语 4，其它 2 |
| `recite` 且 `kind='idiom'` | 2 |
| `kind='zi'` | 1 |
| `kind='idiom'` | tags 含 `成语` ? 4 : 2 |
| `kind='saying'` | normalize 后长度 ≤16 → 4，否则 8 |
| `kind='sentence'` | 长度 ≤40 → 8，否则 12 |
| `kind='poem'` | 长度 ≤24 → 16；≤48 → 24；否则 32 |
| `kind='wenyan'` | 长度 ≤40 → 24；≤80 → 32；≤120 → 64；否则 96 |
| 其它 | 4 |

长度取 `normalize(lemma || answer).length`（去空白/标点）。`rowsEnergy(rows)` 为求和。

### 4.2 预算换算

- `parseDailyMinutes(value, fallback=15)`：数字化；非有限返回 fallback，否则 `round(clamp(value, 5, 60))`。
- `minutesToEnergy(minutes) = parseDailyMinutes(minutes) * 4`。
- `energyToMinutes(energy) = energy > 0 ? max(1, ceil(energy/4)) : 0`。
- `energyOverflow(daily) = max(6, floor(daily/5))`；`sessionDays(energy, daily)`：`limit = daily + energyOverflow(daily)`；energy≤limit 1 天，否则 `max(2, ceil(energy/daily))`。
- `parseEnergyLimit` 限制 `ENERGY_MIN=8..ENERGY_MAX=120`（旧接口兼容）。
- `courseEnergyBudget(dailyMinutes) = max(8, round(minutesToEnergy(dailyMinutes || 15) / 2))`（序列化课程时展示的新学/复习预算，各占一半）。

---

## 5. 课程与今日计划（`schedule.ts`）

### 5.1 词条聚类与排序

- `entryKeyOf(row)`：`entry_key || entryKey` trim，否则 `id:${row.id ?? point_key ?? pointKey ?? ''}`。
- `clusterEntries(rows)`：按 entryKey 聚成 `EntryCluster {entryKey, lemma, kind, difficulty, level, grade, tags, source, rows}`，顺序首次出现顺序；lemma 取首个非空 `row.lemma || row.answer || row.prompt`，difficulty 取首个非空。
- `compareLearningEntries(a,b)`（`sortLearningEntries` 使用）：
  1. 难度：`primary(0) < xiaoshengchu(1) < junior(2)`，未知排最后；
  2. 频率：`tags;source` 含 `课内必背|课文` → 0，含 `日积月累` → 1，否则 2；
  3. level：`L1(0) < L2(1) < L3(2) < L4(3)`，未知最后；
  4. `lemma.localeCompare(b.lemma,'zh')`；
  5. `entryKey.localeCompare(...,'zh')`。
- `targetNewEntriesPerDay(minutes)`：`min(12, max(3, round(5 * parseDailyMinutes(minutes) / 15)))`（默认 15 分钟 → 5 个/天；5 分钟→3；≥33 分钟→11/12）。
- `pickEntryCards(rows, preferred, maxCards)`：按 `preferred` 中的题型顺序排名（不在列表的排最后），同题型只取第一张（按 qtype 去重），最多 maxCards；若一个都没取到（rows 为空）回退 `rows.slice(0, max(1,maxCards))`。`probeCard(rows)` 等价 `pickEntryCards(rows, PROBE_TYPES, 1)[0] || rows[0]`。
  - `PROBE_TYPES`：`meaning_choice, context_choice, spelling_choice, pinyin_choice, usage_judge, char_judge, recite, dictation`；
  - `INTRO_TYPES`：`recite, meaning_choice, dictation, spelling_choice`。

### 5.2 打包 `packEntries`

```text
if maxCount <= 0 || maxEnergy <= 0: return {sessions: [], energy: 0}
for entry of entries:
  cards = picker(entry).filter(Boolean)
  if !cards.length: continue
  cost = rowsEnergy(cards)
  if sessions.length && (sessions.length >= maxCount || energy + cost > maxEnergy):
    break
  sessions.push(sessionFor(entry, cards, role))
  energy += cost
```

**首卡保底**：只要 `maxEnergy > 0`，第一张卡即使单卡成本超过 `maxEnergy` 也会被放入；从第二张起才检查预算和数量上限。`sessionFor` 用 `makeSession` 生成 `{group_key: entryKey, rows, energy: rowsEnergy, title: lemma, role}`。

### 5.3 课程预览 `planCourseDays(rows, dailyMinutes)`

纯预览，不模拟 SM-2 状态：

```text
minutes = parseDailyMinutes(dailyMinutes)
dailyBudget = minutesToEnergy(minutes)
entries = sortLearningEntries(clusterEntries(rows))
newPerDay = targetNewEntriesPerDay(minutes)
introDays = entries.length ? ceil(entries.length / newPerDay) : 0
estimatedDays = introDays
calendarDays = min(PLAN_CALENDAR_DAYS=90, introDays)
truncated = estimatedDays > calendarDays

for day = 1..calendarDays:
  newEntries = entries.slice((day-1)*newPerDay, day*newPerDay)
  reviewKeys = {}
  for offset of [1,3,7,15]:
    sourceDay = day - offset
    if sourceDay < 1: continue
    for entry of entries.slice((sourceDay-1)*newPerDay, sourceDay*newPerDay):
      if entry 在当天 newEntries 中: continue
      reviewKeys.add(entry.entryKey)
  reviewEntries = entries.filter(e => reviewKeys.has(e.entryKey)).slice(0, newPerDay * 2)
  days.push({ day, newEntries, reviewEntries, minutes })
```

- 复习偏移模拟「1/3/7/15 天后回顾」，最多取 `newPerDay*2` 个复习词条；
- `days` 的 `minutes` 都填 `dailyMinutes`（不是精确逐日能量），能量字段由 `serializeEntryDays` 根据 INTRO/PROBE 题卡估算；
- `courseSizeWarning`：`estimatedDays > 480 || entryCount > 2500` 时生成提示文案；
- 返回字段包含 `dailyMinutes, dailyEnergy, newEnergy, reviewEnergy`（预览里都等于 `dailyBudget`）、`groupCount, entryCount, pointCount, totalEnergy, newPerDay, dayCount, calendarDays, estimatedDays, rawDayCount, truncated, warning, suggestedName, suggestedNote, sortKey, days`。

### 5.4 今日计划 `planTodayGroups(...)`

签名：`planTodayGroups(rows, failedIds, today, dailyMinutes=15, spentEnergy=0, extraMinutes=0, mode='learn')`。

**预算**：

```text
baseMinutes = parseDailyMinutes(dailyMinutes)
extensionMinutes = max(0, min(Number(extraMinutes) || 0, 60))
targetMinutes = baseMinutes + extensionMinutes
dailyBudget = minutesToEnergy(targetMinutes)
spent = max(0, Number(spentEnergy) || 0)
available = max(0, dailyBudget - spent)
newPerDay = targetNewEntriesPerDay(baseMinutes)       // 注意按 baseMinutes，不含额外时间
```

**分类**（entries 已排序）：

- `failed`：任一行 id 在 `failedIds` 中；
- `unseen`：所有行 `!row.last`（未学）；
- `learning`：非 unseen；
- `due`：learning 中 `entryIsDue(rows, today)` 的。

**filter 模式**：

- 候选 = `unseen` + `learning` 中 `masteryFromCardStates(rows,today) < MASTERY_HIGH(85)` 的；
- `packEntries(candidates, 'new', maxCount=12, maxEnergy=max(available, dailyBudget), picker=probeCard)`；
- 返回 groups = packed sessions，`newEnergy = packed.energy`，`reviewEnergy = 0`；每张卡只有 1 题（probeCard 取 1）。

**learn / test / recite 计划**（三者在计划阶段一致，模式差异由 `applyTodayMode` 处理）：

```text
reviewPool = [...failed, ...due.filter(not in failed)]   // failed 优先，去重
reviewCap = max(newPerDay, ceil(newPerDay * 1.5))
reviews = packEntries(
  reviewPool, 'review', maxCount=reviewCap,
  maxEnergy=max(8, floor(available * 0.55) || available),
  picker=entry => {
    unseenCards = entry.rows.filter(!last)
    return pickEntryCards(unseenCards.length ? unseenCards : entry.rows, PROBE_TYPES, 2)
  }
)
remainingEnergy = max(0, available - reviews.energy)
usedKeys = reviews 的 entryKey 集合
freshPool = unseen.filter(entryKey not in usedKeys)
news = packEntries(
  freshPool, 'new', maxCount=newPerDay, maxEnergy=remainingEnergy,
  picker=entry => pickEntryCards(entry.rows, INTRO_TYPES, entry.kind === 'idiom' ? 2 : 1)
)
groups = [...reviews.sessions, ...news.sessions]
```

**本次修复**：旧代码新词 `maxEnergy = remainingEnergy || available`，当复习已经把 `available` 用光（`remainingEnergy=0`）时又回退到完整 `available`，导致新词超出每日预算。现在直接使用 `remainingEnergy`；`packEntries` 在 `maxEnergy<=0` 时返回空，因此预算用尽不再追加新词。新增测试覆盖「复习能量 24 用完 5 分钟/20 能量预算后，只剩 review 组且 newEnergy=0」。

**`wrapToday` 返回**：

- `groups`, `due`（全部到期条目数）, `failed`（错题条目数）, `fresh`（未学条目数）, `tasks`（组数）, `cards`（所有 group rows 数）；
- `newEnergy = news.energy`, `reviewEnergy = reviews.energy`；
- `newBudget = reviewBudget = minutesToEnergy(targetMinutes)`；
- `dailyMinutes = baseMinutes`, `targetMinutes`, `extraMinutes = extensionMinutes`；
- `spentMinutes = energyToMinutes(spent)`；
- `remainingMinutes = min(max(0, targetMinutes - energyToMinutes(spent)), energyToMinutes(reviewEnergy + newEnergy))`。

设计边界（已在 README 记录）：

- 复习最低配额 8 能量且首卡保底 → 即使 `available=0`，`reviews` 仍可能保底出现一条；
- 新词只有 `remainingEnergy>0` 时才会触发首卡保底；若只剩少量能量（如 4），首张新词仍可能超过剩余能量进入；
- `dailyMinutes` 统计的 `energyToMinutes(spent)` 向上取整，`remainingMinutes` 同时受目标剩余时间与剩余任务能量限制。

---

## 6. 学习模式与提交流程

### 6.1 模式归一化与展示（`study-modes.ts`）

- `MODES = learn | test | recite | filter`，默认 learn；别名：学习→learn、测试→test、背诵→recite、筛选/place/placement→filter。
- `hasReviewWork(planned)`：存在 `role==='review'` 组或 `reviewEnergy>0`。
- `resolveDefaultMode(planned, reviewDefaultTest)`：若 `reviewDefaultTest && hasReviewWork` → `test`，否则 `learn`。
- `groupsForMode(groups, mode)`：test 只保留 `role==='review'` 组；其它模式返回全部。
- `isRecitable(row)`：`question_type === 'recite'`，或 `question_type==='dictation'` 且 kind ∈ `poem|wenyan|saying|sentence`。
- `applyTodayMode(planned, mode)`：
  - `recite`：对每个组过滤可背诵行，丢弃空组；其它模式用 `groupsForMode`；
  - 重新计算 `tasks/cards`；`newEnergy/reviewEnergy` 仅在非 recite 时保留（recite 清零）；`mode=active`；`energyCharged = active !== 'recite'`。

### 6.2 提交结果映射 `reviewOutcome(mode, gradeResult, revealed)`

| 模式 | 条件 | 结果 |
| --- | --- | --- |
| test | `revealed=true` | `{ok:false, error:'测试模式不能看答案', update_sm2:false}` |
| filter | `revealed=true` | `{ok:false, error:'筛选模式不能看答案', update_sm2:false}` |
| recite | 任意 | `{ok:true, quality, correct, update_sm2:false, revealed}`（不更新 SM-2） |
| filter | 非 reveal | `{ok:true, quality: correct ? 5 : 1, correct, update_sm2:true, revealed:false, placement:true}` |
| learn | `revealed=true` | `{ok:true, quality:3, correct:false, update_sm2:true, revealed:true}` |
| 其它 | — | `{ok:true, quality, correct, update_sm2:true, revealed}` |

test 模式在 `coverage` 层面已通过 `groupsForMode` 只保留 review 组，不会出新卡；learn reveal 给 quality 3 且 correct false（掌握度只拿弱增益）；recite 不计分不改 SM-2。

### 6.3 `reviewPoint(courseId, userId, body)`（`review.service.ts`）

1. `today = sm2.todayText()`；`mode = normalizeMode(body.mode)`；`ownCourse` 校验课程归属；
2. 查 `ChineseCourseItem(courseId, pointId)` + include point，不存在 404；
3. Serializable 事务内查 `ChineseReviewState(learnerId, courseId, pointId)`；`point = toPointLike({...item.point, ...state})`；`isNew = !point.last`；`prevState = {n, ef, interval, lapses}`；
4. `selfRating` 只允许 `question_type === 'recite'`：`known` → 提交 `point.answer`；`again` → 提交空串；否则用 `body.answer`；
5. `gradeCard(point, submittedAnswer, reveal)` → `reviewOutcome(mode, result, reveal)`；不 ok 抛 400；
6. 用 outcome 覆盖 `result.quality` 与 `result.correct`；
7. `outcome.update_sm2` 时：
   - `nextState = sm2.schedule(prevState, result.quality, today, Boolean(outcome.placement && result.correct))`；
   - upsert `ChineseReviewState`（把 `due/last` 转 UTC Date：`sm2.parseDay`）；
   - 写 `ChineseReviewLog(learnerId, courseId, pointId, quality, isNew, correct)`（无 mode 字段）；
   - 若 `mode==='filter' && result.correct`：`markEntryKnown(tx, courseId, userId, point.entry_key, today, item.pointId)`：
     - 查同 course 内同 `entryKey` 的所有题卡；
     - 跳过当前 `exceptPointId`；
     - 对每个兄弟卡 upsert 已认识状态：create `n=4, ef=2.5, interval=21, due=parseDay(today+21), lapses=0, last=parseDay(today)`；update `n=4, interval=21, due=..., last=...`（保留已有 ef/lapses）。
8. 返回 `{...result, answer, lines, state: nextState, isNew, mode, updateSm2, revealed, feedback: kidFeedback(...)}`。

本次修复使 filter 通过的当前卡（第 7 步）也进入 21 天 placement，与兄弟卡一致；由 `review.service.test.ts` 覆盖（当前卡 upsert n=4/interval=21/due=today+21，兄弟卡同样置为已认识；filter 答错仍 n=0/interval=1/lapses=1 且不标记兄弟）。

注意：

- `isNew` 判定依赖 `point.last`；筛选通过的新卡 `isNew=true, quality=5`（`reviewOutcome` 给 filter 正确 quality 5）→ `masteryFromLogs` 的 `isNew && quality>=5` 自动获得 placement 增益；
- `reviewOutcome('filter')` 错误时 quality=1；正确时 quality=5；
- `gradeCard` 的 reveal 在 test/filter 已被 `reviewOutcome` 拦截，不会落库。

### 6.4 进度与文案（`progress.ts`）

- `trailingStreak(logs)`：从后往前数连续 `correct` 的条数，遇到错误停止。
- `accuracyPercent(attempts, correct)`：`attempts<=0` 返回 null，否则 `round(100*correct/attempts)`。
- `weakKindRows(counts, limit=3)`：过滤 errors>0，按 errors 降序、label zh 升序，取前 limit。
- `remainingEnergyText(newEnergy, reviewEnergy)`：剩余能量和 >0 时 `约 max(1, ceil(energy/4)) 分钟`，否则空串。
- `progressStatus(itemCount, remainingCards, practiced)`：`itemCount<=0 → empty`；`remainingCards>0 → remaining`；`practiced>0 → done`；否则 idle。
- `summarizeLogs(logs)`：
  - `todayAttempts = logs.length`；`todayCorrect = correct 数`；
  - `todayPracticed` = 去重 pointId 数；
  - `todayDoneCount` = `quality>=3` 的去重 pointId 数（同一题只算一次「完成」）；
  - `todayStreak = trailingStreak(logs)`；`todayAccuracy`；`weakKinds` 按 kind 统计 attempts/errors；
- `buildProgress(planned, logs, itemCount, mastered?, total?)` 汇总上述字段，并给出 `status/title/hint/summary/remainingNewEnergy/remainingReviewEnergy/remainingCards/remainingTasks/dailyMinutes/targetMinutes/spentMinutes/remainingMinutes/newBudget/reviewBudget/todayDone/energyFilled`；`energyFilled = remainingCards<=0 && itemCount>0`。
- `kidFeedback(mode, gradeResult, revealed, updateSm2)` 按模式生成儿童化文案（recite 只练读、filter 通过/失败说明、reveal 说明、全对/差不多对了/这题先记下 + 错字列表）；只影响展示，不改变判分/调度。
- `studentCopy` / `parentCopy` 按状态生成学生/家长提示。

---

## 7. 单测与审计结论

单测：

- `chinese.test.ts`：判分（标点、全对、空、错字、判断/选择/按题型）、SM-2（首次 1 天、答错重置、long interval 掌握、placement 21 天新增）、study modes（别名、默认测试开关、test 不出新卡、禁止 reveal、learn reveal quality3、recite 不改 SM-2/不计能量）、cards（分钟换算、今日预算/扣时/延长、**复习耗尽后新词不重复给全预算新增**）、词条排序/课程预览/成语课程 360 天估算、掌握度（placement 跳升、衰减、重测间隔、entryIsDue）、filter 队列与 placement、progress 文案。
- `course-logic.test.ts`：`toPointLike` 默认值、meta、library 装饰/隐藏答案、筛选编码、failedIds、reviewInterval、序列化课程、汇总掌握度、库覆盖等。
- `review.service.test.ts`（新增）：filter 通过当前卡 21 天 placement 与兄弟卡联动；filter 失败正常 Again 且不联动。

审计结论：

1. 已修复 `planTodayGroups` 新词预算回退问题（`remainingEnergy || available` → `remainingEnergy`）；
2. 已修复 `reviewPoint` 忽略 `placement` 问题（当前卡按 placement 排 21 天）；
3. SM-2、判分、掌握度、能量、排序、课程预览未发现需改动的明确错误；
4. 已记录设计边界：`ChineseReviewLog` 无 mode 字段导致 `masteryFromLogs` 的 filter 分支不命中（新卡靠 isNew&&quality>=5 兜底）；`reviewIntervalForScore` 与 `reviewIntervalDays` 两处规则需同步；课程掌握均分包含未学 0 分；`planTodayGroups` 的复习最低 8 能量与首卡保底行为。
