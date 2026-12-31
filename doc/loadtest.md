# 学员端压力测试工具与当前性能

> 固定配置优化的实施清单、局部对照数据和复测步骤见 [学习接口吞吐优化](study-throughput.md)。最新生产复测（2026-12-31，`8cf5f35c`，600→800→1000 × 300 秒）见该文「生产复测（2026-12-31，`8cf5f35c`，600→800→1000 × 300s）」：800 人档 80.0 题/秒、0 错误、取词 P95 7.2 s；1000 人档 73.0 题/秒、错误 0.49%。下方生产结果是该轮修改之前的基线（2026-12-30，600 VU × 300s）。

## 工具位置

- 脚本：`scripts/loadtest/study-loadtest.mjs`
- 零依赖（Node 20+ 原生 `fetch`），在本地机器运行，直接打目标 API；不需要部署到服务器
- 真实写库：会登录压测账号、取词、答题、交卷、拼读，产生真实学习记录，**默认只对生产或独立测试环境使用**

## 压测前准备：测试账号

使用种子 CLI 创建一批统一密码的会员账号（`plan='premium'`，不扣知豆，全部词书可用）。用户名规则为 `<prefix><3 位序号>`：

```bash
cd server
npm run build
node dist/cli/seed-test-accounts.js --prefix stress --count 600 --password "$LOADTEST_PASSWORD"
```

- 会生成 `stress001` … `stress600`
- 已在生产环境创建过一批 `stress` 前缀账号；如账号被清理，需要重新执行种子脚本或换一个 `--prefix`
- 账号需要能正常登录，否则压测脚本在登录阶段直接报错退出

## 运行方式

### 基本用法

```bash
# 环境变量保存测试账号密码，避免写进 shell 历史/文档
export LOADTEST_PASSWORD='...'

node scripts/loadtest/study-loadtest.mjs \
  --api https://app.muxizhiyu.cn/api \
  --prefix stress \
  --password "$LOADTEST_PASSWORD" \
  --count 600 \
  --stages 600 \
  --stage-seconds 300 \
  --stage-gap 5 \
  --books pep-g3a-2024,pep-g4a-2025,jt-g3a-2024,pu-1,xsw-1,kew1200 \
  --report logs/loadtest-prod.json
```

### 参数说明

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `--api <url>` | API 基地址（包含 `/api`） | `http://127.0.0.1:3005/api` |
| `--prefix <str>` | 账号用户名前缀 | `stress` |
| `--start <n>` | 起始序号 | `1` |
| `--count <n>` | 账号总数；默认取最大档位数 | 最大档位 |
| `--password <str>` | 压测账号统一密码（必填） | 无 |
| `--stages <a,b,c>` | 阶梯并发数，按顺序升档，如 `50,100,200,400` | `50,100` |
| `--stage-seconds <s>` | 每个档位持续秒数（最小 5） | `60` |
| `--stage-gap <s>` | 档位之间停顿秒数 | `5` |
| `--books <a,b>` | 使用的词书 code（逗号分隔，不存在会忽略） | 取 `/books` 前几个 |
| `--think-scale <x>` | 每题思考间隔倍率（实际间隔 = 随机 2.5–5s × 倍率） | `1` |
| `--rest-scale <x>` | 轮间休息倍率（实际休息 = 随机 2–5s × 倍率） | `1` |
| `--login-concurrency <n>` | 登录并发数 | `4` |
| `--metrics-url <url>` | 可选：每档前后抓取 `/metrics`，输出事务差值。仅限 HTTPS 或本机回环；令牌放 `LOADTEST_METRICS_TOKEN` | 不采集 |
| `--ssh <user@host>` | 可选：通过 SSH 采样服务器 `loadavg` 和 `docker stats` | 不采样 |
| `--ssh-key <path>` | SSH 私钥路径（Windows 建议用正斜杠绝对路径） | 默认 ssh key |
| `--sample-ms <ms>` | SSH 采样间隔（最小 1000） | `5000` |
| `--report <path>` | JSON 报告输出路径 | `logs/loadtest-report.json` |

### 虚拟用户（VU）行为

每个 VU 使用一个账号：

