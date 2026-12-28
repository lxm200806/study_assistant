# 单词记忆电量（Word Battery）

单词的记忆水平表示成一块「电量」，和复习算法用同一份记忆数据：

- **FSRS** 决定「什么时候复习」，存 `due / stability / difficulty / retrievability`，也决定电量「掉得多快」；
- **峰值电量** 决定「刚复习完能充到多满」（0–100），按天结算一次，存 `stat.score`；
- **电量（展示）** = 峰值 × 剩余保持率，从复习完的满格一路掉到到期见底，圆环中间的数字和绿色弧都是它；
- **今日分** 记录「今天练得怎么样」，存 0–100 的 `daily_score`，隔天自然清零。

电量不参与 FSRS 的间隔计算；多练的收益体现在间隔上（全天全对 ≥3 遍升级 Easy，间隔拉长）。
> 详细设计、边界条件、数据流与审计结论见 [`doc/algorithms/03-word-score.md`](algorithms/03-word-score.md)；本文保留快速规则说明。

## 峰值电量（按天结算一次）

每个 `learner × word × skill` 独立维护 `score / score_successes / wrong_streak`（0–100）。
拼读按模式（`follow / self / recall / dictation`）分别维护。

活动权重：认读/听力/口语/拼写/默写/听写 = 1，闪记 = 0.7，跟打 = 0.3。

### 答对

- 从未成功过：直接到 **60×w**（先错后对也是 60×w）；
- 之后：全程一次对的 `+10~16×w`（当天全对 1 遍 +10、2 遍 +12、3 遍 +14、4 遍以上 +16 封顶）；
- 当天有错但最后改对（Hard）：`+5×w`；
- 答对不降分，封顶 100。

每次都按期复习、每次全对 1 遍：60 → 70 → 80 → 90 → 100。

### 答错

扣 10；**连续错 2 次**且仍高于 60 的拉回 60，之后继续每次 −10，下限 0。当天答错又改对按 Hard 结算（+5×w，不是全程对的 +10~16）。

### 标签（按峰值）

| 分数 | 标签 |
| --- | --- |
| 90–100 | 掌握 |
| 80–89 | 熟练 |
| 70–79 | 熟悉 |
| 60–69 | 了解 |
| 0–59 | 生疏 |

列表里「掌握」筛选的口径是峰值 ≥ 80（熟练及以上）。

## 电量（展示）

```text
电量 = 峰值 × relR，relR = clamp((R − 0.9) / 0.1, 0, 1)
```

R 是 FSRS 遗忘曲线当前保持率：刚复习完 ≈ 1（满格），到期日 ≈ 0.9（见底），逾期继续往下夹 0。掉得快慢 = 忘得快慢：间隔 1 天的词一天掉光，间隔一年的词一年才掉光。到期整圈变红 +「该复习了」（与待复习队列的 `due` 一致）；没练过是灰圈「—」。

## 总分

```text
认读峰值 = max(reading, listening)
拼读综合峰值 = max(recall, dictation, self, follow)  // 各模式峰值在结算时已按活动权重增长，这里不再加权
拼写峰值 = max(writing, 拼读综合峰值)
词级峰值 = round(0.9 × 认读峰值 + 0.1 × 拼写峰值)
```

会认是掌握（占 9 成）、会写是加分（占 1 成）。只认读最高 90 分，认读拼写都练熟 100 分。词级峰值不随时间掉，是「知语分」的求和来源。

### 拼写带动认读

- 默写、听写、闪记拼对，结算时同时记一次认读答对：认读峰值上涨，认读的复习时间一起往后排。
- 认读当天练过的，以认读自己的结果为准；一个词的认读一天只涨一次。
- 跟打是照着打，不带动认读（只充拼写，权重 0.3）。
- 拼错只影响拼写，不扣认读。

## 今日分（0–100）

`daily_word_review.daily_score`，按次更新：

- 当天第一次答对：`+60`；
- 之后每次答对：`+10`；
- 每次答错：`−10`；
- 范围 0–100；日期变化自然归零。

今日分只用于即时反馈，不参与峰值和 FSRS。

## 结算流程

