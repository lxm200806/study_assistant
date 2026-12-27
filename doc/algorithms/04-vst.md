# 词汇量测试（VST）算法设计

VST 是英语词汇量摸底测试，支持 `listening | reading` 两种呈现、`classic | cat` 两种流程。它不参与 FSRS 复习；测试结果只写 `TrainingRecord(type='vst')` 与 `VocabularyStat(type='vst')` 轻量记录，避免污染覆盖率、周报等按 `WORD_TYPES` 过滤的统计。

代码位置：

- 纯逻辑：`server/src/services/vst-logic.ts`（`vst-logic.test.ts`）
- 服务：`server/src/services/vst.service.ts`（`vst.service.test.ts`）
- 抽样池：`server/src/data/vocabulary/vst-pool.ts`
- 前端报告辅助：`appx/utils/vst-report.ts`（`appx/tests/vst.test.ts`）

---

## 1. 抽样池（`vst-pool.ts`）

数据源：`server/data/runtime/english/enrichment/[a-z_].json`（运行时 enrichment 分片，进程内缓存 `loadVstPool`）。

入池规则（`buildVstPool(dir)`）：

1. 只读取文件名匹配 `^[a-z_]\.json$` 的分片，JSON 解析失败跳过；
2. 词条的 `freq.band`：
   - 整数 `1..5` → 对应频率带（1 最高频 ≤1,000 … 5 最低频 >10,000）；
   - `'unranked'` → band 5；
   - 其它（缺 freq、`'phrase'` 等）→ 不入池（只测单词）；
3. `meaningZh` 必须非空（trim 后非空），否则不入池；
4. 词性粗类 `posClassesOf(entry.pos)`：
   - 归一：trim、小写、去尾部句点、去空白；
   - `n/noun → n`；`v/vt/vi/verb/aux/v.aux → v`；`adj/a/adjective → adj`；`adv/adverb → adv`；其余→`other`；
   - 去重保持顺序；空 → `['other']`（保证干扰项总能按词性分层匹配）；
5. `audio = entry.pronunciation.wordAudio || entry.audio.us || null`；
6. 每带按 `word` 字典序排序，`bandSizes[band] = words[band].length`（估分分母）。

---

## 2. 纯逻辑（`vst-logic.ts`）

### 2.1 常量

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `VST_BANDS` | `[1,2,3,4,5]` | 频率带 |
| `VST_OPTION_COUNT` | 4 | 每题选项数 |
| `VST_CLASSIC_PER_BAND` | 8 | classic 每带题数 |
| `VST_CLASSIC_QUESTIONS` | 40 | classic 总题数（8×5） |
| `VST_CAT_START_BAND` | 3 | CAT 起始带 |
| `VST_CAT_MAX_QUESTIONS` | 30 | CAT 最大题数 |
| `VST_CAT_WRONG_STOP` | 2 | CAT 连错停止阈值 |

### 2.2 洗牌与干扰项

- `shuffled(items, rnd)`：Fisher–Yates，不修改原数组；`rnd` 可注入（生产 `Math.random`，测试 seeded RNG）。
- `pickDistractors(pool, band, target, count, rnd)`：
  - 只在**同带**内选；
  - 必须词不同（`usedWords` 初始含 target.word）且中文释义不同（`usedMeanings` 初始含 target.meaningZh，防止重复释义泄题/多正确项）；
  - 两层候选：Tier1 词性类与目标词有交集（`w.posClasses.some(c => target.posClasses.includes(c))`）；Tier2 同带任意词性兜底；
  - 每层内部先洗牌再按序取，直到凑够 `count`。
- `assembleQuestion(input, distractors, rnd)`：
  - `options = shuffled([target.meaningZh, ...distractors.map(d=>d.meaningZh)], rnd)`；
  - `correctOption = options.indexOf(target.meaningZh)`；
  - 题目对象存 `meaningZh, options, correctOption, audio, wordId` 等。

### 2.3 客户端视图与防泄题

- `toQuestionView(q)`：只返回 `index, band, word, wordId, options, audio`，**剔除 `correctOption` 与 `meaningZh`**；作答中的会话接口只下发这个视图，客户端无法直接对照选项挑答案。
- `toRevealedQuestionView(q)`：在 view 基础上补 `meaningZh`，只用于已完成报告会话的错题列表。
- 作答响应才由 `recordVstAnswer` 返回 `correctOption` 与 `correctMeaning`（正确中文释义）用于即时反馈。

### 2.4 CAT 升降带

```text
nextCatBand(band, isCorrect):
  next = isCorrect ? band + 1 : band - 1
  return clamp(next, 1, 5)
```

### 2.5 分带估分雷达 `estimateRadar(pool, answers)`

输入每道已答题 `{ band, isCorrect }`，输出 `{ score, bands: VstBandStat[] }`。

对每个 `band ∈ 1..5`：