1. 启动阶段并发登录一次，拿到 access/refresh token（401 时自动 refresh，失败会重新登录）
2. 循环执行学习轮次：
   - **认读轮**（默认，约 3 轮里的 2 轮）：
     - `GET /books/:code/session?count=10&mode=smart&type=reading`
     - 返回空转词时像页面的「继续学新词」一样，带 `extraNew=1` 再取一次
     - 每个词思考 `随机 2.5–5s × thinkScale` 后提交 `POST /training/practice`（约 85% 答对，约 60% 标记 familiar）
     - 全部答完提交 `POST /training/session/complete`（带 `sessionToken`）
   - **拼读轮**（每 3 轮穿插一次）：
     - `GET /typing/queue?source=smart&mode=follow&count=10&bookCode=...`
     - 每个词思考后提交 `POST /typing/answer`（约 85% 答对）
     - 一圈结束提交 `POST /typing/reviews/flush`
   - 每轮结束后休息 `随机 2–5s × restScale`
3. 只在 `vu.index <= activeCount` 时请求；升档期间其余 VU 等待
4. 所有 API 请求超时 30 秒（登录/刷新 15 秒），HTTP 状态非 2xx 记错误并计入 `errors`

> 压测脚本不发送 `Idempotency-Key`，与当前 App 客户端行为一致。

### 输出与报告

控制台每个档位输出：总请求数、吞吐（req/s）、错误数与错误率、各接口 `n/err/avg/p50/p95/p99/max` 与状态码分布；开启 `--ssh` 时额外输出服务器 `load1` 与容器 CPU/内存采样。

每档还会输出 `answers`（认读和拼读答题的 HTTP 2xx 次数）、`answersPerSecond`、`apiDbCpuMsPerAnswer`（同档学生 API + 数据库平均 CPU 百分数之和 × 10 ÷ 题/秒）。最后一项为估算值，若缺少配对采样、存在多套 API 或没有成功答题则为 `null`。业务验收还需核对实际作答记录和待结算积压。

完整结果写入 `--report` JSON，包含：

```json
{
  "startedAt": "...",
  "api": "...",
  "accounts": 600,
  "login": { "seconds": 58.5, "requests": 600, "rps": 9.0, "errors": 0, "endpoints": {} },
  "stages": [
    {
      "vus": 600,
      "seconds": 300,
      "requests": 28389,
      "rps": 94.6,
      "errors": 0,
      "errorRate": 0,
      "endpoints": {
        "GET /books/:code/session": { "n": 2830, "err": 0, "avg": 6235, "p50": 5173, "p95": 16812 }
      },
      "server": { "samples": 24, "load1": {}, "containers": {} }
    }
  ]
}
```

### Windows 运行注意

- 在 Git Bash / PowerShell 下直接运行即可；长测试建议后台运行并重定向日志：
  `node scripts/loadtest/study-loadtest.mjs ... > logs/loadtest.log 2>&1`
- 本机偶发出现进程在档位刚开始时异常退出（`exit=127`、日志停在档位标题、报告未写出），属于本机运行环境/子进程问题，**重新执行同一命令即可**；如使用 `--ssh` 采样遇到异常，可去掉 `--ssh` 只测接口表现
- 通过 SSH 采样需要能免密登录（本地有对应私钥）；`--ssh-key` 建议用 `C:/Users/<用户名>/.ssh/<key>` 形式

## 当前性能（2026-12-30，生产环境）

### 测试环境与配置

- 目标：`https://app.muxizhiyu.cn/api`（生产单 API 容器 `prod-zhiyu-api`，Express + Prisma + PostgreSQL 16 + Redis）
- 压测机：本地 Windows Node（20+）直接请求生产域名（包含本机到服务器的网络往返，登录 p50 约 380–420ms）
- 测试账号：`stress001` … `stress600`（600 个 premium 账号，每次登录全部成功）
- 并发：600 个学员同时在学；每档 300 秒
- 词书：`pep-g3a-2024,pep-g4a-2025,jt-g3a-2024,pu-1,xsw-1,kew1200`
- 节奏：每题思考 2.5–5 秒，轮间休息 2–5 秒

### 最新结果（600 VU × 300s）

登录：600/600 成功，用时 58.5s，登录 p50 382ms、p95 469ms，错误 0。

档位结果：**请求 28,389，吞吐 94.6 req/s，错误 0（0.00%），持续 300s**。

