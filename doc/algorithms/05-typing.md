# 拼读（键盘练习）算法设计

拼读是独立于认读四技能（listening/speaking/reading/writing）的键盘练习：词级调度存在 `zy_usr_typing_mode_stat`（模式 `follow | self | recall | dictation`），文章句子调度存在 `zy_usr_article_sentence_card`，**不使用** `VocabularyStat.writing`；只有 `recall`/`dictation` 会把同一份调度镜像到 `VocabularyStat(type='writing')` 供认读/词表展示。

代码位置：

- 服务端纯逻辑/队列：`server/src/services/typing-logic.ts`（`typing-logic.test.ts`）
- 服务端流程：`server/src/services/typing.service.ts`、`typing-schedule.ts`、`typing-article.service.ts`
- 前端纯逻辑：`appx/utils/typing-session.ts`、`typing-flow.ts`、`typing.ts`、`typing-char-state.ts`
- 前端键盘引擎：`appx/typing-engine/*`、`appx/components/typing/TypingWordCore.uvue`

---

## 1. 服务端队列与调度

### 1.1 队列来源与取词

`getTypingQueue(learnerId, { bookCode?, source, count, mode, includeMastered?, allBooks? })`：

- `count` 由路由校验 `1..50`（默认 20）；纯函数 `clampCount` 同样限制 1..50。
- `source ∈ smart | wrong | favorite | random`；`mode ∈ follow | self | recall | dictation`（`parseTypingMode` 默认 follow，非法 null）。
- `smart`/`random` 必须有 `bookCode`；有 `bookCode` 时校验词书访问权（`wrong`/`favorite` 可选按书限定，`allBooks` 控制是否跨书）。

#### smart（默认）

1. 取词书全部词 `book.vocabulary`（按 `sortOrder` 升序）；
2. 先 `settleDailyReviews(learnerId, { skill:'typing', wordIds, includeToday:true, settleOnlyFinished:true })` 把已完成日聚合落成 FSRS；
3. 读该词**所有模式**的 `TypingModeStat` 和 `LearnerWordMark`。`mergeModeStats` 合成一份：任一模式练过即算练过；`due`/`recentLapse` 取最近复习的模式，同一时刻取更难的（`follow < self < recall < dictation`）。请求里的 `mode` 不影响哪些词到期；错词本、收藏和到期统计同此规则。再用 `typingCandidateFrom` 建 `QueueCandidate`：
   - `practiced = practiceCount > 0`；
   - `dueMs = due && due <= now ? due.getTime() : null`（未到期 due 不算 due）；
   - `recentLapse` 取 stat 字段；
   - `inWrongBook/favorite/skipMastered` 取标记。
4. 读当天 `DailyWordReview(skill='typing')`，`dayFlags = typingDayFlags(lastCorrect, allowRepeat)`；
5. `eligible = 词书词中 !skipMastered`；
6. `classifyTypingDayRows(dailyRows, dayFlags)` → `mustIds` / `excludedIds`；
7. **补救优先**：`remedialLinks = eligible 中 mustIds 的，按 sortOrder 升序，取前 count 个`；
8. 剩余名额 `remaining = count - remedialLinks.length`；若 >0：
   - `buildTypingSmartCandidates({ eligible, statById, flagById, dayFlags, mustIds, excludedIds, now })`：
     - 过滤掉 must/excluded；
     - `typingCandidateFrom` 后映射为 `SmartQueueCandidate`：
       - `score`：`recentLapse ? 100 : inWrongBook ? 80 : dueMs != null ? 60 : practiced ? 10 : 0`；
       - `isNew = !practiced`；
       - `due = dueMs != null`，并带上 `dueMs`，同分时逾期最久的先出；
       - `weak = recentLapse || dayFlags.get(wordId)?.weak`；
       - `recentWrong = inWrongBook`；
       - `lapses = 0`；
   - 调用共用 `pickSmartQueue(candidates, { count: remaining, dailyNewRemaining: remaining })`（配额/轮次规则见 `02-english-session-selection.md` §3）；
9. `ids = [...remedialIds, ...picked].slice(0, count)`；
10. 批量查 `WordScore(writeScore, practiced)` 拼回 `TypingWord`。

设计边界：

