/**
 * 模拟「小学一年级小白」学生，记忆力分三档（9 / 8 / 6 分）：
 * - 9 分：聪明、记性好（约 25%）；学得快、忘得慢；
 * - 8 分：普通学生（约 45%）；
 * - 6 分：记性偏弱（约 30%），同一个词要多练几遍才记住。
 *
 * 每个词记两份掌握度 r（认读）/ s（拼写），0–1，初始 0（完全不会）：
 * - 认读和真实页面一样分两种：新词（!practiced）先看学习卡再四选一，靠瞬时记忆，
 *   首测答对率高（9/8/6 分 = study）；复习词（practiced）没有学习卡直接测，
 *   答对概率 = 0.25 + 斜率 × r（没掌握的词只有四选一蒙对的 25%）；
 * - 拼写按拼读方式给答对概率：跟写（单词可见照着打）≈95%；闪记（先看 0.85 秒再遮住）
 *   较高；默写（看中文拼）0.08 + 斜率 × s；听写（只听音）更难，随掌握度 s 上升；
 * - 答对：r += 增幅 × (1 − r)（9 分记得更快）；答错：r ×= 保留比例（9 分忘得更少）。
 */
import { hashFraction } from './plans.mjs'

/** 三档记忆力：分值 9 / 8 / 6，按 hash 分配（约 25% / 45% / 30%）。 */
export const MEMORY_TIERS = [9, 8, 6]

export const MEMORY_PROFILES = {
  9: {
    label: '聪明（9 分）',
    recognition: { slope: 0.82, gain: 0.42, keep: 0.85, study: 0.94 },
    typing: { slope: 0.9, gain: 0.42, keep: 0.92, follow: 0.97, self: 0.55 }
  },
  8: {
    label: '普通（8 分）',
    recognition: { slope: 0.75, gain: 0.35, keep: 0.8, study: 0.86 },
    typing: { slope: 0.85, gain: 0.35, keep: 0.88, follow: 0.95, self: 0.45 }
  },
  6: {
    label: '偏弱（6 分）',
    recognition: { slope: 0.68, gain: 0.28, keep: 0.72, study: 0.76 },
    typing: { slope: 0.75, gain: 0.3, keep: 0.83, follow: 0.9, self: 0.35 }
  }
}

export function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function rngFor(index, dateKey) {
  return mulberry32(Math.floor(hashFraction('rng', index, dateKey) * 4294967296))
}

/**
 * 账号的档位（与账号序号绑定，确定性）：每 20 个账号里
 * 5 个 9 分（聪明）、9 个 8 分（普通）、6 个 6 分（记性偏弱）→ 200 个号正好 50 / 90 / 60；
 * 用 ×7 打散槽位，避免相邻账号扎堆同一档，各组书单里也是三档混合。
 */
export function memoryScoreForIndex(index) {
  const slot = (Math.max(1, Math.floor(index)) * 7) % 20
  if (slot < 5) return 9
  if (slot < 14) return 8
  return 6
}

export function profileForIndex(index) {
  return MEMORY_PROFILES[memoryScoreForIndex(index)]
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value))
}

function readWord(words, wordId) {
  return words[wordId] ?? { r: 0, s: 0 }
}

/**
 * 认读一题：返回 { isCorrect, familiar }，并更新该词掌握度。
 * practiced=true（默认）：复习词直接检测，答对率 0.25 + 斜率 × r；
 * practiced=false：新词先学卡片再测，靠瞬时记忆，答对率 = study。
 */
export function answerRecognition(words, wordId, profile, rnd, { practiced = true } = {}) {
  const word = readWord(words, wordId)
  const rule = profile.recognition
  const p = practiced
    ? clamp(0.25 + rule.slope * word.r, 0.04, 0.97)
    : clamp(rule.study, 0.04, 0.97)
  const isCorrect = rnd() < p
  const familiar = word.r >= 0.55
  const r = isCorrect ? Math.min(1, word.r + rule.gain * (1 - word.r)) : word.r * rule.keep
  words[wordId] = { r, s: word.s }
  return { isCorrect, familiar }
}

/** 拼写答对概率：跟写≈照抄；闪记先看再默打；默写看中文拼；听写只听音（默认按默写算）。 */
function typingCorrectProbability(mode, rule, s) {
  switch (mode) {
    case 'follow':
      return clamp(rule.follow, 0.02, 0.99)
    case 'self':
      return clamp(rule.self + rule.slope * s, 0.05, 0.97)
    case 'dictation':
      return clamp(0.05 + rule.slope * 0.85 * s, 0.02, 0.93)
    default:
      return clamp(0.08 + rule.slope * s, 0.02, 0.96)
  }
}

/** 拼写一题：返回 { isCorrect }，并更新该词拼写掌握度。mode ∈ follow | self | recall | dictation。 */
export function answerTyping(words, wordId, profile, rnd, mode = 'recall') {
  const word = readWord(words, wordId)
  const rule = profile.typing
  const p = typingCorrectProbability(mode, rule, word.s)
  const isCorrect = rnd() < p
  const s = isCorrect ? Math.min(1, word.s + rule.gain * (1 - word.s)) : word.s * rule.keep
  words[wordId] = { r: word.r, s }
  return { isCorrect }
}

/** 全部词的平均拼写掌握度。 */
export function spellingLevel(words) {
  const list = Object.values(words)
  if (list.length === 0) return 0
  let sum = 0
  for (const word of list) sum += word.s ?? 0
  return sum / list.length
}

/**
 * 拼读方式随拼写掌握度变化：刚开始跟打（follow）多，
 * 熟了以后闪记（self）/ 默写（recall）/ 听写（dictation）多。
 */
export function chooseTypingMode(words, rnd) {
  const m = spellingLevel(words)
  const weights = {
    follow: 1.5 - m,
    self: 0.1 + m * 0.9,
    recall: Math.max(0, m - 0.15),
    dictation: Math.max(0, m - 0.25) * 0.8
  }
  const entries = Object.entries(weights).filter(([, w]) => w > 0)
  const total = entries.reduce((sum, [, w]) => sum + w, 0)
  let roll = rnd() * total
  for (const [mode, weight] of entries) {
    roll -= weight
    if (roll <= 0) return mode
  }
  return 'follow'
}

/** 每题作答前的思考时间（毫秒）：2.5–8 秒，像真人学生在点选项。 */
export function answerDelayMs(rnd) {
  return 2500 + rnd() * 5500
}

/** 两轮练习之间的休息时间：15–40 秒。 */
export function restDelayMs(rnd) {
  return 15_000 + rnd() * 25_000
}
