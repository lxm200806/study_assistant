# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Study Assistant (知语) is a Chinese-market learning app with two subjects:

- **English**: vocabulary books (词书) and training/review, scheduled with FSRS.
- **Chinese (语文)**: courses of dictation/recitation point cards (题卡), scheduled with SM-2.

Monorepo layout:

- `appx/` — the client app, uni-app x / UVue (H5 + 微信小程序), built with HBuilderX. This is the only frontend.
- `admin/` — Vue 3 + Vite admin web (`npm run dev:admin` on 5081, `npm run build:admin` → `admin/dist`).
- `server/` — Express + TypeScript + Prisma + PostgreSQL API, plus `server/data/` vocabulary and Chinese content.
- `scripts/` — tooling grouped by purpose: `scripts/dev/` (dev process manager, HBuilderX wrapper, local asset server), `scripts/db/` (Postgres start/migrate), `scripts/content/` (atlas index, vocabulary sync), `scripts/release/` (Docker publish scripts), plus `scripts/help.mjs`.
- `bot/` — standalone study-bot Docker (`bot/README.md`): 200 seeded test accounts (`bot001`…`bot200`) simulate beginner students on a daily schedule; seeding CLI lives at `server/src/cli/seed-test-accounts.ts` and is compiled into the API image (`node dist/cli/seed-test-accounts.js`). Admin web「学习机器人」page (admin/src/Bot.vue) shows live status and controls it (pause/resume, concurrency, daily plan, per-account pause) via `/api/bot/control|status` (X-Bot-Token) and `/api/admin/bot*`, backed by `zy_sys_setting` keys `bot.control`/`bot.status` and shared secret `BOT_CONTROL_TOKEN`.

- `deploy/` — production Nginx / Docker configs; `doc/` — design docs.

## Commands

Shell scripts are thin wrappers around `scripts/dev/dev.mjs`, so development works on Linux/macOS and **directly on Windows** (Git Bash or PowerShell, native Node 22). `scripts/dev/dev.mjs` resolves Git Bash explicitly because `bash` on `PATH` is usually WSL's `C:\Windows\System32\bash.exe`. See **Windows local dev** below.

### Setup

```bash
npm install
cd server && npm install
cp server/.env.example server/.env   # fill DATABASE_URL, JWT_SECRET, PORT
```

### Development

```bash
npm run dev                # one-shot: Postgres, prisma migrate deploy, API 3005, APPX Web 8088, admin 5081, ops 5082
npm run dev:api            # API only, foreground
npm run dev:appx           # APPX Web only, foreground (HBuilderX, 8088)
npm run dev:admin          # admin web only (Vite, 5081, proxies /api to 3005)
npm run dev:ops            # ops web only (deploy/ops page, 5082, proxies /api to 3005)
npm run dev:status         # DB + API + APPX + atlas asset server + admin + ops
npm run appx:web           # HBuilderX APPX Web dev server directly
npm run appx:compile:web   # compile-only validation for APPX Web
npm run appx:compile:mp-weixin
npm run appx:test          # APPX unit tests (Vitest, appx/vitest.config.ts)
npm run dev:restart -- appx   # restart APPX (also api / admin / ops / all)
npm run wechat:oa-menu      # 发布服务号自定义菜单（-- --dry-run 预览；-- --with-miniprogram 增加小程序入口）

cd server
npm run dev                # prisma generate + nodemon + ts-node on src/server.ts
npm run build              # tsc -> server/dist
npm run start              # node dist/server.js
```

Command discovery: `npm run help` prints the curated command catalog (`scripts/help.mjs`). When adding or removing a `package.json` script, update `scripts/help.mjs`; `npm run help:check` (also run in CI) fails on drift.

API docs UI: `http://localhost:3005/api-docs` (dev only). The spec is generated from zod schemas registered in `server/src/validation/openapi.ts`; it currently covers 119 paths / 129 operations (core auth/family/account/2fa/vocab/book/training/screening/quiz/typing/articles/chat/Chinese/admin/speech/tts/billing/wechat-pay/entitlements/push/stats paths), while 29 mounted `/api` routes remain route-only and are tracked in the allowlist of `server/scripts/check-openapi-coverage.ts`. `npm run openapi:check` fails on new undocumented routes or ghost spec entries — route files remain the full endpoint reference for those. `npm run dev` writes `logs/server.log` and `logs/appx.log`.

The API port is `PORT` from `server/.env`. The repo's dev scripts and Vite proxy assume **3005** locally; production compose forces **3004**.

### Windows local dev (the actual dev machine)

Windows 10 + native Node 22, run from PowerShell or Git Bash. WSL is not required.

**Start / stop / restart** from the repo root:

