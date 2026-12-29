/** 环境变量配置。所有取值都有默认值，按需通过 docker run -e 覆盖。 */

export const DEFAULT_GROUP_ORDER = ['pep', 'jt', 'powerup_od', 'cambridge', 'kew', 'xsw']

function num(value, fallback, { allowZero = false } = {}) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  if (parsed < 0) return fallback
  if (parsed === 0 && !allowZero) return fallback
  return parsed
}

function bool(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase())
}

export function loadConfig(env = process.env) {
  const groups = String(env.BOT_GROUPS ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)

  return {
    /** 学员接口地址，如 https://tx.muxizhiyu.cn/api */
    apiBase: String(env.API_BASE ?? 'http://127.0.0.1:3005/api').replace(/\/+$/, ''),
    /** 账号用户名规则：prefix + 三位序号（与 seed-test-accounts CLI 一致） */
    prefix: String(env.BOT_PREFIX ?? 'bot').trim() || 'bot',
    count: Math.floor(num(env.BOT_COUNT, 200)),
    password: String(env.BOT_PASSWORD ?? 'ZhiyuBot@2026'),
    stateFile: String(env.BOT_STATE_FILE ?? '/data/bot-state.json'),
    timezone: String(env.BOT_TIMEZONE ?? 'Asia/Shanghai'),
    /** 每天允许开始学习的时间窗（本地小时，含起点不含终点） */
    startHour: Math.min(23, Math.max(0, Math.floor(num(env.BOT_START_HOUR, 6, { allowZero: true })))),
    endHour: Math.min(24, Math.max(1, Math.floor(num(env.BOT_END_HOUR, 22)))),
    /** 普通学生每天 30–60 分钟；一部分学生 60–120 分钟；封顶 2 小时 */
    minMinutes: num(env.BOT_MIN_MINUTES, 30),
    maxMinutes: num(env.BOT_MAX_MINUTES, 60),
    capMinutes: num(env.BOT_CAP_MINUTES, 120),
    longRatio: Math.min(1, Math.max(0, num(env.BOT_LONG_RATIO, 0.2, { allowZero: true }))),
    /** 同时学习的账号数 */
    concurrency: Math.floor(num(env.BOT_CONCURRENCY, 16)),
    /** 节奏倍率：1 = 真实学生节奏；测试时可调小加快 */
    paceScale: num(env.BOT_PACE_SCALE, 1),
    /** 登录节流：所有账号排队登录的间隔（95 秒/个 ≈ 5.3 小时登完 200 个；可调小加速） */
    loginIntervalMs: num(env.BOT_LOGIN_INTERVAL_MS, 95_000, { allowZero: true }),
    /** 后台控制通道：与 api 的 BOT_CONTROL_TOKEN 一致；留空 = 不启用后台控制 */
    controlToken: String(env.BOT_CONTROL_TOKEN ?? '').trim(),
    /** 拉控制 + 上报心跳的间隔（毫秒） */
    controlPollMs: Math.min(300_000, Math.max(3_000, Math.floor(num(env.BOT_CONTROL_POLL_MS, 15_000)))),
    tickMs: num(env.BOT_TICK_MS, 5_000),
    groups: groups.length > 0 ? groups : DEFAULT_GROUP_ORDER,
    /** 学完一本书的判定：词书覆盖率（%）达到该值即换下一本 */
    advanceCoveragePercent: Math.min(100, Math.max(1, num(env.BOT_ADVANCE_COVERAGE, 90))),
    /** 冒烟测试：只跑前 N 个账号的一小轮后退出 */
    once: bool(env.BOT_ONCE),
    onceAccounts: Math.floor(num(env.BOT_ONCE_ACCOUNTS, 2)),
    onceRounds: Math.floor(num(env.BOT_ONCE_ROUNDS, 2)),
    /** 只打印今日计划，不请求接口 */
    dryRun: bool(env.BOT_DRY_RUN)
  }
}