- 拼读 smart 的 `lapses` 恒为 0，所以通用 `leech` 上限在拼读不生效；`recentWrong` 表示「在错词本中」并受通用 20% 配额限制（小样本 `remaining<5` 时 `wrongQuota=0` 且第 2/4 轮跳过 recentWrong，错词本词条不会出现）；
- `weak` 中 `dayFlags.weak` 来自「不熟悉但答对（allowRepeat=true）」的当天记录，`recentLapse` 来自最近一次 FSRS 错误。

#### random

`pickQueueIds(candidates, 'random', count, { random })`：过滤 `skipMastered` 后 Fisher–Yates 洗牌取前 count。

#### wrong / favorite

从 `LearnerWordMark` 查 `inWrongBook=true`（或 `favorite=true`），`updatedAt desc` 排序；映射成 `QueueCandidate` 后 `pickQueueIds(..., source, count, { includeMastered })`：

- `skipMastered=true` 的词默认过滤，除非 `includeMastered=true`；
- `wrong`/`favorite` 结果按 `byOrder`（调用方给的 index 顺序，即 `updatedAt desc` 的序号）稳定排序。

### 1.2 `pickQueueIds` 的 smart 排序（非组卷场景）

当 `source==='smart'` 且直接调用 `pickQueueIds`（测试与旧路径）时：

1. 过滤 `skipMastered`；
2. 分桶：
   - `lapses`：`recentLapse` 为真，按 `byDueThenOrder`（due 升序，空 due 最大，再 sortOrder/id）；
   - `due`：非 recentLapse 且 `dueMs != null`，按 `byDueThenOrder`；
   - `fresh`：`!practiced && !recentLapse && dueMs==null`，按 `seededOrder`（有 `dailySeed` 时按 `stableUnit(seed:id)` 升序，否则 `byOrder`）；
   - `rest`：`practiced && !recentLapse && dueMs==null`，按 `seededOrder`；
3. 按 `[...lapses, ...due, ...fresh, ...rest]` 去重取前 limit。

### 1.3 错词本状态机

`nextWrongBookState(current, isCorrect)`（`WRONG_GRADUATE_STREAK = 3`）：

```text
if !isCorrect:
  return { inWrongBook: true, wrongStreak: 0, graduated: false }

if !current.inWrongBook:
  return { inWrongBook: false, wrongStreak: 0, graduated: false }

wrongStreak = current.wrongStreak + 1
if wrongStreak >= 3:
  return { inWrongBook: false, wrongStreak: 0, graduated: true }
return { inWrongBook: true, wrongStreak, graduated: false }
```

答对连续 3 次自动移出错词本；期间任何一次答错清零连对并留在错词本。`submitTypingAnswer` 用此状态写 `LearnerWordMark`：

- 答错：`wrongSource = 'word'`（保留 favorite/skipMastered）；
- 答对且在错词本：保留原 `wrongSource`（或默认 `'word'`）；
- 移出错词本：`wrongSource=''`、`wrongStreak=0`。

### 1.4 当天去重与自测/默写/听写判定

- `typingDayFlags(lastCorrect, allowRepeat)` 与认读同构：答错 `must`；答对 + allowRepeat `weak`（可再出现）；答对且不 allowRepeat `exclude`。
- `typing.service.submitTypingAnswer`：
  1. `recordDailyReviewAttemptInTx`（skill='typing'，mode，`hadPriorPractice` 取当前模式/其它模式/writing 任一 `practiceCount>0`）；
  2. 错词本状态；
  3. `mode==='self' && !isCorrect` → `dropSpellingScoreInTx`（拼写相关分压到 ≤50，下次回跟写）；
  4. 若 `daily.wasReview || daily.settledAt` → 不推进 FSRS，只返回（当天 Review 词等每日结算；当天已结算如筛选不再改 FSRS）；
  5. 否则 `scheduleCard`（= `processPractice`）：新词每次推进；新模式从其它模式最高 reps 继承（reps 上限 1、Learning 起步、同 §3.6 of FSRS doc）；
  6. `recall`/`dictation` 镜像 FSRS 调度到 `VocabularyStat(type='writing')`（累加 practice/correct）；
  7. 写当天 `DailyWordReview`；Review 词不逐次推进 FSRS，由 `POST /api/typing/reviews/flush` 或轮次结束/智能队列加载调用 `settleDailyReviews` 按当天最终表现结算（规则见 `01-english-fsrs-and-daily-review.md`）。