```bash
npm run dev                 # DB check -> prisma generate + migrate deploy -> API 3005 -> APPX 8088 -> admin 5081 -> ops 5082
npm run dev:status          # DB + API + APPX + atlas asset (5174) + admin + ops
npm run dev:restart -- api  # or appx / admin / ops / all
npm run dev:stop -- appx    # stop APPX only (api/admin/ops/all also valid)
npm run dev:stop -- all     # stop everything — all must be explicit
npm run dev:api             # API only, foreground
npm run dev:appx            # APPX Web only, foreground
node scripts/dev/dev.mjs migrate  # prisma generate + migrate deploy only
```

`scripts/dev/dev.mjs` remains the underlying manager; it also accepts `--foreground`, `--no-db`,
`--no-migrate`, `--no-generate` when invoked directly.

`start` accepts `--foreground`, `--no-db`, `--no-migrate`, `--no-generate`. Logs go to `logs/server.log` and `logs/appx.log`; if a log file is still locked by an old process the manager retries and falls back to `logs/<name>-<ts>.log`.

**Verify — all five must be 200** (PowerShell / `curl.exe`, or `curl -s -o /dev/null -w "%{http_code}"` in Git Bash):

```powershell
curl.exe -s -o NUL -w "health %{http_code}`n" http://127.0.0.1:3005/health
curl.exe -s -o NUL -w "ready  %{http_code}`n" http://127.0.0.1:3005/ready
curl.exe -s -o NUL -w "books  %{http_code}`n" http://127.0.0.1:3005/api/books
curl.exe -s -o NUL -w "appx   %{http_code}`n" http://127.0.0.1:8088/
curl.exe -s -o NUL -w "proxy  %{http_code}`n" http://127.0.0.1:8088/api/books
```

`/health` is liveness, `/ready` checks the database. `/api/books` returning ~2 KB of JSON with real book codes (`pep-g3a-2024`, …) proves API + Postgres + the HBuilderX `/api` proxy are all healthy; `:3005/api/books` and `:8088/api/books` must return the same byte count. `npm run dev:status` prints DB/API/APPX/asset/admin/ops status in one shot.

**Notes:**

- `logs/server.pid` / `logs/appx.pid` contain the real launcher PID (nodemon for API, `scripts/dev/appx-hx.mjs` for APPX). `stop` kills the port listeners *and* the recorded launcher, so nodemon cannot respawn the child behind your back. Do not kill pid files manually; use `stop`.
- The API and APPX dev server bind `0.0.0.0`, so a phone on the same Wi-Fi reaches APPX at `http://<lan-ip>:8088/` (current Wi-Fi IP: `192.168.31.245`).
- `.sh` files must stay LF. `.gitattributes` enforces `*.sh text eol=lf`; with `core.autocrlf=true` a stale CRLF checkout makes bash fail with `$'\r': command not found`.

### Database

```bash
bash scripts/db/db-migrate.sh        # prisma generate + migrate deploy
cd server && npm run prisma:migrate  # migrate dev (creates a new migration)
cd server && npm run prisma:generate
cd server && npm run db:studio
```

`bash scripts/db/start-db.sh` starts PostgreSQL via Docker or WSL. Dev DB default: `localhost:5432/zhiyu`.

### Tests

```bash
cd server
npm run test        # unit tests; DB integration is skipped unless TEST_DATABASE_URL/RUN_DB_TESTS=1
npm run test:db     # unit + DB integration against a throwaway schema derived from server/.env
npm run test:vocabulary   # 多义项/专有名词展示审计；改词书或 units 后必须跑
npm run test:watch
npx vitest run src/services/review-engine.test.ts   # single test file

# root
npm run appx:test   # APPX unit tests: appx/tests/*.test.ts (Vitest + happy-dom)
npm run appx:e2e    # Playwright APPX Web smoke: appx/e2e/smoke.spec.ts
```

Backend tests live under `server/src/**` (63 Vitest files, including `src/integration/critical-flows.test.ts`). Without a test database the integration suite is skipped; `npm run test:db` creates a random `it_*` schema, runs `prisma migrate deploy`, executes all tests, then drops the schema. The integration suite covers register/login/refresh → learner → book session → practice → session completion, quiz, Chinese course creation/today/review, typing queue/answer/mark/list/activity/history/session/articles, screening + daily review settlement, chat send/history/quota/SSE (forced deterministic fallback), profile/vocab/book helper endpoints, student create/rename/archive, Chinese/library/admin/speech/tts boundaries, 401/403/404/409 error paths, and `/api/v1` + idempotency replay.

APPX unit tests cover the stores, platform helpers and pure utils under `appx/tests/` (config `appx/vitest.config.ts`). `npm run appx:e2e` runs `appx/e2e/smoke.spec.ts` against `http://127.0.0.1:8088`, starting or reusing the HBuilderX APPX Web server (`playwright.appx.config.ts`); it needs HBuilderX and a running API, and uses the system Edge channel on Windows.

