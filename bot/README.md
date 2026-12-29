# 知语学习机器人（zhiyu-bot）

模拟 200 个小学一年级起点的学生，在各自的词书里每天定时练习（认读 + 拼读）。独立 Docker 镜像，只要有 `API_BASE` 就能部署到任意一台能访问学员接口的服务器。

## 账号与分组

- 用户名：`bot001` … `bot200`（`BOT_PREFIX` + 3 位序号），统一密码（默认 `ZhiyuBot@2026`，由 `BOT_PASSWORD` 指定）。
- 按序号轮流分组（`i % 6`），每组从第一册往后学，学完一本（覆盖率 ≥ 90%）自动换下一本：

| 分组 | 书单（按顺序） |
| --- | --- |
| `pep` 人教版 | `pep-g1a-2024` → … → `pep-g6a-2027` → `pep-j7a-2024` → … → `pep-s-x4`（24 本） |
| `jt` 人教精通版 | `jt-g1a-2024` → … → `jt-g6a-2027`（10 本） |
| `powerup_od` | `pu-0` → … → `pu-4` → `od-f` → … → `od-6`（Power Up 学完接 Oxford Discover） |
| `cambridge` 剑桥 | `mse-ket` → `mse-pet`（剑桥 MSE KET / PET） |
| `kew` 高频词 | `kew1200` → `kew4500` → `kew7200` |
| `xsw` 外研新思维 | `xsw-0` → … → `xsw-6` |

200 个账号流水分到 6 组 ≈ 每组 33–34 人。单组可通过 `BOT_GROUPS=pep,kew` 限定。

## 每天做什么

- 起步是「小学一年级小白」：每个词认读/拼写掌握度从 0 开始；认读和真实页面一致，新词先学卡片再四选一（瞬时记忆，首测大多对），复习词直接测（答案对错看掌握度）；拼写按跟写/闪记/默写/听写给答对率；答对掌握度上涨、答错回落，越练越熟。
- 每天在 `BOT_START_HOUR`–`BOT_END_HOUR`（默认 6:00–22:00，北京时间）内按天随机一个开始时刻错峰学习。
- 每天时长：80% 学生 30–60 分钟；20% 学生 60–120 分钟；**封顶 2 小时**。
- 一轮接一轮：认读 smart 会话（10 词，逐题模拟 2.5–8 秒思考时间）与拼读 smart 队列（按掌握度选跟打/闪记/默写/听写）交替；轮间休息 15–40 秒；每轮上报学习时长。
- 每轮结束后查书进度：覆盖率 ≥ 90% 换下一本，并把该账号的当前词书设为新书（换书/换轮/换天都不会重置记录）。

## 记忆力三档（9 / 8 / 6 分）

每个账号按序号确定一档记忆力（每 20 个号里 5 个 9 分、9 个 8 分、6 个 6 分；200 个号 = 50 / 90 / 60）。档位越高，学得越快、忘得越少——同一个词练同样的遍数，记得的程度不一样：

| 档位 | 比例 | 认读：答对涨 / 答错留 | 拼写：答对涨 / 答错留 | 练 8 遍后的掌握度（认读） |
| --- | --- | --- | --- | --- |
| 9 分 聪明 | 25% | +0.42·(1−r) / ×0.85 | +0.42·(1−s) / ×0.92 | 约 0.72 |
| 8 分 普通 | 45% | +0.35·(1−r) / ×0.80 | +0.35·(1−s) / ×0.88 | 约 0.59 |
| 6 分 偏弱 | 30% | +0.28·(1−r) / ×0.72 | +0.30·(1−s) / ×0.83 | 约 0.41 |

- 认读（`answerRecognition`）：
  - 新词（会话里 `practiced=false`，真实页面先看学习卡再四选一）：靠瞬时记忆，首测答对率 94% / 86% / 76%；
  - 复习词（`practiced=true`，没有学习卡直接测）：答对率 = 0.25 + 斜率 × 掌握度（9 分 0.82 / 8 分 0.75 / 6 分 0.68）；
- 拼写（`answerTyping`，按拼读方式）：跟写（单词可见照着打）97% / 95% / 90%；闪记（先看 0.85 秒再遮住）= 0.55/0.45/0.35 + 斜率 × s；默写 = 0.08 + 斜率 × s；听写 = 0.05 + 0.85 × 斜率 × s（斜率 0.90 / 0.85 / 0.75）；
- 9 分的学生几遍就记住；6 分的学生同一个词要多练几遍才稳（练 40 遍掌握度约 0.77，仍低于 8/9 分）；
- 档位记录在状态文件每个账号的 `memory` 字段，`BOT_DRY_RUN=1` 与日志开头都会打印分布。

## 1. 线上生成 200 个测试账号（一次性）

种子程序编译在学员接口镜像里（`server/src/cli/seed-test-accounts.ts` → `dist/cli/seed-test-accounts.js`）。在服务器上执行（幂等，可重复跑）：

