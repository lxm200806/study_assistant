# 学习统计、口语评分与内容辅助算法

本文覆盖英语/语文之外仍属于学习链路核心的统计与展示算法：每日学习记录、连续天数、周报、图鉴汇总口径、口语评分与聊天词汇匹配，以及前端内容展示辅助。语文进度文案见 `06-chinese.md`，词汇掌握分见 `03-word-score.md`。

---

## 1. 每日学习记录（`daily-study.service.ts`）

### 1.1 数据表 `DailyStudyLog`

键 `(learnerId, date)`（`date = todayKey()`，应用时区）。字段：`wordCount`（新学单词，不含短语）、`phraseCount`、`streak`、`durationMs`、`zhiyuScore`。

### 1.2 累加当日学习量 `recordDailyStudyInTx(tx, userId, wordCount, phraseCount=0, now)`

由 `completeBookSession`（新覆盖词/短语）与 `recordTypingActivity`（拼读活动计数）调用。

```text
today = todayKey(now)
existing = findUnique(learnerId_date(today))

if existing:
  hasStudyAfter = existing.wordCount + existing.phraseCount + wordCount + phraseCount > 0
  streak = (hasStudyAfter && existing.streak <= 0)
    ? streakFromPreviousDay(tx, userId, today)
    : undefined
  update existing: wordCount += wordCount, phraseCount += phraseCount,
                   ...(streak != null ? { streak } : {})

else:
  streak = streakFromPreviousDay(tx, userId, today)
  create { learnerId, date: today, wordCount, phraseCount, streak }
```

`streakFromPreviousDay(tx, userId, today)`：

```text
yesterday = addDaysToKey(today, -1)
prev = findUnique(learnerId_date(yesterday))
hadStudy = prev != null && prev.wordCount + prev.phraseCount > 0
return hadStudy ? prev.streak + 1 : 1
```

**本次修复**：`addDailyStudyDuration`（计时）和 `snapshotZhiyuScore`（知语分快照）会在没有任何学习量时创建当天行，`streak=0`。旧版 `recordDailyStudyInTx` 遇到已有行只累加计数，不补 `streak`，导致当天/次日/周报连续天数错误；现在首次产生学习量（含修复遗留的「有词但 streak=0」行）时按昨天记录补算。回归测试 `daily-study.service.test.ts` 覆盖：

- 预创建 `streak=0` 且昨天 streak=4 → 当天变 5；
- 遗留「已有词但 streak=0」→ 修复为昨天+1；
- 已有正 streak 的后续累加不重查昨天；
- 首次建行按昨天 streak+1 或 1。

### 1.3 `recordDailyStudy` 包裹

- `safe = max(0, floor(wordCount))`，`safePhrases = max(0, floor(phraseCount))`；
- 两者都为 0 时只返回当天是否已有记录，不创建/不提升 streak；
- 否则在 Serializable 事务（`runSerializable`）执行 `recordDailyStudyInTx`。

### 1.4 时长与知语分快照

- `addDailyStudyDuration(userId, durationMs)`：单次截到 `[0, 2h]`，0 直接返回 null；当天已有行 `durationMs += safe`，否则创建 `wordCount=0, streak=0, durationMs=safe`。注意它是「每次累加」但单次值有 2h 上限（不是当天总时长上限）。
- `snapshotZhiyuScore(userId, score)`：`safe = max(0, floor(score))`；已有行更新 `zhiyuScore`，否则创建零行，`zhiyuScore=safe`。

### 1.5 当天统计 `getDailyStats`

- `goal = 30`（固定目标新词数）；
- `wordCount/phraseCount` 取当天行或 0；
- `streak = todayLog?.streak || await computeStreak(userId)`（当天行 streak=0 时走历史回算兜底）；
- `progress = min(100, round(wordCount / 30 * 100))`。

`computeStreak(userId)`：取最近 60 条记录按 `date desc`；从今天开始要求 `log.date === expect` 且 `wordCount+phraseCount > 0` 才 `streak++` 并 `expect = 前一天`，否则中断返回。语义是「包含今天的连续学习天数」，今天没有有效学习则返回 0。

### 1.6 学习历史 `getStudyHistory(userId, days=30)`

- `span = clamp(floor(days), 7, 60)`；`since = today - (span-1)`；
- 先 `summary = getWordScoreSummary(userId)`（求和口径知语分）并 `await snapshotZhiyuScore(userId, summary.totalScore)`（读接口带写入副作用，保证当天轨迹点存在）；
- 查询区间内：
  - `DailyStudyLog`：`wordCount/phraseCount/durationMs/zhiyuScore`；
  - `DailyWordReview.groupBy(date)`：`where attempts>0`，`_sum.dailyScore` 作为 `practiceScore`（当天所有词/技能今日分合计）；
  - `getDailyStats` 的 `streak`；