`self` 自测答错压分只改分数字段，不改变 FSRS；`follow`/`self` 是学习步，`recall`/`dictation` 才计入拼读分（见 `03-word-score.md`）。

### 1.5 文章句子

`typing-article.service.ts`（仅内置 `practice-articles`，用户自建文章已移除）：

- `pairArticleSentences(body, translation)`：英文按 `splitSentences` 拆句；中文按 `splitPieces` 拆；仅当中英句数完全一致时才逐句配对，否则翻译全部留空。
- `planSentenceEdit(existing, next)`：按**精确文本**匹配已有句子卡（即使位置移动也保留 FSRS 进度），未匹配的生成 reset 新卡，未使用的旧卡 retired。
- `ensureSentenceCards` / `writeSentencePlan`：首次/有增删/位置或翻译变化时整组重写（保留卡带原调度字段）。
- `getDueArticleSentences`：只取内置文章、`practiceCount>0` 的句子，按 `sentenceIsDue`（recentLapse 或 due<=now）过滤，排序 due 升序、articleKey、sentenceIndex，取前 count。
- `submitSentenceAnswer(..., linear)`：
  - 线性文章练习（`linear=true`）：不写 due/FSRS，只 `practiceCount+1`、答对 `correctCount+1`、`lastPractice=now`、`recentLapse=!isCorrect`；且不把错词写入错词本（仅返回本句内容词用于提示）；
  - 非线性的句子复习：`scheduleCard(cardInputFrom(current), isCorrect)` 走标准 FSRS；
  - 答错或线性提示时 `markSentenceContentWrong(learnerId, text, persist)`：取 `contentWords`（去停用词），查词库并按拼写映射默认义项，仅把「已知 + 未在错词本」的词加入错词本（`wrongSource='sentence'`，`wrongStreak=0`）；`persist=false` 时只返回 `added` 词形不落库。

### 1.6 历史与速度

- `normalizeTypingSessionInput`：
  - `date` 必须合法 `YYYY-MM-DD`（UTC 校验）；
  - `kind` 必须 `words | article`；
  - `itemCount` 截到 0..200 且必须 >0；
  - `durationMs` 截到 0..2 小时；
  - `typedChars/correctChars` 截到 0..20000；
  - `correctCount` 截到 0..200 且不超过 itemCount。
- `charsPerMinute(correctChars, durationMs)`：`durationMs < 3000` 或 `correctChars <= 0` 返回 0，否则 `round(correctChars / (durationMs / 60000))`。
- `heatLevel(items)`：`<=0→0`，`<5→1`，`<15→2`，`<30→3`，`>=30→4`。
- `aggregateLearnerHistory(learnerId, rows, dates)`：只取本 learner；按 date 累加 itemCount/durationMs/correctChars；返回按日期序列的 `{items, minutes: round(durationMs/60000), charsPerMinute, level}` 与最近最多 20 条 `charsPerMinute>0` 的速度点。
- `recordTypingActivity(learnerId, count)`：count 截到 0..200，调用 `recordDailyStudy(learnerId, safe)` 计入当天新学词数（不区分 words/article）。

---

## 2. 句子/文本处理

- `parseWordTokens(text, limit=400)`：按空白与 `,;，；、` 切分；每 token 去首尾非字母；匹配 `^[a-z][a-z0-9'’-]{0,48}$`（不区分大小写）；转小写，`’`→`'`；去重保序；最多 limit。
- `splitPieces(text, limit=200)`：统一换行；保护 `Mr./Mrs./Ms./Dr./St./Prof.` 缩写避免被句号切开；按换行或「句末标点 `.!?。！？` 后空白」切分；恢复缩写点；trim；最多 limit。
- `splitSentences`：`splitPieces` 后再要求含 `[A-Za-z]`，最多 limit。
- `normalizeTyped`：弯引号→直引号、压缩空白、trim、小写。
- `answersMatch(expected, typed, kind)`：
  - `word`：两边 `normalizeTyped` 后去除非 `[a-z0-9' -]`，要求非空且相等；
  - `sentence`：两边 `normalizeTyped` 后精确相等且期望非空。