```bash
cd /opt/zhiyuguanji
docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
  node dist/cli/seed-test-accounts.js --count 200 --password 'ZhiyuBot@2026' \
    --class-group '官方群三群'
```

输出「测试账号就绪：新建 200 … 用户名 bot001 … bot200」以及班级群加入结果。参数：`--count`、`--prefix`（默认 `bot`）、`--password`、`--start`、`--class-group`（群名 / 邀请码 / 群 id 均可，也可用环境变量 `BOT_CLASS_GROUP`）。

`--class-group` 把这批账号全部加入该班级群（如「官方群三群」）：已在群里的跳过，被逐出过的恢复在群；群容量不够时自动扩容到刚好容纳。找不到或匹配到多个群时会列出线上现有班级群（名称、邀请码、群主），换完整群名或邀请码重跑即可（幂等）。

本地调试同理：`cd server && npm run seed:test-accounts -- --count 200 --password 'ZhiyuBot@2026' --class-group '官方群三群'`。

## 2. 发布机器人（线上，一条命令）

机器人已作为 compose 服务 `bot` 放进 `docker-compose.prod.yml`，与其他镜像一样用发布脚本（开发机执行）：

```bash
./scripts/release/publish_bot.sh
```

- 打包 → 上传 → 运行三阶段与其它 `publish_*.sh` 一致，可加 `--stage build|upload|deploy`；只换机器人容器 `prod-zhiyu-bot`，不重启学员端、接口等其他容器。
- 机器人走 compose 内网访问 `http://api:3004/api`，不对外暴露端口；进度和令牌在 `zhiyu_bot_data` 卷的 `/data/bot-state.json`（删卷等于所有账号重新从一年级开始）。
- 需要覆盖时在服务器 `.env.prod` 加 `BOT_PASSWORD`（默认 `ZhiyuBot@2026`）、`BOT_API_BASE`（默认 `http://api:3004/api`）。
- 日志：`docker logs -f prod-zhiyu-bot`（容器名前缀以服务器 `CONTAINER_PREFIX` 为准）。

### 单独部署到其它服务器（不经 compose）

```bash
docker build -t zhiyu-bot bot/
docker run -d --name zhiyu-bot --restart unless-stopped \
  -e API_BASE=https://tx.muxizhiyu.cn/api \
  -e BOT_PASSWORD='ZhiyuBot@2026' \
  -v zhiyu-bot-data:/data \
  zhiyu-bot
```

或使用 `bot/docker-compose.example.yml`（复制为 `docker-compose.yml` 后 `docker compose up -d`）。

**发布到任意服务器**：把镜像传过去即可，状态都在 `/data` 卷里。

```bash
# 本机构建后导出，ssh 管道传到目标服务器
docker save zhiyu-bot:latest | ssh user@target-host 'docker load'
ssh user@target-host 'docker run -d --name zhiyu-bot --restart unless-stopped \
  -e API_BASE=https://tx.muxizhiyu.cn/api -e BOT_PASSWORD=ZhiyuBot@2026 \
  -v zhiyu-bot-data:/data zhiyu-bot:latest'
# 或者推镜像仓库：docker tag zhiyu-bot:latest registry.example.com/zhiyu-bot:latest && docker push ...
```

如果机器人和学员接口在同一台服务器上，也可以用 host 网络访问本机 Nginx：

```bash
docker run -d --name zhiyu-bot --restart unless-stopped --network host \
  -e API_BASE=http://127.0.0.1:8088/api -e BOT_PASSWORD='ZhiyuBot@2026' \
  -v zhiyu-bot-data:/data zhiyu-bot
```

## 配置（环境变量）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `API_BASE` | `http://127.0.0.1:3005/api` | 学员接口地址（线上 `https://tx.muxizhiyu.cn/api`） |
| `BOT_PREFIX` | `bot` | 用户名前缀，与种子脚本一致 |
| `BOT_COUNT` | `200` | 账号数量（`bot001`…`bot<N>`） |
| `BOT_PASSWORD` | `ZhiyuBot@2026` | 账号密码，与种子脚本一致 |
| `BOT_TIMEZONE` | `Asia/Shanghai` | 计算日期与时间窗用 |
| `BOT_START_HOUR` / `BOT_END_HOUR` | `6` / `22` | 每天允许开始学习的时间窗（本地小时） |
| `BOT_MIN_MINUTES` / `BOT_MAX_MINUTES` | `30` / `60` | 普通学生每天时长范围（分钟） |
| `BOT_CAP_MINUTES` | `120` | 最长时长上限（分钟） |
| `BOT_LONG_RATIO` | `0.2` | 学 60–120 分钟的「加练型」学生比例 |
| `BOT_CONCURRENCY` | `16` | 同时学习的账号数 |
| `BOT_PACE_SCALE` | `1` | 节奏倍率（1=真实学生；测试可设 `0.02`） |
| `BOT_LOGIN_INTERVAL_MS` | `95000` | 所有账号排队登录的间隔（毫秒/个，见「注意」） |
| `BOT_CONTROL_TOKEN` | 空 | 后台控制通道共享密钥，与服务器 `.env.prod` 里的一致；留空 = 不启用后台控制 |
| `BOT_CONTROL_POLL_MS` | `15000` | 拉控制项 + 上报心跳的间隔（毫秒，钳 3 秒–300 秒） |
| `BOT_ADVANCE_COVERAGE` | `90` | 书籍覆盖率（%）达标即换下一本 |
| `BOT_STATE_FILE` | `/data/bot-state.json` | 状态文件（卷内） |
| `BOT_GROUPS` | 6 组全部 | 逗号分隔限定分组，如 `pep,kew` |
| `BOT_ONCE` | 关 | `1` = 冒烟模式：前几个账号各跑几轮后退出 |
| `BOT_ONCE_ACCOUNTS` / `BOT_ONCE_ROUNDS` | `2` / `2` | 冒烟模式的账号数/轮数 |
| `BOT_DRY_RUN` | 关 | `1` = 只打印今日计划不请求接口 |