- 按日期从 `since` 到今天补齐序列，缺日期填 0：`{date, wordCount, phraseCount, practiceScore, minutes: round(durationMs/60000), zhiyuScore}`；
- 返回 `{streak, days}`。

### 1.7 家长周报 `getWeeklyReport(learnerId, week?)`

- 自然周（周一到周日，应用时区）；`week` 是那一周里任意一天，缺省或超过今天时取本周；同时算上一周用于对比。
- 来源：`DailyWordReview`（每词每天作答）、`DailyStudyLog`（认读时长、新词计数）、`typingSessionLog`（拼写时长）。时长按天累加两处。
- 练习天数：当天有作答、学习计数或时长。
- 新学：`wasReview=false` 且 `settledAt` 为空（快速筛选写的行不算）。
- 卡住：本周答错两次以上，或最后一次仍没答对。
- 真正记住：本周复习时第一次就答对、且本周没卡住。
- 正确率：`correctCount / attempts`；本周没有作答为 `null`。
- 「这周只做一件事」按顺序取第一条：没练过→做一组认读；有卡住词→听写最多 10 个（`/api/typing/queue?source=list&wordIds=`）；练习不足 4 天→约定天数；否则保持。
- 纯逻辑在 `weekly-report-logic.ts`。免费可用。

### 1.8 能读懂多少 `analyzeReading`

- 覆盖率 = 认识的词次 / 全部词次（按认识概率求和）；人名和句中大写的题库外词不计。只说明认不认识单词，页面明确写「不等于读懂全文」。
- 认识概率：练过的词看记忆记录（遗忘中 0.3，否则当前可提取概率；标记掌握 1、错词本 0.2）；没练过的词按最近一次词汇量测评的难度曲线；题库外 0.05。没测过返回 `needTest`。
- `setting`、`interested` 这类词条取它和原形里更熟的一个；题库外的 `-ly` 副词按形容词算。
- 档位：≥98% 轻松、≥95% 可独立、≥90% 需帮助、其余偏难。
- 百分比免费；生词清单（最多 50 个）和考试词表差距需 `english.books.all`。粘贴内容不保存。内置短文是自写原创（`data/graded-readings.ts`）。

---

## 2. 图鉴汇总（`graph-logic.ts` / `graph.service.ts`）

### 2.1 单词状态 `combinedStatus(aggregated)`

| 条件 | 状态 |
| --- | --- |
| `skill==='none'` 或 `!practiced` | `unpracticed` |
| `skill==='mastered'` | `mastered` |
| `skill==='partial' && mastery < 2` | `unfamiliar` |
| 其它 | `learning` |

注意与 FSRS `getMasteryStatus` 不同：图谱状态来自技能聚合的 `mastery`（0–5 display mastery）与 skill 分类。

### 2.2 状态汇总 `buildSummary(words)`

统计 `mastered/learning/unfamiliar/unpracticed` 数量；`practiced = words.length - unpracticed`；`coverageRate = words.length ? round(practiced / words.length * 100) : 0`。

### 2.3 分数汇总 `buildScoreSummary(words)`（平均口径）

```text
practicedWords = words.filter(scorePracticed)
todayWords = words.filter(todayScore != null)

totalScore = practicedWords.length
  ? round(Σ practiced.score / practicedWords.length)
  : 0
todayScore = todayWords.length
  ? round(Σ (todayScore ?? 0) / todayWords.length)
  : 0
masteredWords = practicedWords.filter(score >= 90).length
```

- 平均口径用于词书/全局/我的图谱的 `scoreSummary`；知语分（`/api/vocab/scores` 的 `summary.totalScore`、每日轨迹）是**求和口径**，见 `03-word-score.md` §6；
- `toMapWord` 中 `todayScore` 仅当 `WordScore.todayDate === today` 时为数字，否则 `null`（所以 `todayWords` 只包含今天有练习的词）；`scoreLabel` 对未练词显示「未练习」，已练按 `scoreLabel` 分档；
- `getMineMap` 仅取 `WordScore.practiced=true`，状态直接按 `score >= 90 ? mastered : learning`，再按 score 降序、word 升序；主题使用 `coarseTheme` 粗分类。

### 2.4 体裁与主题统计

