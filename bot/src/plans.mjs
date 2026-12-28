/**
 * 书单分组与每日学习计划。
 *
 * 200 个测试账号按序号轮流分到 6 组书单（i % 6），每组从一年级/第一册开始往后学：
 * - pep：人教版 PEP，小学→初中→高中 全程
 * - jt：人教精通版，一年级→六年级
 * - powerup_od：剑桥 Power Up 0–4，学完接牛津 Oxford Discover Foundation–6
 * - cambridge：剑桥通用五级 MSE KET → PET
 * - kew：高频词 Seed Learning KEW 1200 → 4500 → 7200
 * - xsw：外研新思维 0–6
 */
import { DEFAULT_GROUP_ORDER } from './config.mjs'

export const BOOK_PLANS = {
  pep: [
    'pep-g1a-2024', 'pep-g1b-2025', 'pep-g2a-2025', 'pep-g2b-2026',
    'pep-g3a-2024', 'pep-g3b-2025', 'pep-g4a-2025', 'pep-g4b-2026',
    'pep-g5a-2026', 'pep-g5b-2027', 'pep-g6a-2027',
    'pep-j7a-2024', 'pep-j7b-2025', 'pep-j8a-2025', 'pep-j8b-2026',
    'pep-j9a-2026', 'pep-j9b-2027',
    'pep-s-b1', 'pep-s-b2', 'pep-s-b3', 'pep-s-x1', 'pep-s-x2', 'pep-s-x3', 'pep-s-x4'
  ],
  jt: [
    'jt-g1a-2024', 'jt-g1b-2025', 'jt-g2a-2025', 'jt-g2b-2026',
    'jt-g3a-2024', 'jt-g3b-2025', 'jt-g4a-2025', 'jt-g4b-2026',
    'jt-g5a-2026', 'jt-g6a-2027'
  ],
  powerup_od: [
    'pu-0', 'pu-1', 'pu-2', 'pu-3', 'pu-4',
    'od-f', 'od-1', 'od-2', 'od-3', 'od-4', 'od-5', 'od-6'
  ],
  cambridge: ['mse-ket', 'mse-pet'],
  kew: ['kew1200', 'kew4500', 'kew7200'],
  xsw: ['xsw-0', 'xsw-1', 'xsw-2', 'xsw-3', 'xsw-4', 'xsw-5', 'xsw-6']
}

export const GROUP_LABELS = {
  pep: '人教版',
  jt: '人教精通版',
  powerup_od: 'Power Up → Oxford Discover',
  cambridge: '剑桥 MSE KET/PET',
  kew: '高频词 KEW',
  xsw: '外研新思维'
}

/** 用户名规则，与 server/src/cli/seed-test-accounts.ts 保持一致。 */
export function usernameOf(prefix, index) {
  return `${prefix}${String(index).padStart(3, '0')}`
}

export function groupForIndex(index, groups = DEFAULT_GROUP_ORDER) {
  const list = groups && groups.length > 0 ? groups : DEFAULT_GROUP_ORDER
  return list[(index - 1) % list.length]
}

export function bookListOf(group) {
  const plan = BOOK_PLANS[group] ?? BOOK_PLANS[DEFAULT_GROUP_ORDER[0]]
  return plan
}

/** FNV-1a 32 位哈希 → [0,1)，用于按 (序号, 日期) 确定性生成计划。 */
export function hashFraction(...parts) {
  let h = 2166136261 >>> 0
  const text = parts.join('|')
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h / 4294967296
}

const partsFormatterCache = new Map()

function partsFormatter(timeZone) {
  let formatter = partsFormatterCache.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
    partsFormatterCache.set(timeZone, formatter)
  }
  return formatter
}

/** 某个时刻在目标时区的日期（YYYY-MM-DD）与当天第几分钟。 */
export function localParts(date, timeZone) {
  const parts = partsFormatter(timeZone).formatToParts(date)
  const read = type => Number(parts.find(part => part.type === type)?.value ?? '0')
  const hour = Math.min(23, Math.max(0, read('hour')))
  const minute = Math.min(59, Math.max(0, read('minute')))
  return {
    dateKey: `${String(read('year')).padStart(4, '0')}-${String(read('month')).padStart(2, '0')}-${String(read('day')).padStart(2, '0')}`,
    minuteOfDay: hour * 60 + minute
  }
}

/**
 * 当天学习计划（确定性：同一个账号同一天永远相同）：
 * - 80%（BOT_LONG_RATIO 可调）学生 30–60 分钟；其余 60–120 分钟，封顶 2 小时；
 * - 在 [startHour, endHour) 时间窗内随机分配开始时刻（按天错峰）。
 */
export function dailyPlan(config, index, dateKey) {
  const fLong = hashFraction('long', index, dateKey)
  const fTarget = hashFraction('target', index, dateKey)
  const fStart = hashFraction('start', index, dateKey)
  const minMinutes = Math.min(config.minMinutes, config.capMinutes)
  const maxMinutes = Math.min(config.maxMinutes, config.capMinutes)
  const targetMinutes =
    fLong < config.longRatio
      ? maxMinutes + fTarget * (config.capMinutes - maxMinutes)
      : minMinutes + fTarget * Math.max(0, maxMinutes - minMinutes)
  const windowStart = config.startHour * 60
  const windowEnd = Math.max(windowStart + 1, config.endHour * 60)
  const latestStart = Math.max(windowStart, windowEnd - targetMinutes)
  const span = Math.max(1, latestStart - windowStart + 1)
  return {
    targetMs: Math.round(targetMinutes * 60_000),
    startMinute: Math.floor(windowStart + fStart * span),
    spentMs: 0,
    done: false
  }
}
