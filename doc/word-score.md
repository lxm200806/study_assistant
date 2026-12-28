# 单词掌握分（Word Score）

单词掌握分表示「这个词记得多牢」，和复习算法用同一份记忆数据：

- **FSRS** 决定「什么时候复习」，存 `due / stability / difficulty / retrievability`；
- **掌握分** 总分满分 100 = 认读分（最高 90）+ 拼写加分（最高 10），各项按 FSRS 稳定期（能记多久）换算，按天结算一次；
- **今日分** 记录「今天练得怎么样」，存 0–100 的 `daily_score`，隔天自动清零。

分数不参与 FSRS 的间隔计算。知语列表里圆环中间的数字是掌握分（只在答题时变化），圆环本身是电量（随时间往下掉，到期整圈变红，显示「该复习了」）。
> 详细设计、边界条件、数据流与审计结论见 [`doc/algorithms/03-word-score.md`](algorithms/03-word-score.md)；本文保留快速规则说明。

## 各项掌握分（认读最高 90，拼写最高 99）

每个 `learner × word × skill` 独立维护 `score / score_successes / wrong_streak`。
拼读按模式（`follow / self / recall / dictation`）分别维护。

### 换算

`分数 = 60 + 19 × log10(稳定期天数 / 2.3)`，约 1 周 70、1 个月 80、3 个月 90。

### 答对

- 从未成功过：直接 **60**（先错后对也是 60）；
- 之后按换算值给分，**一天最多涨 10**；答对不会降分。

每次都按期复习：第 1 天 60、第 2 天 70、第 8 天 80、第 37 天 90（掌握）。认读到 90 封顶，拼写类继续到 99。

### 答错

扣 10；**连续错 2 次**且仍高于 60 的拉回 60，之后继续每次 −10，下限 0。错一次再对一次不会立刻回到原分，要等稳定期重新长上来。

当天答错又改对按「改对」结算，不扣分（分数涨幅由稳定期决定）。闪记答错和其他题型同样处理。
### 标签

| 分数 | 标签 |
| --- | --- |
| 90–100 | 掌握 |
| 80–89 | 熟练 |
| 70–79 | 熟悉 |
| 60–69 | 了解 |
| 0–59 | 生疏 |

## 总分

```text
认读 = min(90, max(reading, listening, 跟写拼对过 ? 40 : 0))
拼写 = max(writing, recall, dictation, round(self × 0.7), round(follow × 0.3))
总分 = 认读 + round(拼写 / 99 × 10)
```

认得熟就算掌握，会写是加分。第一次认对 60，第一次默写对 66，认读和拼写都练熟 100。

### 拼写带动认读

- 默写、听写、闪记拼对，结算时同时记一次认读答对：认读分上涨，认读的复习时间一起往后排。
- 认读当天练过的，以认读自己的结果为准；一个词的认读一天只涨一次（最多 10）。
- 跟写是照着打，认读最多带到 40，也不安排认读复习。
- 拼错只影响拼写加分，不扣认读分。
- 当天先跟写、后默写，默写照常记分。

### 电量

认读和拼写各取最近一次复习的技能：`电量 = 剩余天数 / 本轮间隔天数`，到期、刚答错为 0。取较早到期的一项，和「N 天后再见」一致。

### 以后的新玩法

登记两件事：练认读还是拼写，是正式练习还是游戏。正式练习能练到上限；游戏认读最多带到 80，答错不扣分、只标成该复习（尚未实现，加第一个游戏时做）。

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
5. 结算后刷新 `zy_usr_word_score`：总分、认读分、拼写分、拼读分、今日分。

分数每天最多结算一次；今日分可以按次变化。换书、换课程、换轮次都不会重置分数。

## 数据模型

| 表/字段 | 作用 |
| --- | --- |
| `zy_usr_vocabulary_stat.score` | 词×技能的终身分 |
| `zy_usr_vocabulary_stat.score_successes` | 历史成功次数（第一次成功建立 60） |
| `zy_usr_vocabulary_stat.wrong_streak` | 连续失败次数 |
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
      "score": 88,
      "label": "熟练",
      "recognizeScore": 80,
      "writeScore": 80,
      "typingScore": 80,
      "todayScore": 70,
      "practiced": true,
      "dueInDays": 7,
      "recognizeDueInDays": 7,
      "writeDueInDays": 29,
      "charge": 70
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

线上不需要执行任何命令：学员接口启动、就绪之后会在后台回填一次（`word-score-backfill.ts`）。

- 打分规则改动时换 `WORD_SCORE_RULE_VERSION` 的值，下次启动就会重新回填；跑过的版本记在 `zy_sys_setting` 的 `word_score.backfill_version`，重启不重跑。
- 按单词开 `Serializable` 事务，学生可以照常练习；撞上时回填重读重算，不会盖掉新的作答。
- 进度看容器日志的 `[word-score]`；有失败的词时不记版本，下次启动重试，`/ready` 的 `errors` 里也会列出。
- 管理接口容器不执行。

本地排查时可以手工重跑：

```bash
cd server
npm run backfill:word-scores            # 所有学习者
npm run backfill:word-scores -- --learner <learnerId>
```

逻辑：

1. 按日期回放 `daily_word_review`，同时重放 FSRS 得到当时的稳定期（最准确）；
2. 没有每日聚合的旧统计，用 `practice_count / correct_count` 构造「对错交替」的保守基线；
3. 写回 stat 的 `score / score_successes / wrong_streak`；只靠拼写认得的词补建认读记录；
4. 标记已回放行的 `score_settled_at`，重建 `zy_usr_word_score`。

可重复执行。

## 代码位置

- 纯规则：`server/src/services/word-score.ts`（含单测）
- 结算与缓存：`server/src/services/word-score.service.ts`
- 日聚合接入：`server/src/services/daily-review.service.ts`
- 快速筛选接入：`server/src/services/screen.service.ts`
- 图鉴/词表读取：`server/src/services/graph.service.ts`
- 历史回填：`server/src/services/word-score-backfill.ts`（手工入口 `server/scripts/backfill-word-scores.ts`）
- 快照/列表映射：`server/src/services/word-score-logic.ts`
- 前端：`appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`