```text
size = pool.bandSizes[band]
asked, correct = 该带已答题数/答对数

if asked > 0:
  acc = (correct + 0.5) / (asked + 1)          // Laplace 平滑
else if minAsked != null && band < minAsked:
  acc = 1                                       // 单调性假设：已答最低带以下的更易带默认会
else:
  acc = 0                                       // 高于已答最高带/未答带不给分

acc = round(acc * 10000) / 10000                // 4 位小数
contribution = round(size * acc)
score = Σ contribution（5 个带）
```

其中 `askedBands = VST_BANDS.filter(asked>0)`，`minAsked = askedBands[0]`（若至少答过一题）。

设计说明/边界：

- Laplace 平滑把 `8/8` 压到 `8.5/9 ≈ 0.9444`，避免全对就 100% 估计整个频率带；
- CAT 的已答带集合是连续区间（每次 ±1 移动，无跳带）；未答但低于 `minAsked` 的带按全对估计，高于最高已答带按 0 估计；
- 如果 CAT 以 2 连错在低带结束（如 band3 错→band2 错，minAsked=2），band1 会按 1.0 计；这体现「难的都错但更容易带假定会」的单调性假设，是 v1 估分模型；
- 未答带在 classic 正常完成时不存在（每带都答 8 题）；本次修复 classic 提前结束后，classic 必然答满 40 题，雷达 5 个带都有 asked=8；
- `radar.score` 是整数词汇量估计（各带贡献四舍五入后求和）。

### 2.6 本次修复：classic 连错提前结束

`recordVstAnswer` 原代码：

```ts
const finished = wrongStreak >= VST_CAT_WRONG_STOP || answeredCount >= maxQuestions
```

错误地把 CAT 的「连错 2 题停止」应用到了 classic：classic 是固定 40 题卷（每带 8 题），前两题连错会提前结束，无法得到完整雷达。修复为：

```ts
const finished =
  (session.flow === 'cat' && wrongStreak >= VST_CAT_WRONG_STOP) ||
  answeredCount >= maxQuestions
```

回归单测 `vst.service.test.ts`「classic 前两题连错也不提前结束，仍答满 40 题（连错停只属于 CAT）」验证：第 2 题错后 `finished=false`、`wrongStreak=2`、`currentBand=0`、`nextQuestion=null`、`score=null`、会话仍 active；答满 40 题后 finished，band1 correct=6、其余带 correct=8、每带 asked=8。

---

## 3. 服务流程（`vst.service.ts`）

### 3.1 开始会话 `startVstSession(learnerId, dto, rnd)`

1. 读取池；`usedWords = Set`；`questions = []`。
2. `flow === 'classic'`：
   - 依次对 `VST_BANDS`（1→2→3→4→5）调用 `drawQuestionsForBand(pool, band, 8, questions.length, usedWords, rnd)`；
   - `drawQuestionsForBand`：把该带 `pool.words[band]` 洗牌，按批大小 20 切片；每批用 `resolveWordIds(batch)` 批量查库拿 `Vocabulary.wordId`（按 `word` 匹配，`senseKey asc` 取第一条，默认义项 `''` 优先）；解析失败的词跳过，成功则加入 `usedWords` 并 `buildQuestionFrom`（选 3 个干扰项 + 组装选项洗牌）；
   - 不足 8 题抛 `VstDrawError`。
3. `flow === 'cat'`：只调用 `drawQuestion(pool, 3, 0, usedWords, rnd)` 抽第 0 题（band3）；
   - `drawQuestion`：把该带未使用词洗牌，最多尝试前 `DRAW_CANDIDATE_LIMIT=30` 个候选，逐个 `resolveWordIds([word])`（单批查库）成功即用；无可用词/全部 id 解析失败抛 `VstDrawError`。
4. **同一学习者保留一个进行中会话**：把该学习者所有 `status='active'` 的旧会话标为 `abandoned`。
5. 创建 `VstSession`：
   - `mode`, `flow`, `status='active'`
   - `total = classic ? 40 : 30`
   - `currentBand = cat ? 3 : 0`
   - `wrongStreak=0`, `answeredCount=0`, `questions`, `answers=[]`, `score=0`
   - `radar = estimateRadar(pool, [])`

### 3.2 作答 `recordVstAnswer(learnerId, sessionId, dto, rnd)`

参数校验（失败抛 `VstAnswerConflictError` 409 / `VstSessionNotFoundError` 404 / `VstDrawError`）：

1. 会话必须属于该 learner，且 `status==='active'`；
2. `dto.index === session.answeredCount`（顺序作答）；
3. 取 `questions[answeredCount]` 存在；
4. `optionIndex` 在 `[0, options.length)`。

判分与推进：