## 冒烟测试

```bash
# 不请求接口，看看今天的计划
docker run --rm -e BOT_DRY_RUN=1 zhiyu-bot

# 真实请求：前 2 个账号各跑 2 轮（认读 + 拼读），节奏加快
docker run --rm -e API_BASE=http://127.0.0.1:3005/api \
  -e BOT_ONCE=1 -e BOT_PACE_SCALE=0.02 -e BOT_LOGIN_INTERVAL_MS=1000 \
  -v zhiyu-bot-data:/data zhiyu-bot
```

## 单元测试（纯 Node，无依赖）

```bash
cd bot && npm test
```

## 后台控制（admin 后台「学习机器人」页）

服务器 `.env.prod` 配置 `BOT_CONTROL_TOKEN`（api / admin-api / bot 共用）后，机器人调度循环每 `BOT_CONTROL_POLL_MS`（默认 15 秒）：

- 调 `GET /api/bot/control`（`X-Bot-Token` 头）拉控制项（存 `zy_sys_setting` 的 `bot.control`）；
- 调 `POST /api/bot/status` 上报今日心跳快照（`bot.status`：每号 done / running / paused / waiting、已学/目标分钟、当前词书、记忆力分布、生效配置）。

admin 后台「学习机器人」页可看在线状态、今日进度与账号明细，并可控制：

- **暂停 / 继续全部**：暂停后不再开始新的学习，正在学的账号跑完当前一轮后停下（已学时长保留、不标记当天完成），恢复后接着学；
- **并发数**：覆盖 `BOT_CONCURRENCY`，实时生效；
- **每日时长计划**：覆盖 `BOT_MIN_MINUTES` / `BOT_MAX_MINUTES` / `BOT_CAP_MINUTES` / `BOT_LONG_RATIO`，对今天还没生成学习计划的账号立即生效，其余次日生效；
- **单号暂停 / 恢复**：名单里的账号不再开始学习，恢复后继续。

没配 `BOT_CONTROL_TOKEN`、服务端没启用（503）或 token 不对（401）时，机器人打印一条日志后不启用后台控制，按本地环境变量照常运行；网络错误或服务端 5xx 只节流告警（每分钟一条），下个周期重试。修改 `.env.prod` 里的 `BOT_CONTROL_TOKEN` 后需要重建 api / admin-api / bot 容器才生效。

## 注意

- **登录与刷新限流**：`/api/auth/login` 按 `IP+用户名` 分桶（每个账号 10 次 / 15 分钟），200 个账号互不影响；首次启动慢是因为机器人自己的排队间隔 `BOT_LOGIN_INTERVAL_MS`（默认 95 秒/个，200 个约 5.3 小时，登录后令牌持久化在状态文件，之后靠 refresh 续期）。想立刻登完：服务器 `.env.prod` 加 `BOT_LOGIN_INTERVAL_MS=1000` 并重新发布机器人。`/api/auth/refresh` 按 IP 计数（默认 60 次 / 15 分钟，200 个账号共享机器人容器 IP；access token 2 小时过期，集中刷新会大面积 429），建议同时加 `RATE_LIMIT_AUTH_REFRESH_MAX=300` 并重建 api 容器。
- **测试账号是会员**：种子脚本把账号设为 `plan=premium`。免费账号每天 50 知豆、认读答错/默写听写答错会扣 10 知豆，用完就不能继续练；机器人是小白、答错多，会被知豆拦住，所以测试账号不扣知豆。
- **全部词书免费**：免费版账号可用全部词书及认读/拼读权限，不需要额外开通词书。
- 状态文件在 `/data/bot-state.json`（记得挂卷）；删掉它相当于所有账号重新从一年级开始。
- 日志走 stdout：`docker logs -f zhiyu-bot`。