The pre-commit verification is: backend `npm run test` + `npm run build`, then root `npm run appx:test`, `npm run lint:server`, and `npm run lint:appx`. `server/.eslintrc.cjs` covers `server/src/**` and `.eslintrc.appx.cjs` covers `appx/**/*.{ts,uvue}` (platform boundary: no direct `window`/`document`/`fetch`/`uni.getSystemInfoSync` in pages/components/services/stores/utils/typing-engine); both run with `--max-warnings 0`. CI (`.github/workflows/docker.yml`) sets `TEST_DATABASE_URL` against a PostgreSQL 16 service, so `npm test` runs the integration suite there too, and also runs `help:check`, `appx:test`, `lint:appx`, `gen:api` drift check (for `appx/types/api-generated.ts` and `server/openapi.json`), `openapi:check`, `test:vocabulary`, backend build, and `audit:idioms`. The `e2e-real` job starts the built API and checks `/ready`; the `docker` job builds the API image. APPX Web compile stays on the machine that has HBuilderX (`npm run appx:compile:web`).

### Production

```bash
cp .env.prod.example .env.prod
./scripts/release/publish_all.sh   # dev machine: build images, ship to the server, start containers
docker compose -f docker-compose.prod.yml logs -f
```

Grouped publish scripts (each only builds/ships/restarts its own containers) live in `scripts/release/`: `publish_app_web.sh` (HBuilderX build + publish web/api), `publish_app_web_nobuild.sh` (publish existing web build + api), `publish_admin.sh` (admin web + admin-api), `publish_ops.sh`, `publish_www.sh`, `publish_gateway.sh`, `publish_bot.sh` (study bot), `publish_data.sh`, `publish_all.sh` (all). Publish scripts run three stages by default — package → upload → deploy — and accept `--stage build|upload|deploy` to run only one (package exports `logs/zhiyu-publish.tar` + `logs/zhiyu-publish.meta`; upload/deploy verify the meta against the current script; deploy leaves the remote archive on failure). Upload+deploy run over a single ssh connection (tar streamed over stdin, one password prompt per run; no scp; ControlMaster is not usable on Git for Windows OpenSSH). They default to `tx.muxizhiyu.cn` / `zhiyu` / `/opt/zhiyuguanji` and interactively prompt for host, SSH user, and remote dir (Enter accepts the default; env vars `REMOTE_HOST`/`REMOTE_USER`/`REMOTE_DIR`/`SSH_PORT` or `publish_app_web.sh --host/--user/--dir` skip the prompt for that value; build-only does not prompt or need SSH). See `deploy/README.md`.

Stack: web (APPX Web + `/api` reverse proxy to `api:3004`; host port `WEB_HTTP_PORT`, default 8088, public), www (default 8089, public), admin-web (default 5081, intranet), ops-web (default 5082, intranet), internal domain-routing gateway (no host port published by default; bare-IP requests get 444), Express API on 3004, admin-api (same `server/Dockerfile`, separate image tag `zhiyu-admin-api` / separate process), PostgreSQL 16, Redis. Ports come from `.env.prod` (`WEB_HTTP_PORT`/`WWW_HTTP_PORT`/`ADMIN_HTTP_PORT`/`OPS_HTTP_PORT`); only 8088/8089 need external firewall openings. The API container runs `prisma migrate deploy` on startup. Pushes to `main` build/push GHCR images via `.github/workflows/docker.yml`.

## Architecture

### Identity model: account vs learner

This is the most important cross-cutting concept:

- `User` is the family login account. It owns plan/billing, admin flag, `activeLearnerId`, `activeSubject`, `activeRole`, book unlocks, and DAU (`zy_log_account_daily_active`).
- `Learner` is a child/student. Every study record hangs off `Learner`: English `VocabularyStat`/`TrainingRecord`/`DailyStudyLog`, typing stats, Chinese courses/reviews, chat and speech usage.
- `authMiddleware` verifies the JWT (`ver` + `sid` claims), checks `User.tokenVersion` and an active `AuthSession`, sets `req.userId`/`req.sessionId`, then resolves `req.learnerId` from `User.activeLearnerId` (falling back to the first non-archived learner) and records account activity.
- Login/register create a device `AuthSession`; `/api/auth/refresh` rotates the refresh token (old token becomes invalid); `/api/auth/logout` revokes the current session; `/api/auth/logout-all` bumps `tokenVersion` and revokes every session; `/api/auth/sessions` lists active devices; `/api/auth/password` changes the password, bumps `tokenVersion`, and revokes all sessions. Account export/delete live at `/api/auth/account/export` and `/api/auth/account/delete`.
- Admin Chinese writes are recorded in `zy_log_admin_audit_log`; `GET /api/admin/audit` lists them. Admin TOTP 2FA is implemented (`/api/auth/2fa/status|setup|enable|disable`; login accepts `code`); settings live on the admin page. TTS requires a Bearer token or `?token=` because audio elements cannot set headers. Nginx has HSTS + CSP Report-Only; `.github/workflows/security.yml` runs gitleaks and `npm audit --omit=dev --audit-level=critical`. See `doc/security-compliance.md` for implemented controls and residual risks.
- **Naming gotcha:** controllers pass `req.learnerId` (via `studyUserId(req)`) into service functions whose parameter is named `userId`; those queries target learner-keyed tables. Account-level code (book access, billing) uses the real account id.
- Study endpoints return 409 `请先添加学生` when the account has no learner.