```text
isCorrect = dto.optionIndex === question.correctOption
answers += { index, word, wordId, band, optionIndex, correctOption, isCorrect }
answeredCount = session.answeredCount + 1
wrongStreak = isCorrect ? 0 : session.wrongStreak + 1
maxQuestions = flow === 'cat' ? 30 : 40
finished = (flow === 'cat' && wrongStreak >= 2) || answeredCount >= maxQuestions
nextBand = flow === 'cat' ? nextCatBand(question.band, isCorrect) : null
currentBand = nextBand ?? session.currentBand        // classic 恒为原值 0
radar = estimateRadar(pool, 已答题映射)
status = finished ? 'completed' : 'active'
```

- CAT 未结束时就地抽下一题：`usedWords = 已存在题目 words`，`drawQuestion(pool, nextBand, questions.length, usedWords, rnd)` 并追加到 `questions`（先于事务抽题，事务乐观锁冲突时丢弃，无副作用）。
- CAT 已结束（连错 2 或答满 30）时 `nextQuestion=null`，不再抽题。
- `finishedAt = finished ? new Date() : null`。

事务写入（Serializable 由 Prisma 事务承担）：

```text
updateMany VstSession where {
  id, learnerId, status:'active', answeredCount: session.answeredCount
} set {
  status, answeredCount, questions, answers,
  currentBand, wrongStreak, score: radar.score, radar,
  finishedAt? 
}
```

- 乐观锁未认领（`count===0`）→ 抛 409「答题进度已变化，请刷新重试」，防止并发/重试双记；
- 写 `TrainingRecord(learnerId, wordId, type='vst', isCorrect)`；
- upsert `VocabularyStat(learnerId, wordId, type='vst')`：`practiceCount` +1，答对 `correctCount` +1，`lastPractice=now`（无 FSRS 字段）。

响应 `VstAnswerResult`：`index, word, band, isCorrect, optionIndex, correctOption, correctMeaning, answeredCount, total, currentBand, wrongStreak, finished, nextQuestion, score, radar`。其中 `score/radar` 只在 `finished=true` 时返回非空，否则 null；`nextQuestion` 只在 CAT 未结束时非空。

### 3.3 查询/续测/历史/放弃

- `getVstSession(learnerId, sessionId)`：按 id+learner 查，不存在抛 404；解析 JSON 字段 `questions/answers` 与 `radar`（非法结构归一为 `{score:0,bands:[]}`，status 非 completed/abandoned 归一 active）。
- `getActiveVstSession(learnerId)`：服务端兜底查该 learner 最近更新的 active 会话（不依赖本地缓存），用于测试中途退出后「继续上次测试」，无需重新开始。
- `listVstSessions(learnerId, {status?, limit?})`：`limit` 截到 1..50（默认 20），按 `createdAt desc`；只 select 摘要字段并聚合 `answers` 算 `correctCount`；返回 `{total, items}`。
- `abandonVstSession(learnerId, sessionId)`：completed → 409「会话已结束」；active → 更新为 `abandoned` 再查回；其他（已放弃）直接返回。
- 开始新会话会自动把旧 active 标 abandoned（等价于重新选择模式/出题方式时重置）。

### 3.4 前端报告辅助（`appx/utils/vst-report.ts`）

- `buildBandRows(radar)`：radar 为空返回 `[]`；按 band 升序，`accPct = round(acc*100)`，条形宽度 `pct = round(contribution / maxContribution * 100)`（全 0 时 0）；
- `buildWrongRows(answers, questions)`：只保留 `isCorrect=false`，按 `index` 从 `toRevealedQuestionView` 的题目列表找回 `meaningZh`（缺失给空串），输出去重后的错题 `{index, word, meaning, band}`；
- `optionClassFor(...)`：未答→空；已答正确项 `correct` 优先，选错的项 `wrong`；
- `progressPct(done,total)`：`total<=0` 返回 0，否则 `clamp(round(done/total*100),0,100)`；
- `formatVstTime`：本地时间 `MM-DD HH:mm`，空/非法返回空串。

`appx/tests/vst.test.ts` 覆盖上述报告辅助与 `vstAPI` 调用封装。

---

## 4. 单测覆盖与审计结论

- `vst-logic.test.ts`：洗牌确定性/不改原数组、干扰项同带+词/义唯一+同词性优先+不足回退、选项 4 个唯一且正确项定位、view 防泄题、CAT 升降带封顶/保底、空答案雷达 0、classic 全对/全错 Laplace 值、CAT 停带单调性插值。
- `vst.service.test.ts`：classic 抽满 40、CAT 首题 band3、id 解析失败顺延、查回/越权、CAT 答对升带与落库、CAT 两连错停止、classic 答满 40、**classic 前两题连错不提前结束（新增）**、已结束 409、index/option 非法、乐观锁冲突、列表/历史/放弃逻辑。
- 审计结论：除 classic 连错停止条件外，未发现估分公式、干扰项去重、防泄题或乐观锁逻辑错误。