1. 每次作答：`recordDailyReviewAttemptInTx` 更新当日聚合和 `daily_score`，并刷新该词的 `WordScore` 缓存（今日分实时可见）。
2. 会话完成 / 拼读一轮结束 / 智能队列加载：`settleDailyReviewsInTx` 先结算 FSRS，再按 `score_settled_at IS NULL` 的每日行结算峰值，每个 `word × skill × date` 只记一次。
3. 判定规则：当天最后一次没对 → Again；一次全对 → Good；有错但最后改对 → Hard；全天全对且 ≥3 遍 → FSRS 升级 Easy。
4. 今天第一次错、尚未补救的行留到当天补救；隔天按 Again 结算。快速筛选因为已经按 Good/Hard/Again 落过一次 FSRS，会在筛选事务里立即落分并标记 `score_settled_at`。
5. 结算后刷新 `zy_usr_word_score`：词级峰值、认读峰值、拼写峰值、拼读综合峰值、今日分。

峰值每天最多结算一次；今日分按次变化。换书、换课程、换轮次都不会重置峰值。

## 数据模型

| 表/字段 | 作用 |
| --- | --- |
| `zy_usr_vocabulary_stat.score` | 词×技能的峰值电量（0–100） |
| `zy_usr_vocabulary_stat.score_successes` | 历史成功次数（第一次成功建立 60×w） |
| `zy_usr_vocabulary_stat.wrong_streak` | 连续失败次数 |
| `zy_usr_typing_mode_stat.*` | 同上，按拼读模式分别记录 |
| `zy_log_daily_word_review.daily_score` | 当天实时今日分 |
| `zy_log_daily_word_review.score_settled_at` | 峰值已结算时间 |
| `zy_usr_word_score` | 词级缓存：词级峰值、认读峰值、拼写峰值、拼读综合峰值、今日分、是否练过 |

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
      "battery": 85,
      "dueInDays": 7,
      "recognizeDueInDays": 7,
      "writeDueInDays": 29
    }
  ],
  "pagination": { "total": 320, "limit": 50, "offset": 0 }
}
```

- `summary.totalScore`（知语分）= 所有已学单词**词级峰值**的总和（`getWordScoreSummary` 对 `WordScore.practiced=true` 的 `score` 求和）；知语分只增不减，不随到期掉电；每日轨迹的 `zhiyuScore` 与学习历史的 `practiceScore` 也是求和口径；
- `summary.todayScore` = 今天有练习的单词今日分的总和（`todayDate === 当天` 的 `todayScore` 求和）；
- 图谱接口的 `scoreSummary` 使用**平均值**口径（已学词词级峰值平均、今日分平均），与知语分是两种展示口径，不要混用；
- `battery` = 当前有效总电量（0–100，随时间往下掉），词图圆环用它；`score` 是词级峰值（只随结算变化）；
- `masteredWords` 口径为峰值 ≥ 80。

## 历史数据回填

线上不需要执行任何命令：学员接口启动、就绪之后会在后台回填一次（`word-score-backfill.ts`）。

- 打分规则改动时换 `WORD_SCORE_RULE_VERSION` 的值（当前 `battery-v1`），下次启动就会重新回填；跑过的版本记在 `zy_sys_setting` 的 `word_score.backfill_version`，重启不重跑。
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

1. 按日期回放 `daily_word_review`，用当天判定（Good/Hard/Again）与答对遍数推进峰值状态机（不需要重放 FSRS 稳定性）；
2. 没有每日聚合的旧统计，用 `practice_count / correct_count` 构造「对错交替」的保守峰值基线；
3. 写回 stat 的 `score / score_successes / wrong_streak`；只靠拼写认得的词补建认读记录；
4. 标记已回放行的 `score_settled_at`，重建 `zy_usr_word_score`。

可重复执行。

## 代码位置

- 纯规则：`server/src/services/word-score.ts`（含单测）
- 电量推导/快照/列表映射：`server/src/services/word-score-logic.ts`
- 结算与缓存：`server/src/services/word-score.service.ts`
- 日聚合接入：`server/src/services/daily-review.service.ts`
- 快速筛选接入：`server/src/services/screen.service.ts`
- 图鉴/词表读取：`server/src/services/graph.service.ts`、`book-map-page.ts`
- 历史回填：`server/src/services/word-score-backfill.ts`（手工入口 `server/scripts/backfill-word-scores.ts`）
- 前端：`appx/utils/word-ring.ts`、`appx/pages/vocabulary-map/vocabulary-map.uvue`、`appx/pages/progress/progress.uvue`