### Backend layering

- `server/src/server.ts` is the process entry: it calls `createApp()`, listens on `0.0.0.0`, and runs `bootstrap()`. `server/src/app.ts` exports `createApp()` and mounts `/api/auth`, `/api/vocab`, `/api/training`, `/api/chat`, `/api/books`, `/api/stats`, `/api/admin`, `/api/ops`, `/api/tts`, `/api/speech`, `/api/typing`, `/api/screening`, `/api/chinese`, `/api/billing`, `/api/push`, `/api/entitlements`, `/api/zhidou`, `/api/class`, plus `/api-docs` in non-production only; it does not listen, so integration tests can import it directly. `server/src/admin-app.ts` + `admin-server.ts` expose the admin API (same code/Dockerfile, separate image tag and process) and `bootstrapAdmin()`.
- Routes (`server/src/routes/*`, `server/src/chinese/chinese.routes.ts`) → controllers → services; Prisma singleton is `server/src/prisma/client.ts`.
- Input validation is zod-based: schemas live in `server/src/validation/schemas.ts`, `validateBody` / `validateQuery` in `server/src/validation/validate.ts`, and the OpenAPI document in `server/src/validation/openapi.ts`. Add a schema and register the path when touching a core endpoint; invalid input returns 400 with `{ success: false, code: 'INVALID_REQUEST', details }`.
- Frontend DTOs are generated from the same spec: `npm run gen:api` writes `appx/types/api-generated.ts`; response schemas live in `server/src/validation/responses.ts`. CI regenerates and fails if the tracked file is stale. `npm run openapi:check` verifies every mounted `/api` route is either registered in the spec or listed in the allowlist of `server/scripts/check-openapi-coverage.ts` (and fails on spec entries without a route).
- Responses are generally `{ success, data, error }`; errors go through `middleware/error.ts` and use `{ success: false, error, code, details? }` (`apiErrorBody`). The client treats 401 as session expiry (with refresh-retry) and 403 as `BOOK_LOCKED` / `PERMISSION_DENIED`.
- Express 4 does not catch rejected promises from async route handlers. Wrap them with `asyncHandler` from `server/src/utils/async-handler.ts` (or catch and call `next(error)`); unknown routes return the JSON `{ success: false, error: 'Not found', code: 'NOT_FOUND' }` envelope.
- Routers are mounted at both `/api` and `/api/v1`; `/api` remains the compatibility surface. `POST /training/practice` and `/training/session/complete` accept an optional `Idempotency-Key` header (10 min; Redis via `REDIS_URL`, memory fallback).
- Observability: `middleware/request-context.ts` generates or forwards `X-Request-Id`; `middleware/access-log.ts` emits JSON `http_request` records (method, path, status, duration, user/learner; skips `/health`, `/ready`, `/metrics`, `/api-docs`); `errorMiddleware` logs 4xx/5xx with request id and stack. `GET /metrics` exports Prometheus counters/histogram (optional `METRICS_TOKEN`). `server.ts` handles SIGTERM/SIGINT and disconnects Prisma. Set `SENTRY_DSN` to report 5xx to Sentry/APM (`server/src/instrument.ts`). `NODE_ENV=test` silences structured logs.
- Public routes: `GET /api/books`, `GET /api/chinese/meta`, `GET /api/tts`, `POST /api/auth/register|login|refresh`, `GET /api/auth/wechat/url|callback`, `POST /api/auth/wechat/exchange`, `POST /api/auth/wechat` (mini-program; `WECHAT_LOGIN_STUB=true` outside production stubs a missing MP secret), `GET|POST /api/wechat/oa/webhook` (服务号消息回调，`WECHAT_OA_TOKEN` 验签，XML 明文), plus `/`, `/health`, `/ready`. Everything else under `/api` requires a Bearer token. Web WeChat login (PC 网站应用扫码 + 微信内公众号授权) and WeChat JSAPI pay are documented in `doc/wechat-login.md` / `doc/wechat-pay.md`; 服务号菜单、关注欢迎语与后台「客服消息」见 `doc/wechat-oa.md`（`npm run wechat:oa-menu` 发布菜单，`admin/` 的 `WechatService.vue` 查看并回复留言）。
- After `listen`, startup runs `ensureAdminUser()` (env `ADMIN_USERNAME`/`ADMIN_PASSWORD`), `initVocabulary()`, `initBooks()` (sync built vocabulary JSON into DB, skipping books whose counts already match), then `seedChineseIfEmpty()`.