- `liveMarks(expected, typed)`：按 Unicode 码点拆字；对 expected 每个位置比较 typed 同位置（大小写不敏感）：无输入 `pending`，相同 `ok`，不同 `bad`；typed 多出的字符追加 `extra`。
- `contentWords(sentence)`：`parseWordTokens(limit 80)` 去掉内置停用词表（冠词/介词/连词/代词/助动词等）。
- `wordsForWrongBook(sentence, known, alreadyWrong)`：`contentWords` 中在 known 且不在 alreadyWrong 的词，去重保序。

前端 `appx/utils/typing.ts` 另有一套展示判分用归一化 `normalizeTypingText`：把弯引号/全角标点（`’‘“” 。，？【】￥！（）》` 等）替换成 ASCII 对应、压缩空白、trim、小写；`isTypingMatch` 两边归一后精确比较；`todayKey` 使用本地时间。两套归一化服务不同位置（服务端提交判分 vs 前端即时判分），不要混用。

---

## 3. 前端拼写流程

### 3.1 关卡由拼写分决定（`typing-session.ts`）

```text
spellModesForScore(score):
  score >= 90 -> ['dictation']
  score >= 80 -> ['recall', 'dictation']
  score >= 60 -> ['self', 'recall', 'dictation']
  else        -> ['follow', 'self', 'recall', 'dictation']
```

- `score` 为 `WordScore.writeScore`（缺省 0），所以 `self` 答错压分到 ≤50 会让下次回到 `follow` 起步；90+ 只需听写一次。
- `buildSpellCards(words, random)`：学习关卡 `follow`/`self` 按词序逐个生成；检测关卡 `recall` 和 `dictation` 分别收集后各自独立洗牌，顺序 = 学习卡（按词序）+ 洗牌 recall + 洗牌 dictation。
- `spellAnswerCorrect(finishedCorrect, typos)`：最终输入正确且中途改错次数 `typos <= 1` 才算对（容错一次，错两次及以上算错）。
- `noteSpellWordResult(prev, mode, correct)`：
  - `recall`/`dictation` 是 graded：同一词多个 graded 关卡全部正确才算最终 `correct=true`（`prev.graded ? prev.correct : true` 与新结果取与）；
  - `follow`/`self` 非 graded：如果已有 graded 结果则保留；否则记录当前结果但不参与最终判定。
- 页面以 `spellAnswerCorrect(payload.correct, payload.typos) && !revealed` 作为单卡结果；默写/听写答错会用 `word.writeScore` 等参数上报后端，影响 FSRS/分数。

### 3.2 页面状态与辅助（`typing-flow.ts`）

- `parseTypingQuery(query)`：
  - 有 `lane=article` 或非空 `article` → 短文入口：`articleId = query.article || DEFAULT_ARTICLE_ID('builtin:pep-g3a-2024-u1')`，`autoStart=false`；
  - 否则 words 入口：`unitCode` trim，`unitCount` 正数则 `min(100, floor)` 否则 20，`unitNo` 正数 floor 否则 0，`unitTitle` trim，`autoStart = unit 非空 && (auto==='1' || auto==='true')`。
- 标签：`typingUnitLabel`（无 unit 空串；unitNo>0 → `第N单元`；否则 unitTitle || `单元拼写`）；`typingNavTitle`（article 或无 unit → `拼写练习`；有 unitNo → `第N单元 · 拼写`；否则 unitTitle || `单元拼写`）。
- 进度 `typingProgressPct(step,total,answered)`：`base=max(1,total)`，`min(100, round((step + (answered?1:0))/base*100))`。
- 遮挡 `typingWordMasked(revealed, screenMode, mode, selfVisible)`：已揭示/屏幕模式优先；follow 不遮；self 由 `selfVisible` 控制；recall/dictation 遮。
- 侧栏样式 `typingRailClass`：dictation 在 `soundEnabled=false` 时 disabled；on 状态 = recall 看 examRecall，dictation 需 sound && examDictation；当前模式加 is-current。
- `removeDictationCards(cards, cardIndex)`：关闭听写/关声音时移除当前（若当前是 dictation）与后续 dictation；`currentRemoved` 告知页面当前卡被移除，页面保持在同 index 并重新 `armSelf`。
- `rebuildCardsForExamToggle`（本次修复）：
  - 保留 `cards.slice(0, cardIndex+1)`（已完成 + 当前卡）；
  - 过滤后续未来卡中已关闭的 recall/dictation；
  - 若本次打开某模式 `enabled`，统计 `done + future` 中已经存在的 `(wordIndex, mode)`，只为「符合 `spellModesForScore(writeScore)` 且尚未出现过该模式」的词追加该模式卡；
  - 修复了旧逻辑「整批补卡导致已完成词重复」和「当前就是该模式时完全不补剩余词」两个问题（`appx/tests/typing-flow.test.ts` 覆盖）。
