# 单词掌握分（Word Score）

单词掌握分是给用户看的「这个词我掌握到什么程度」，与 FSRS 完全分工：

- **FSRS** 决定「什么时候复习」，存 `due / stability / difficulty / retrievability`；
- **掌握分** 决定「现在掌握得多好」，存 0–99 的 `score`，按天结算一次；
- **今日分** 记录「今天练得怎么样」，存 0–100 的 `daily_score`，隔天自动清零。

一句话：调度看 FSRS，理解看分数。分数不参与 FSRS 的间隔计算。

> 详细设计、边界条件、数据流与审计结论见 [`doc/algorithms/03-word-score.md`](algorithms/03-word-score.md)；本文保留快速规则说明。

## 终身掌握分（0–99）

每个 `learner × word × skill` 独立维护 `score / score_successes / wrong_streak / wrong_streak_high`。
拼读按模式（`follow / self / recall / dictation`）分别维护。

### 答对

| 条件 | 规则 |
| --- | --- |
| 从未成功过（`score_successes = 0`） | 直接建立 **60** 基础分 |
| `score < 80` | `+10` |
| `80 ≤ score < 85` | `+5` |
| `score ≥ 85` | `+1`，上限 **99** |
| 改对（Hard，当天有错但最后改对） | 增益减半（向上取整）；`score ≥ 90` 时不再加分；**首次成功仍直接建立 60** |

任何一次成功都会把 `wrong_streak` 清零。与 60 基础分对应的答对轨迹：

```text
60 → 70 → 80 → 85 → 86 → … → 99
```

### 答错

单次失败先扣分：`score ≥ 90` 时只扣 5（误触宽容），否则扣 10。

连续失败按「忘记」处理：

- 本轮连错开始时 `score < 90`：连续错 **2 次**判定忘记；
- 本轮连错开始时 `score ≥ 90`：连续错 **3 次**判定忘记；
- 判定忘记时，若分数仍高于 60，强制拉到 **60**；若已低于 60，继续按 −10 下降；
- 判定忘记后继续错：`60 → 50 → 40 → …`，下限 0。

示例：`92 → 87 → 77 → 60 → 50 → 40`（高分段连错 3 次）；
`75 → 65 → 60 → 50`（低分段连错 2 次）。

### 标签

| 分数 | 标签 |
| --- | --- |
| 90–99 | 掌握 |
| 80–89 | 熟练 |
| 70–79 | 熟悉 |
| 60–69 | 了解 |
| 0–59 | 生疏 |

## 技能传导与综合分

认读和拼写是两条证据链，方向性明确：**拼读可以带动认读，认读不能带动拼读**。

拼读综合分按模式难度加权后取最大：

```text
typingScore = max(
  recall,
  dictation,
  round(self × 0.7),
  round(follow × 0.3)
)
```

拼读推算认读时封顶 85（照顾喜欢键盘练习的学习者）：

```text
recognizeEff = max(reading, listening, round(typingScore / 99 × 85))
writeScore   = max(writing, typingScore)
```

综合分固定按权重合成，没练过的一项按 0：

```text
overall = round(writeScore × 0.6 + recognizeEff × 0.4)
```

所以答对只会加分，只练认读最高约 40 分。今日分的合成用同一规则。拼读满分也只能把「拼读推算的认读」推到 85，不会直接推出 90+ 的「认读掌握」。

## 今日分（0–100）

`daily_word_review.daily_score`，按次更新：

- 当天第一次答对：`+60`；
- 之后每次答对：`+10`；
- 每次答错：`−10`；
- 范围 0–100；日期变化自然归零。

今日分只用于即时反馈，不参与终身分和 FSRS。

## 结算流程

