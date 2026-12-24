import 'dotenv/config'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

export interface RateLimitSetting {
  /** 固定窗口长度，毫秒 */
  windowMs: number
  /** 窗口内允许的最大请求数 */
  max: number
  /** 触发限流时返回给客户端的提示 */
  message?: string
}

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

/**
 * 每个限流项可用 RATE_LIMIT_<KEY>_WINDOW_MS / RATE_LIMIT_<KEY>_MAX 覆盖。
 * 例如 RATE_LIMIT_AUTH_REGISTER_MAX=20。
 */
function setting(key: string, windowMs: number, max: number, message?: string): RateLimitSetting {
  return {
    windowMs: positiveInt(`RATE_LIMIT_${key}_WINDOW_MS`, windowMs),
    max: positiveInt(`RATE_LIMIT_${key}_MAX`, max),
    ...(message ? { message } : {})
  }
}

export const RATE_LIMITS = {
  authRegister: setting('AUTH_REGISTER', HOUR, 5, '注册请求过于频繁，请稍后再试'),
  authLogin: setting('AUTH_LOGIN', 15 * MINUTE, 10, '登录尝试过于频繁，请稍后再试'),
  authRefresh: setting('AUTH_REFRESH', 15 * MINUTE, 60),
  authPassword: setting('AUTH_PASSWORD', HOUR, 10, '修改密码过于频繁，请稍后再试'),
  authWechat: setting('AUTH_WECHAT', HOUR, 10, '微信登录请求过于频繁，请稍后再试'),
  authWechatWeb: setting('AUTH_WECHAT_WEB', HOUR, 60, '微信登录请求过于频繁，请稍后再试'),
  chat: setting('CHAT', MINUTE, 20),
  asrStart: setting('ASR_START', MINUTE, 10),
  asrChunk: setting('ASR_CHUNK', MINUTE, 600),
  asrEnd: setting('ASR_END', MINUTE, 30),
  speechTranscribe: setting('SPEECH_TRANSCRIBE', MINUTE, 20),
  speechAssess: setting('SPEECH_ASSESS', MINUTE, 20),
  // H5 now also routes words/examples through /api/tts for a unified voice;
  // keep enough headroom for preload + playback without encouraging abuse.
  ttsMinute: setting('TTS_MINUTE', MINUTE, 120),
  ttsHour: setting('TTS_HOUR', HOUR, 3000)
} as const