### English learning domain

- `Vocabulary` is keyed by `(word, senseKey)`: the default sense uses `senseKey = ''` and keeps the historical ID (`vocabularyContentId(word)`), while strong heteronyms registered in `server/data/runtime/english/heteronyms.json` (e.g. month senses, `china#country` vs porcelain `china`) get their own row/ID (`vocabularyContentId(word, senseKey)`) and independent FSRS/score history. Old KEW senseKeys (e.g. `fly#v`) are gloss hints only and must not split identity; `npm run test:vocabulary` enforces the month/strong-heteronym coverage, and `content:normalize-senses` merges legacy hint rows back into defaults. Each row carries the canonical book meaning/examples (`bookMeaning`, `exampleItems`); `BookVocabulary` is the per-book link with sort order and only optional per-book overrides (`meaning` / `exampleItems`, NULL means inherit). `displayWord`/`wordClass` are resolved from the registries during sync: `displayWord` is the UI headword (`May`, `Monday`, `YouTube`) while the stored `word` stays lowercase for IDs, audio and atlas keys; `wordClass` is the proper-noun category (`month`, `weekday`, `language`, `festival`, `country`, `place`, `brand`, …). API `exampleSentences` is derived from `exampleItems[].en`.
- Session selection modes live in `server/src/services/book.service.ts` (with scoring in `coverage.service.ts`): `coverage`, `smart`, `weak`, `review`, `unit`. `unit` order comes from the curriculum `units.json`.
- FSRS is in `server/src/services/review-engine.service.ts` (ts-fsrs, retention 0.9, learning steps `10m`/`1d`). State is per `(learnerId, wordId, type)` in `VocabularyStat`, where `type` ∈ `listening | speaking | reading | writing`. `/api/training/practice` updates FSRS and appends `TrainingRecord`; the stat counters are display caches, `TrainingRecord` is the source-of-truth stream.
- `/api/training/session/complete` updates `BookStudyProgress` and `DailyStudyLog` (daily word count + streak).
- Daily review aggregation: `server/src/services/daily-review.service.ts` + `zy_log_daily_word_review` aggregate per `(learnerId, wordId, skill, date)`. New-today words keep immediate FSRS; **review words** (prior practice before today) don't advance FSRS per answer—they settle once per day as Good (clean first try and last correct), Hard (corrected later), or Again (last attempt still wrong). Settlement runs at session completion, typing round end (`POST /api/typing/reviews/flush`), and lazily when a smart queue loads. Smart queues exclude words whose day's last attempt is correct and prioritize words still wrong that day, so a word answered right does not repeat the same day while a wrong one can be remediated. Screening answers write a pre-settled daily row: the screening itself applies FSRS once, Hard/Again remain in the remedial queue, and later same-day smart answers do not advance FSRS again.
- User-facing word “memory battery” sits beside FSRS: `zy_usr_vocabulary_stat.score` / `zy_usr_typing_mode_stat.score` keep a per-skill peak 0–100 (first success 60×activity-weight, then +10~16 by correct count that day, Hard +5, −10 on a miss), settled once per day from `zy_log_daily_word_review` (`daily_score` is the live 0–100 today score, `score_settled_at` gates the lifetime event). The displayed battery = peak × (R−0.9)/0.1, i.e. full after review and draining to 0 at due; total = 0.9×recognition + 0.1×spelling (`zy_usr_word_score.score` is the word-level peak, 知语分 = Σ peak, non-decaying). `GET /api/vocab/scores` and map endpoints return `battery` for the ring. When score rules change, bump `WORD_SCORE_RULE_VERSION` in `server/src/services/word-score-backfill.ts`: the student API backfills history in the background after startup, once per version (marker in `zy_sys_setting`), so deployment needs no manual command; `npm run backfill:word-scores` re-runs it locally. See `doc/word-score.md`.
- Billing/membership: entitlements are the authorization source of truth (`server/src/entitlements/`): `Permission` catalog → `PlanPermission` mapping → `Subscription` / `EntitlementGrant` → `UsageCounter`, with `CreditWallet`/`CreditLedger` for AI points. `GET /api/entitlements` returns the account snapshot; routes use `requirePermission` (e.g. `english.books.all`, `english.recognition`, `english.typing`, `english.article`, `chinese.courses`, `ai.chat.text`, `ai.speech.assess`, `stats.weekly`). The `free` plan is an implicit baseline; paid grants override it. Plans: active English core replaces legacy `premium_*` (kept inactive for history); Chinese/math/SVIP/AI packs are seeded inactive until their feature ships. Billing APIs: `GET /api/billing/plans`, `POST /api/billing/orders` (2h pending-order reuse/expiry), `GET /api/billing/orders/:id` (WeChat pending orders sync-query WeChat), `POST /api/billing/orders/:id/wechat-pay` (Native/H5 web WeChat Pay), `POST /api/billing/orders/:id/close`, `POST /api/billing/orders/:id/pay` (mock only), and admin-only `POST /api/admin/billing/orders/:id/refund`. `PAYMENT_PROVIDER=wechat` requires the full `WECHAT_PAY_*` merchant config; payment creates subscription + grants from the order's plan snapshot and still mirrors `User.plan`/`planExpiresAt` for English for backward compatibility. Full refunds revoke the order's subscription/grants (and claw back credit-pack points) via `PaymentRefund` + `refundedCents` reservation. The webhooks `POST /api/billing/wechat/notify` and `/api/billing/wechat/refund-notify` are public but verify the WeChat platform signature, decrypt the resource, check mchid/appid/amount, and dispatch to idempotent `fulfillPaymentOrder` / refund settlement; raw JSON is captured by the `express.json` verify hook. Admin APIs grant/revoke permissions, adjust plans, and grant AI credits. See `doc/entitlements.md` and `doc/wechat-pay.md`. Push tokens via `POST/DELETE /api/push/register`.
- Membership/access is in `book-access.service.ts` (admin OR active premium OR free book OR unlock).