| 接口 | n | 错误 | avg | p50 | p95 | p99 | max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `GET /books/:code/session` | 2,830 | 0 | 6,235 ms | 5,173 ms | 16,812 ms | 18,843 ms | 19,150 ms |
| `POST /training/practice` | 12,233 | 0 | 2,113 ms | 1,445 ms | 5,409 ms | 7,598 ms | 12,668 ms |
| `POST /training/session/complete` | 2,363 | 0 | 1,507 ms | 1,370 ms | 2,961 ms | 3,811 ms | 5,462 ms |
| `GET /typing/queue` | 1,104 | 0 | 5,454 ms | 5,159 ms | 9,643 ms | 11,462 ms | 13,720 ms |
| `POST /typing/answer` | 9,125 | 0 | 3,482 ms | 2,959 ms | 6,650 ms | 8,113 ms | 9,790 ms |
| `POST /typing/reviews/flush` | 734 | 0 | 3,022 ms | 2,783 ms | 5,208 ms | 6,832 ms | 8,574 ms |

### 服务器资源采样

带 `--ssh` 采样的 600 VU × 120s 轮次中（同一台生产服务器）：

- `prod-zhiyu-api` CPU：avg **128%**、max **136%**，内存约 516 MiB
- `prod-zhiyu-db` CPU：avg **36%**、max **50%**，内存约 261 MiB
- 服务器 load1：avg 3.07、max 4.17（4 核级别机器）
- `admin-api`、`bot` CPU 接近 0%

API CPU 使用高于数据库。仅凭容器 CPU 无法排除连接等待、锁等待或事务中的多次数据库往返。

### 与优化前基线对比

同一批 600 个账号、600 并发 × 300 秒（2026-12-29 优化前基线 → 2026-12-30 优化后；两组均按当前默认压测节奏运行）：

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 总请求 / 吞吐 | 24,213 / 80.7 req/s | **28,389 / 94.6 req/s** | **+17%** |
| 错误 | 0 | **0** | — |
| session avg / p50 / p95 | 8,976 / 8,977 / 16,656 ms | **6,235 / 5,173 / 16,812 ms** | avg -31%，p50 -42% |
| practice avg / p50 / p95 | 2,120 / 1,956 / 4,135 ms | 2,113 / **1,445** / 5,409 ms | p50 -26% |
| complete avg / p50 / p95 | 5,092 / 5,160 / 8,570 ms | **1,507 / 1,370 / 2,961 ms** | **avg -70%，p50 -73%** |
| typing queue avg / p50 / p95 | 7,688 / 7,869 / 12,159 ms | **5,454 / 5,159 / 9,643 ms** | avg -29% |
| typing answer avg / p50 / p95 | 4,558 / 4,261 / 7,715 ms | **3,482 / 2,959 / 6,650 ms** | p50 -31% |
| typing flush avg / p50 / p95 | 3,524 / 3,194 / 6,499 ms | **3,022 / 2,783 / 5,208 ms** | p50 -13% |

> 注：p95/p99 同时受本轮吞吐更高（总请求 +17%）影响；practice p95 略有上升但 p50 明显下降。

### 已做的相关优化

- **取词**：账号会员/知豆/班级运行时状态内存化（错题扣豆内存扣减、交卷/定时批量落库）、免费书权限校验短路、取词与拼读队列查询并行化、词书 LRU 缓存 + single-flight、DAU Redis 计数进程内节流
- **交卷结算**：`POST /training/session/complete` 用缓存的词书词表做校验；待结算日行合并查询；一次并行预读 `VocabularyStat` / `TypingModeStat` / 日行，FSRS 推进和算分共用预读数据；技能/拼读统计改为内存计算 + 批量 raw SQL upsert + 一条 `updateMany` 标记 `settledAt`
- **多进程一致性**：`api` 与 `admin-api` 之间用 Redis 版本号做账号运行时缓存失效；知豆待落库按数据库当前余额相对扣减，避免旧缓存覆盖后台调整
- **拼读结算 flush**：`POST /typing/reviews/flush` 在 Serializable 冲突重试 2 次仍失败时返回 `{ settled: 0 }`，未结算行留给下次队列/交卷补结算，避免高并发下返回 500

### 如何解读吞吐

脚本按收到响应后再思考和提交下一题的方式模拟学习。单档 94.6 req/s 是该节奏下的观察值，不是单实例容量上限。保持配置、初始学习历史和思考时间一致，分档比较成功题/秒、每题 CPU 成本、P95 和错误率。

## 压测报告文件

本地历史报告保存在 `logs/`（gitignored）：

- `logs/loadtest-report.json`：优化前基线（600 VU × 300s）
- `logs/loadtest-prod-directionA-fix2-300s.json`：当前最新（600 VU × 300s）
- `logs/loadtest-prod-directionA-600.json`：600 VU × 120s（含服务器采样）
- 对应 `.log` 为控制台输出