- `buildContentTypeStats(words)`：固定遍历 `['fiction','non-fiction','function']`；每类统计 mastered/learning/weak(`unfamiliar`)/unpracticed/`avgMastery = round(Σ mastery / wordCount)`；过滤 wordCount=0 的类型。
- `buildTopicStats(words)`：遍历 `TOPIC_CATEGORIES`；忽略 topic 为 null/不在分类表的词；每类 `weakCount = status in ['unfamiliar','unpracticed']`，`avgMastery = round(Σ mastery / wordCount)`，`mastered` 数量；过滤空类；最终按 `avgMastery` 升序排列（最弱在前）。
- `pickWeakestTopics(byTopic, minWords=2, limit=3)`：**本次修复**为函数内部先复制并按 `avgMastery` 升序排序，再过滤 `wordCount >= minWords`，取前 limit，返回 topic 数组；不再依赖调用方预排序（`graph-logic.test.ts` 新增乱序输入用例）。

---

## 3. 口语评分与语音评测（`speech.service.ts`）

### 3.1 文本归一化与评分

```text
normalizeSpeechText(text):
  lowercase -> 非 [\w\s'] 字符替换为空格 -> 空白压缩为单空格 -> trim

computeSpeechScore(referenceText, transcript):
  ref = normalize(reference), trans = normalize(transcript)
  if !ref || !trans: return 0
  refWords = ref.split(' ').filter(Boolean)
  transWords = new Set(trans.split(' ').filter(Boolean))
  if refWords.length == 0: return 0

  overlap = refWords.filter(w => transWords.has(w)).length
  wordScore = round(overlap / refWords.length * 100)

  maxLen = max(ref.length, trans.length)
  distance = levenshtein(ref, trans)
  charScore = maxLen > 0 ? round((1 - distance / maxLen) * 100) : 0

  return clamp(round(wordScore * 0.7 + charScore * 0.3), 0, 100)
```

要点/边界：

- 词分 70% + 字符分 30%（Levenshtein 基于归一后字符串长度，包含空格）；
- 词分用 `Set` 判断转写是否含参考词：参考文本里重复出现的词会按出现次数重复计分，转写里的重复只算一次；不校验词序；
- 归一化只保留 `\w`（字母数字下划线）、空白、单引号；标点转为空格；
- 空参考或空转写直接 0。

### 3.2 通过阈值

`passThreshold()`（`getPassThreshold()` 导出）：

```text
raw = process.env.SPEECH_PASS_THRESHOLD
if raw == null || raw.trim() === '' -> 70
value = Number(raw)
if !Number.isFinite(value) -> 70
return clamp(value, 0, 100)
```

**本次修复**：旧版 `Number(env || 70)` 在配置为非数字时得到 `NaN`，`score >= NaN` 永远 false，导致口语评测全部判不通过；现在非法/空值回退默认 70，并裁剪到 0–100（`speech.service.test.ts` 覆盖 `abc→70`、`120→100`、`-5→0`、`55→55`）。

### 3.3 ASR 路由与额度

`transcribeAudio(userId, audioBase64, mimeType='audio/mp3')`：

1. base64 解码为 buffer：空 → 抛 `EMPTY_AUDIO`；`>5MB` → 抛 `AUDIO_TOO_LARGE`；
2. 路由：
   - `useXfyun = isXfyunAsrConfigured() && !isBrowserFriendlyMime(mimeType)`；浏览器友好的 `webm/ogg/mp4/m4a` 保留给 Whisper（H5 录音常见 WebM/Opus）；xfyun 编码 `l16 → raw`，否则 `lame`；
   - `WhisperConfig` 选择顺序：
     1. 有 `WHISPER_API_KEY` → baseUrl = `WHISPER_BASE_URL || 'https://api.openai.com/v1'`；
     2. 有 `WHISPER_BASE_URL && OPENAI_API_KEY` → baseUrl = `WHISPER_BASE_URL`；
     3. 只有 `OPENAI_API_KEY` 且没有 `LLM_BASE_URL`（避免把 Whisper 请求发到 chat-only 代理）→ `https://api.openai.com/v1`；
     4. 否则 null；
   - 两者都不可用 → `WHISPER_NOT_CONFIGURED`；
3. `reserveSpeechUsage(userId, 'transcribe')`：通过 `getBillingUser` 找账号，`consumeQuota(account.id, AI_SPEECH_ASSESS, 1, {scopeId:'account'})` 扣 1 次额度；额度/权限不足转成 `SPEECH_LIMIT`；成功后写 `SpeechUsageLog(learnerId, kind)` 返回流水 id；
4. 执行：
   - xfyun 优先；xfyun 抛错时记录日志并尝试回退 Whisper（若配置了 Whisper）；
   - Whisper 请求 `POST {baseUrl}/audio/transcriptions`，FormData 包含 `file`（按 mime 推 ext：wav/webm/ogg/mp4|m4a/mp3）、`model`（默认 `whisper-1`）、`language: en`；`Authorization: Bearer key`；60s 超时；非 2xx 抛 `TRANSCRIBE_FAILED`；返回 `{text: trim(text)}`；