### Typing / keyboard practice (拼读)

- Deliberately separate from the four training types: FSRS cards live in `TypingModeStat` (modes `follow`, `dictation`, `self`, `recall`) and `ArticleSentenceCard` (sentences from articles), not `VocabularyStat.writing`.
- `LearnerWordMark` stores favorite / skip-mastered / wrong-book flags. User-created word lists/articles are **removed and their tables/fields dropped**: `PracticeList`, `PracticeListItem`, `PracticeArticle`, `BookWordCheck` and `Vocabulary.ownerLearnerId` no longer exist. Built-in `practice-articles` remain and use `ArticleSentenceCard` for sentence practice/review.
- Queue selection is pure logic in `server/src/services/typing-logic.ts` (sources: `smart`, `wrong`, `favorite`, `random`); scheduling reuses the FSRS engine via `typing-schedule.ts`. The frontend engine is in `appx/typing-engine/` (token parsing, normalization, live char marks, sounds).

### Chinese (语文) domain

- Content packs in `server/data/runtime/chinese/packs/*.json` are registered in `server/src/chinese/materials.ts` and synced into `zy_cf_chinese_resource` → `zy_cf_chinese_published` point cards; user imports go through a draft/publish flow (`drafts.ts`, statuses `draft | published | discarded`). Entries and grade/level links use `zy_cf_chinese_entry`, `zy_cf_chinese_entry_grade`, `zy_cf_chinese_entry_level`. Official bundles generated at startup live under `server/data/artifacts/chinese/official` (gitignored, not shipped).
- Courses (`zy_usr_chinese_course`) filter published cards by kind/level/grade/difficulty. Daily planning/queue is in `course.service.ts` + `schedule.ts`; study modes `learn | test | recite | filter` are in `study-modes.ts` (test cannot reveal answers; recite does not update SM-2).
- Scheduling uses SM-2 (`server/src/chinese/sm2.ts`), completely separate from English FSRS. Answer grading is Levenshtein-based in `grade.ts` (quality 1/3/5).
- Idioms: `server/data/build/chinese/idioms/` is the source of truth. Edit the split source files, run `cd server && npm run build:idioms`, then `npm run audit:idioms` (must be zero errors), then sync through `/api/chinese/resources/*` (`sync-all` / `sync-incremental` / `:id/sync`). The build writes the committed runtime release `server/data/runtime/chinese/idioms/generated/小学成语_发布包.json` — never hand-edit it.

### Frontend