- `findNextCardForWord(cards, cardIndex, wordIndex)`：后续同词第一张卡索引，无则 -1（用于智豆不足时跳过同词剩余关卡/直接结束）。
- 成绩单 `buildTypingRoundReportRows`：每词一行 `{id, word: displayHeadword, meaning, correct, isNew: (word.writeScore ?? 0) === 0, score, todayScore}`；`isNew` 仅按分组前 `writeScore===0` 判定（若已练但分数被压到 0 也会显示新，当前数据下首次练习后为 60，故基本等价）。

### 3.3 逐字标记与键盘引擎

- `appx/utils/typing-char-state.ts` `buildCharMarks(expected, typed)`：按 `split('')`（UTF-16）逐位比较大小写敏感，只标记 expected 长度内的字符（`correct | wrong | pending`），忽略多输入字符。与 `liveMarks`（码点、大小写不敏感）用途不同：前者用于按值展示，后者用于即时对错比较。
- `appx/typing-engine/visible-word-typing.ts`：
  - `stripDiacritics` NFD 去组合音素；`normalizePracticeInputCharacter` 把全角/中文标点键盘事件映射回目标字符，并允许用 ASCII 输入带音标字母（café 的 é 可输入 e）；
  - `isPracticeCharacterCorrect(input,target,ignoreCase)`：`ignoreCase=false` 精确；`true` 用 `localeCompare(..., {sensitivity:'base', usage:'search'})`（é 与 e 视为相同，大小写不敏感）；
  - `isWholePracticeInputCorrect`：长度相等且所有字符正确。
- `usePracticeWordTyping.ts`：管理输入锁、typo 计数、错误字符展示、自动下一题/重复次数计时器、`Backspace`/空格/听写揭示等；`TypingWordCore.uvue` 传入 `FollowWrite` 设置（ignoreCase true、repeatCount 1、autoNextWord true 等）并按 `typos` 上报完成。
- `normalize-word.ts`：听写比较前的全角标点/弯引号单字符归一化映射。
- 键盘引擎的音效通过 `appx/platform/runtime` 的 `isBrowserH5` 守卫，仅 H5 播放。

---

## 4. 单测与审计结论

单测文件：

- `server/src/services/typing-logic.test.ts`：smart 排序/错词/收藏/随机、跳过已掌握（含 includeMastered）、当天角色、错词本毕业与重置、词表解析、拆句与缩写、答案匹配、liveMarks、mergeLexical、历史聚合/限速/热力、队列摘要、智能候选、会话输入钳制、默认义项选择、句子编辑计划、内容词、句子到期、文章键、打卡解析等。
- `server/src/services/typing-schedule.test.ts`：`scheduleCard` 与 `cardInputFrom`。
- `appx/tests/typing-flow.test.ts`、`typing-session.test.ts`、`typing-char-state.test.ts`、`typing.test.ts`、`zhiyu-a1-test-unit.test.ts`：query 解析/标签/进度/遮挡/开关重排、拼写关卡顺序与结果合并、逐字标记、文本归一化、单元数据。

本次修复：

- `appx/utils/typing-flow.ts` `rebuildCardsForExamToggle` 去重补卡（见 §3.2），并补充 `typing-flow.test.ts` 回归用例；
- 其余逻辑未发现需要修改的明确错误；已知设计边界（拼读 smart 错词本 20% 配额/小样本不出现、`lapses=0` 使 leech 上限不生效、`isNew` 依赖 writeScore===0、句子线性练习不写 FSRS）已在前文与 README 标注。