5. 任一步抛错（除成功返回）：`releaseSpeechUsage(reservation)` 删除用量流水并 `refundQuota` 退回额度，再抛出原错误。

`assessPronunciation(userId, referenceText, audioBase64, mimeType)`：

- 调 `transcribeAudio`；
- 捕获错误：只有 `SPEECH_LIMIT` 重新抛出；其它（未配置/暂时失败/音频问题）返回 fallback `{transcript:'', score:0, passed:false, feedback: 未配置或暂时不可用提示}`；
- 成功：`score = computeSpeechScore(reference, transcript)`；`passed = score >= passThreshold()`；
- 反馈：通过/未通过默认文案；`transcript` 为空时改为靠近麦克风提示。

---

## 4. 聊天词汇匹配（`vocab-match.service.ts`）

- `getBookWordMap(bookCode)`：取词书词条，按小写拼写建 Map，同一拼写只保留首次出现的 `{wordId, word}`；
- `matchBookWords(text, wordMap)`：
  - 空文本或空 Map 返回 `[]`；
  - 按 `wordMap` 的 key 长度降序排列（长词优先）；
  - 每个 key 对小写文本构造 `new RegExp('\\b' + escapeRegex(key) + '\\b', 'i')` 做整词匹配（避免子串/长词截断；但 `\b` 对连字符/撇号等非单词边界的拼写行为沿用 JS 正则语义）；
  - 按 `wordId` 去重，返回匹配列表；
- `recordChatVocabulary(userId, bookCode, userText, aiText)`：
  - 无 bookCode 返回 `[]`；
  - 用户文本匹配到的词调用 `practice(userId, {wordId, type:'speaking', isCorrect:true})` 并返回 `type:'speaking'`；
  - 仅 AI 文本匹配到且用户未匹配的词调用 `practice(..., type:'listening', isCorrect:true)` 返回 `type:'listening'`；
  - 会真实写入 FSRS 与每日聚合（走 `training.service.practice` 的新词/Review 规则）。

---

## 5. 内容展示辅助算法（前端/纯工具）

### 5.1 音标与音节

- `appx/utils/phonetic.ts` `formatPhonetics(word)`：英美都有时相同显示 `英/美 {uk}`，不同显示 `英 {uk} · 美 {us}`；只有一侧标 `英` 或 `美`；都没有返回通用 `phonetic`；`hasPhonetics` 判断结果非空。
- `appx/utils/syllables.ts`：
  - 颜色循环 `SYLLABLE_COLORS`（6 色）`syllableColor(i)=colors[i % length]`；
  - `splitWordSyllables(display, syllableSpelling)`：源串含 `·` 用 `·` 分段，否则用 `-`；每段只数字母数字个数 `counts`；若分段数≤1、或显示词字母数字总数与 counts 总和不一致，回退 `[text]`；否则按 counts 在 display 原字符串上切块：字母数字计入当前音节，非字母数字若当前块为空（分隔符在音节前）跟随当前块，否则留给下一块；剩余尾部作为最后一段；结果≤1 段返回整词；
  - `parseSyllablePhonetics(raw, count)`：按 `·` 或 `-` 分段 trim，非空段数恰好等于 count 才返回，否则 `[]`；
  - `syllableDisplayText(part, index)`：仅首音节首字母大写；
  - `syllableHighlightClass(index, activeIndex)`：active<0 → `is-all`；等于 → `is-on`；其余 `is-dim`。
- `appx/utils/headword.ts` `displayHeadword(word)`：优先 `display`（服务端注册表生成的 May/Monday/YouTube），空则回退 `word`。

### 5.2 词图（Atlas）定位与尺寸

`appx/utils/wordAtlas.ts`：

- `normalizeAtlasKey(word)`：NFD 分解、去组合音素（`[̀-ͯ]`）、小写、trim、非字母数字连续替换为 `-`、去首尾 `-`；
- `resolveAtlasIdSync(word, map, senseKey)`：
  1. 有 senseKey 时，按 `[lower, key, compact(key 去 '-')]` 顺序查 `base#senseKey`；
  2. 再按 `[lower, key, compact]` 查普通 key；
  3. 先找到先返回，否则 null；