- `appx/main.ts` creates the uni-app x app with Pinia. `appx/pages.json` defines pages and the tabBar; `appx/App.uvue` holds global styles and the PC shell.
- **API client:** `appx/services/client.ts` is the request wrapper (base URL from `appx/config/env.ts`, 401 refresh-and-retry, session-expired handling, 403 `BOOK_LOCKED` / `PERMISSION_DENIED`). Domain wrappers sit beside it in `appx/services/` (`auth.ts`, `learning.ts`, `speech.ts`, `typing.ts`, `chinese.ts`, `chat.ts`, `billing.ts`, `screening.ts`, `entitlements.ts`, `admin.ts`, `class.ts`, `zhidou.ts`). Base URL comes from `getApiBaseUrl()` in `appx/config/env.ts`: same-origin `/api` on H5 (HBuilderX proxy in dev, Nginx in prod), otherwise `LAN_API_BASE` (overridable via stored `appxApiBase` or runtime `/config.json`). Token storage goes through `appx/platform/storage.ts`.
- **Platform layer:** `appx/platform/` is the cross-platform boundary: `runtime.ts` (h5 / mp-weixin / app detection), `storage.ts` (uni storage + token helpers), `recorder.ts` (recording), `stream.ts` (chat streaming / SSE), `assets.ts` (asset URL + JSON loading from `getAssetBaseUrl()`), `audioAssets.ts` (word/example audio indexes on the static host), `audioNew.ts`, `tts.ts` (playback via `uni.createInnerAudioContext` + H5 gesture unlock), `window.ts` (window size / resize / keydown listeners / external redirect / root CSS variables). New code should import these adapters instead of calling `fetch`, `MediaRecorder`, `window`, `document`, or `uni.getSystemInfoSync` directly; `npm run lint:appx` (`.eslintrc.appx.cjs`) enforces this for pages/components/services/stores/utils/typing-engine.
- **Static assets:** small always-needed files live in `appx/static/`. Large assets (atlas images, audio) are served from COS: `appx/config/env.ts` holds the default `LAN_ASSET_BASE` and `AUDIO_ROOT`; the runtime `/config.json` (`assetBase`, `audioRoot`) overrides them without rebuilding. Local dev can serve the gitignored `assets/` folder through `npm run appx:assets` (`scripts/dev/appx-assets.mjs`, port 5174) by flipping `DEV_USE_LOCAL_ASSET_SERVER` in `appx/config/env.ts`. `npm run atlas:index` (`scripts/content/build-atlas-index.mjs`) rebuilds `assets/atlas/word-to-id.json`; `AUDIO_ROOT` maps to `audio/<AUDIO_ROOT>/...`. See `doc/asset-loading.md`.
- **Stores:** `appx/stores/user.ts` (session, active learner, subject/role switching), `appx/stores/entitlements.ts` (loads `/api/entitlements`; `has(key)`/`remaining(key)`/`credits`/`subscriptions`), and `appx/stores/vocabulary.ts` (current book, session loading, progress/due counts, maps). New UI checks must use entitlement keys (`appx/utils/permissions.ts`), not `userStore.plan === 'premium'`.
- **Route guards:** `appx/utils/subject.ts` exposes `requireEnglishStudent()` / `requireChineseStudent()` / `goToLanding()`; accounts without a role or learners are sent to `appx/pages/family/students.uvue` (role picker in `appx/pages/family/roles.uvue`).
- **PC shell:** on wide screens `appx/components/StudentNav.uvue` is the left rail and `appx/App.uvue` reserves 200px. Change only the task page unless the task is the shell. See `doc/pc-shell-layout.md`.
- **Theming:** colors must come from `--pc-*` CSS variables (defaults in `appx/App.uvue`, applied by `appx/utils/theme.ts` — `APPX_THEMES`, `applyTheme`, `initTheme`). Do not hardcode `#fff`/`#000` or bypass layers; see `doc/theme-layers.md`.
- Training and typing pages live under `appx/pages/`. Keep new pure logic in `appx/utils/` when a page file is already large.
- Primary-school article pages (`appx/pages/primary/*`) read bundled JSON from `appx/data/primary/`; word training still goes through the API.
- Admin web lives in `admin/` (`src/App.vue`, `Board.vue`, `Users.vue`, `Classes.vue`, `Config.vue`, `Feedback.vue`, `WechatService.vue`, `api.ts`), built with Vite (`admin/vite.config.ts`, `/api` proxied to `127.0.0.1:3005`, port 5081).

### Content data pipelines