1. 每次作答：`recordDailyReviewAttemptInTx` 更新当日聚合和 `daily_score`，并刷新该词的 `WordScore` 缓存（今日分实时可见）。
2. 会话完成 / 拼读一轮结束 / 智能队列加载：`settleDailyReviewsInTx` 先结算 FSRS，再按 `score_settled_at IS NULL` 的每日行结算终身分，每个 `word × skill × date` 只记一次。
3. 判定规则：当天最后一次没对 → Again；一次全对 → Good；有错但最后改对 → Hard。
4. 今天第一次错、尚未补救的行留到当天补救；隔天按 Again 结算。快速筛选因为已经按 Good/Hard/Again 落过一次 FSRS，会在筛选事务里立即落分并标记 `score_settled_at`。
5. 结算后刷新 `zy_usr_word_score`：综合分、认读分、拼写分、拼读分、今日分。

分数每天最多结算一次；今日分可以按次变化。换书、换课程、换轮次都不会重置分数。

## 数据模型

| 表/字段 | 作用 |
| --- | --- |
| `zy_usr_vocabulary_stat.score` | 词×技能的终身分 |
| `zy_usr_vocabulary_stat.score_successes` | 历史成功次数（第一次成功建立 60） |
| `zy_usr_vocabulary_stat.wrong_streak` | 连续失败次数 |
| `zy_usr_vocabulary_stat.wrong_streak_high` | 本轮连错是否从 90+ 开始（决定 2 次还是 3 次判定忘记） |
| `zy_usr_typing_mode_stat.*` | 同上，按拼读模式分别记录 |
| `zy_log_daily_word_review.daily_score` | 当天实时分 |
| `zy_log_daily_word_review.score_settled_at` | 终身分已结算时间 |
| `zy_usr_word_score` | 词级缓存：综合分、认读、拼写、拼读、今日分、是否练过 |

## 学生总览

`GET /api/vocab/scores?limit=50&offset=0&search=...`

返回：

```json
{
  "summary": {
    "totalScore": 72,
    "todayScore": 81,
    "practicedWords": 320,
    "todayWords": 25,
    "masteredWords": 12,
    "bands": { "mastered": 12, "proficient": 40, "familiar": 90, "understanding": 120, "weak": 58 }
  },
  "words": [
    {
      "wordId": "…",
      "word": "apple",
      "meaning": "苹果",
      "score": 86,
      "label": "熟练",
      "recognizeScore": 90,
      "writeScore": 83,
      "typingScore": 84,
      "todayScore": 70,
      "practiced": true
    }
  ],
  "pagination": { "total": 320, "limit": 50, "offset": 0 }
}
```

- `summary.totalScore`（知语分）= 所有已学单词综合分的**总和**（`getWordScoreSummary` 对 `WordScore.practiced=true` 的 `score` 求和）；每日轨迹的 `zhiyuScore` 与学习历史的 `practiceScore` 也是求和口径；
- `summary.todayScore` = 今天有练习的单词今日分的**总和**（`todayDate === 当天` 的 `todayScore` 求和）；
- 图谱接口的 `scoreSummary` 使用**平均值**口径（`graph-logic.buildScoreSummary`：已学词综合分平均、今天练过词今日分平均），与知语分是两种展示口径，不要混用；
- 总计分随每日结算更新；今日分随作答更新。

## 历史数据回填

```bash
cd server
npm run backfill:word-scores            # 所有学习者
npm run backfill:word-scores -- --learner <learnerId>
```

逻辑：

1. 按日期回放 `daily_word_review`（最准确）；
2. 没有每日聚合的旧统计，用 `practice_count / correct_count` 构造「对错交替」的保守基线；
3. 写回 stat 的 `score / score_successes / wrong_streak / wrong_streak_high`；
4. 标记已回放行的 `score_settled_at`，重建 `zy_usr_word_score`。

脚本可重复执行。

## 代码位置

- 纯规则：`server/src/services/word-score.ts`（含单测）
- 结算与缓存：`server/src/services/word-score.service.ts`
- 日聚合接入：`server/src/services/daily-review.service.ts`
- 快速筛选接入：`server/src/services/screen.service.ts`
- 图鉴/词表读取：`server/src/services/graph.service.ts`
- 回填脚本：`server/scripts/backfill-word-scores.ts`
- 快照/列表映射：`server/src/services/word-score-logic.ts`
- 前端：`appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`