- `pickAtlasSize(cssPx, pixelRatio)`：无效/≤0 返回默认 256；`ratio = pixelRatio>0 ? pixelRatio : getDevicePixelRatio()`；`needed = cssPx * ratio`；按 `[64,128,256,512]` 返回第一个 `>= needed` 的档位，超过 512 返回 512；
- `atlasImagePath(id,size) = atlas/{size}/{id}.webp`；`displayAtlasUrl` 在小程序用 `uni.downloadFile` 下载到本地临时路径并缓存；
- `appx/typing-engine/visible-word-typing.ts` 的输入归一/比较见 `05-typing.md` §3.3；
- `appx/typing-engine/normalize-word.ts`：听写比较前对单个全角/弯引号字符做一一替换映射。

### 5.3 认读选项与练习流程

- `appx/utils/quiz-options.ts`：
  - `buildWordOptions(current, pool, count=4)`：pool 去当前词后洗牌取到 count（含正确项），整体再洗牌，返回 `{id,label:word}`；若 pool 数量不足 count 则全取；
  - `buildMeaningOptions(current, pool, count=4)`：正确释义为 `current.meaning.trim()`，空则返回 `[]`；干扰释义去重（小写比较）且排除空；不足时用 `（干扰项N）` 占位，直到 count；最后整体洗牌；
  - `buildUniqueMeanings(correctMeaning, candidates, count=4)`：去重取 count-1 个干扰释义，不足补 `（干扰项N）`，与正确释义一起洗牌；返回释义字符串数组。
- `appx/utils/recognition-session.ts`：
  - `shuffleIndexOrder(length, random)`：0..len-1 Fisher–Yates；
  - `recognitionProgressPct(phase, wordCount, studyIndex, quizIndex, answered)`：`total=max(1, wordCount*2)`；study 阶段 `round(studyIndex/total*100)`；quiz/review 阶段 `round((wordCount+quizIndex+(answered?1:0))/total*100)`；setup/done 100；
  - `recognitionOptionClass(index, wrongIndexes, answered, options, currentWordId)`：选中过的错误项保持 `wrong`；已作答后 id 等于当前词 id 的选项 `correct`；
  - `recognitionExampleList(word)`：优先 `exampleItems` 中 `en.trim()` 非空的项；否则若有 `examples` 且长度>0，过滤 en 非空并映射 `{en}`；否则取 `example` 非空单条；都无返回 `[]`；
  - `recognitionReviewMeta(word)`：依次拼接 senseLabel、`CEFR ${cefr}`、topics join ' / '、contentType；
  - `buildRecognitionRoundRows(words, scoreById, roundCorrect, newIds)`：isNew 看 `newIds` 集合，correct 看 `roundCorrect[word.id]===true`，分数取快照或 0；
  - `parseRecognitionQuery(query)`：unit trim；count 正数则 `min(100, floor)` 否则 null；unitNo 正数 floor 否则 0；autoStart = unit 非空且 auto 为 `1|true`；label/navTitle 同拼读约定（无 unit → 认读练习）；
  - `syllableCueIndex(currentMs, cueStarts, lastEndMs, syllableCount)`：`current > lastEndMs` 返回 -1（停止高亮）；否则按 `currentMs + 30 >= cueStarts[i]` 顺序推进 index（30ms 延迟容差），最后 `min(index, max(0, syllableCount-1))`。
- `appx/utils/round-report.ts`：`averageScore(rows,key)` 对行数组取 `key`（`score` 或 `todayScore`）算术平均并四舍五入，空数组 0；`scoreSnapshotsById` 把 `{wordId,score,todayScore}[]` 变 Map；`buildRoundReportRow(word, snapshot, correct, isNew)` 用 `displayHeadword`，分数缺省 0。

---

## 6. 单测与审计结论

- `daily-study.service.test.ts`（新增）：预创建零行补 streak、遗留零 streak 修复、已有正 streak 幂等、首次建行按昨天/无历史计算。
- `graph-logic.test.ts`：状态映射、WordRow 归一、MapWord 今日分门控、摘要覆盖率、分数平均口径、体裁/主题统计、最弱主题阈值与乱序输入（新增）。
- `speech.service.test.ts`：归一化、完全匹配高分、部分重叠、空转写、例句容错、阈值非法/越界回退（新增）。
- `vocab-match.test.ts`：整词大小写不敏感、不匹配子串、去重、空文本。
- `appx/tests/*`：音标、音节、词图尺寸、选项去重、认读流程/进度/例句/回顾元信息、成绩单平均分等。

本次修复记录：每日学习 `streak` 补算、`pickWeakestTopics` 自带排序、口语阈值 `NaN` 兜底；其余统计/展示算法与文档一致，未发现需改动错误。