- **English vocabulary:** `build/` is the only manual maintenance layer and `runtime/` is generated output that must not be edited by hand. Dictionary sources live under `server/data/build/english/senses/`: `words/` (alphabetic shards), `phrases/` (alphabetic shards), `letters/letters.json` (a–z), and `phonics/` (`phonemes.json` plus `letter-combinations.json` covering all observed sound units and spellings). `loadSourceSenses()` reads the first three categories; the phonics source is separate from sense lookup and is copied to `runtime/english/phonics`. Source dictionary shards use alphabetical prefix paths (two letters by default; one more letter while a prefix exceeds 500 entries), never hashes. Human-maintained syllable splits live in `server/data/build/english/syllables/{words,phrases}/{a-z,_}.txt`, one `entry<TAB>syllable-or-phrase-split<TAB>phonetic` line per entry (for example `banana<TAB>ba·na·na<TAB>bə·ˈnɑː·nə`); use `·` only for syllable boundaries so word hyphens such as `T-shirt` remain unambiguous. Single letters are not duplicated there. `cidian:build` validates them, writes `runtime/english/syllables`, and `lookupWordEnrichment()` overlays them over generated enrichment. Book sources live in `server/data/build/english/books` and contain only metadata, unit plans, learning order, and optional `word#senseKey` selection hints—no meanings, phonetics, or examples. Layout: `k12/{pep,jt,jj}/` for K12 editions, `series/{xsw,reading-explorer,oxford-discover,power-up}/`, `exam/{mse,cnexam}/`, `graded/kew/`, and `zhiyu/`. Heteronym and proper-noun registries are authored at `build/english/heteronyms.json` and `build/english/proper-nouns.json`. Run `cd server && npm run english:build` (or `cidian:build` then `cishu:build`) to generate the flat runtime senses pack, runtime phonics, syllable overrides, registries, and the classified `runtime/english/books` tree plus `manifest.json`. Server code reads only runtime data; `loadBook()` resolves the classified book path, and meanings are hydrated from the runtime dictionary. After a rebuild, sync with `npm run tongbu:cishu -- --force <code>` when DB content changed, then run `npm run test:vocabulary`. Strong homographs use `word#senseKey` refs such as `may#month`; a heteronym may set `displayCase`/`display`/`wordClass` and `atlasId` as before. `build/english/sources` has been removed (meanings live only in `senses`; raw downloads stay under `downloads/`), and `build/english/zhiyuwords.sqlite` is a local/gitignored reference DB for the sqlite audit/import commands.
- **Textbooks:** `npm run kb:rebuild` (Python PDF extraction + import) updates unit/textbook overlays from local PDFs in gitignored directories. Never commit extracted copyrighted textbook text; see `.gitignore` and `server/data/downloads/english/kb/README.md`.
- **`server/data` lifecycle:** `runtime/{english,chinese}` is tracked and shipped; `build/{english,chinese}` is tracked but not shipped; `downloads/` (raw/private files, textbook PDFs, dictionary caches) and `artifacts/` (reports, audio releases, TTS exports/cache, generated Chinese official packs) are gitignored and excluded from Docker. `server/src/data/paths.ts` is the single path entry; see `server/data/README.md`.

### AI, TTS, ASR

- Chat: `/api/chat/send` and `/api/chat/stream` (SSE, not WebSocket). The LLM is OpenAI-compatible, configured by `OPENAI_API_KEY`/`DEEPSEEK_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`; without a key a deterministic fallback reply is used. Chat context injects learner/book vocabulary; challenge mode records matched words.
- TTS: `GET /api/tts?word=...` serves **pre-rendered audio only**. With `TTS_ASSET_BASE_URL` set, manifest hits return a short-cacheable 302 to that static root (COS/CDN) and misses return 404; without it, the local pre-rendered file is streamed and misses return 404. The request path never synthesizes on demand or reads `tts-cache`. The asset generator (`cd server && npm run tts:assets -- [--dry-run|--kind words|examples|all|--limit N|--profile <id>]`) writes `<profile>/word-index.json` and sharded `<profile>/examples-index/*.json`; APPX loads `profiles.json` + the word index and on-demand example shard (`appx/platform/audioAssets.ts`), playing words and examples directly from the static host; `/api/tts` is only a fallback for index misses or direct playback failures, and APPX skips playback on any failure. Profiles live in `server/src/data/audio-profiles.json`; the source list includes both global senses and `heteronyms.json` examples. `tts:verify` checks manifest/index/file consistency and optional remote HEADs; `tts:audit` and `tts:repair -- --report <report>` audit/repair generated audio. See `doc/audio-assets.md`.
- ASR: streaming session API; uses iFlytek (讯飞) when `XFYUN_*` is configured, otherwise a Whisper-compatible endpoint. Speech assessment is gated by `SPEECH_PASS_THRESHOLD`.

## Repo-specific notes

- All `server/src` sources, including `app.ts` and `server.ts`, are UTF-8 and editable normally.
- `doc/archive/PROJECT_PROGRESS*.md` are historical and stale (they describe a removed `mobile/` React Native app). Prefer `README.md`, `doc/project-overview.md`, and `doc/`.
- Search exclusions: `.npm-cache/` (a local npm cache in the repo root), `node_modules`, `server/data/build/english/senses`, `server/data/downloads/english/kb/md|downloads`, and `logs`.
- Vocabulary maps are served at `/api/vocab/maps/...`, not `/api/stats/...` (see `server/src/routes/vocab.routes.ts` and `appx/services/learning.ts`).
- Gitignored local data (textbook PDFs/Markdown, dictionary downloads, `.env*`, local passage overlays) must stay out of commits.

## Git workflow (from `.cursor/rules/git-commit-push.mdc`)

When the user says 「提交git」/「提交」 in a version-control context, execute without asking for confirmation:

1. Inspect `git status`, `git diff`, `git log -3`.
2. `git add -A`, excluding `.env`/secrets and stale build artifacts (e.g. `*-missing.txt`).
3. If git identity is unset, do **not** modify git config; commit with env vars `GIT_AUTHOR_NAME=lxm200806`, `GIT_AUTHOR_EMAIL=lxm200806@users.noreply.github.com`, and the same values for `GIT_COMMITTER_*`.
4. Write a concise 1–2 sentence commit message explaining why.
5. Immediately `git push -u origin HEAD`.
6. Report the commit hash, branch, and push result.

Never force-push `main`/`master`.
