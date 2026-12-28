#!/usr/bin/env ts-node
/**
 * VST 真实数据校准：用库里的已完成会话校验排序单调性、模型校准度和重测稳定性。
 *
 * 输出四组指标：
 *   1. 排序单调性——按难度层统计真实正确率，正确率应随难度单调下降；列出倒挂明显的词；
 *   2. 模型校准——把每题按「模型预测的答对概率」分桶，对比真实答对/答错/不认识比例；
 *   3. 作答习惯——不认识选项的使用比例、答错题里「选了选项但错」（滑手或猜）的占比；
 *   4. 重测稳定性——同一学生多次普通测试的分数差，以及第二次分数落在首次 90% 区间内的比例。
 *
 * 用法（server/ 下，读取 .env 的 DATABASE_URL）：
 *   node ./node_modules/ts-node/dist/bin.js --transpile-only scripts/vst-calibrate.ts
 *   ... --min-questions 30   （只统计答够这个题数的普通测试）
 *   ... --json report.json   （额外把明细写到 JSON）
 */
import fs from 'node:fs'
import prisma from '../src/prisma/client'
import { loadVstPool } from '../src/data/vocabulary/vst-pool'
import {
  answerInputs,
  fitVocabulary,
  levelAt,
  vstLevels,
  type VstAnswerRecord
} from '../src/services/vst-logic'

const args = process.argv.slice(2)
const valueOf = (flag: string) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const MIN_QUESTIONS = Math.max(10, Number(valueOf('--min-questions')) || 30)
const jsonPath = valueOf('--json')

const pool = loadVstPool()
const total = pool.words.length
const levels = vstLevels(total)

interface SessionRow {
  id: string
  learnerId: string
  mode: string
  flow: string
  score: number
  radar: unknown
  answers: unknown
  createdAt: Date
}

function parseAnswers(raw: unknown): VstAnswerRecord[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (item): item is VstAnswerRecord =>
      !!item && typeof item === 'object' && typeof (item as { word?: unknown }).word === 'string'
  )
}

function bucketOf(value: number, edges: number[]): number {
  for (let i = 0; i < edges.length - 1; i++) {
    if (value < edges[i + 1]) return i
  }
  return edges.length - 2
}

async function main() {
  const rows = await prisma.vstSession.findMany({
    where: { status: 'completed' },
    select: { id: true, learnerId: true, mode: true, flow: true, score: true, radar: true, answers: true, createdAt: true },
    orderBy: { createdAt: 'asc' }
  })
  console.log(`已完成会话 ${rows.length} 个（${rows.filter(r => r.flow === 'normal').length} 普通 / ${rows.filter(r => r.flow === 'deep').length} 深度）\n`)

  // ── 1. 排序单调性 ─────────────────────────────────────────────
  const bandAsked = levels.map(() => 0)
  const bandCorrect = levels.map(() => 0)
  const bandUnknown = levels.map(() => 0)
  const bandWrong = levels.map(() => 0)
  const wordAsked = new Map<string, { asked: number; correct: number }>()

  for (const row of rows) {
    for (const answer of parseAnswers(row.answers)) {
      const position = pool.positions.get(answer.word)
      if (position === undefined) continue
      const band = levelAt(total, position).band - 1
      bandAsked[band] += 1
      bandCorrect[band] += answer.isCorrect ? 1 : 0
      if (answer.optionIndex === -1) bandUnknown[band] += 1
      else if (!answer.isCorrect) bandWrong[band] += 1
      const stat = wordAsked.get(answer.word) ?? { asked: 0, correct: 0 }
      stat.asked += 1
      stat.correct += answer.isCorrect ? 1 : 0
      wordAsked.set(answer.word, stat)
    }
  }
  console.log('── 1. 排序单调性（按难度层）──')
  console.log('   层   范围      题数   答对率   不认识率   答错率')
  const bandRates: Array<{ band: number; rate: number }> = []
  for (const [h, level] of levels.entries()) {
    const n = bandAsked[h]
    if (!n) continue
    const rate = bandCorrect[h] / n
    bandRates.push({ band: h, rate })
    console.log(
      `  ${String(h + 1).padStart(2)}  ${String(level.from).padStart(5)}-${String(level.to).padStart(5)}  ${String(n).padStart(5)}  ${(rate * 100).toFixed(1).padStart(5)}%  ${((bandUnknown[h] / n) * 100).toFixed(1).padStart(7)}%  ${((bandWrong[h] / n) * 100).toFixed(1).padStart(6)}%`
    )
  }
  // 相邻层倒挂（答对率随难度升高反而升高）的比例
  let reversals = 0
  for (let i = 1; i < bandRates.length; i++) {
    if (bandRates[i].rate > bandRates[i - 1].rate + 0.02) reversals += 1
  }
  console.log(`相邻层答对率倒挂 ${reversals} 处（>2 个百分点即计入）`)
  // 与本地均值偏差大的词（疑似排序/释义问题）
  const meanRate = new Map<number, number>()
  for (const { band, rate } of bandRates) meanRate.set(band, rate)
  const anomalies: Array<{ word: string; asked: number; rate: number; expect: number; diff: number }> = []
  for (const [word, stat] of wordAsked) {
    if (stat.asked < 10) continue
    const position = pool.positions.get(word)!
    const band = levelAt(total, position).band - 1
    const expect = meanRate.get(band)
    if (expect === undefined) continue
    const rate = stat.correct / stat.asked
    if (Math.abs(rate - expect) > 0.3) anomalies.push({ word, asked: stat.asked, rate, expect, diff: rate - expect })
  }
  anomalies.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
  console.log(`\n与同层均值偏差 >30 个百分点的词 ${anomalies.length} 个（前 15）：`)
  for (const a of anomalies.slice(0, 15)) {
    console.log(`  ${a.word.padEnd(14)} 题数 ${String(a.asked).padStart(3)}  答对率 ${(a.rate * 100).toFixed(0)}%  同层期望 ${(a.expect * 100).toFixed(0)}%  偏差 ${a.diff >= 0 ? '+' : ''}${(a.diff * 100).toFixed(0)}pp`)
  }

  // ── 2. 模型校准 ─────────────────────────────────────────────
  console.log('\n── 2. 模型校准（普通测试按预测答对概率分桶）──')
  const normalRows = rows.filter(r => r.flow === 'normal' && parseAnswers(r.answers).length >= MIN_QUESTIONS)
  const DECILES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]
  const buckets = DECILES.slice(0, -1).map(() => ({ asked: 0, correct: 0, wrong: 0, unknown: 0 }))
  for (const row of normalRows) {
    const records = parseAnswers(row.answers)
    const inputs = answerInputs(pool.positions, records)
    if (inputs.length < MIN_QUESTIONS) continue
    const fit = fitVocabulary(total, inputs)
    for (const input of inputs) {
      const record = records.find(r => r.word === pool.words[input.position].word)
      if (!record) continue
      const k = fit.known(input.position)
      const predictedCorrect = k * 0.94 + (1 - k) * fit.guess * fit.hit
      const bucket = bucketOf(predictedCorrect, DECILES)
      buckets[bucket].asked += 1
      if (record.optionIndex === -1) buckets[bucket].unknown += 1
      else if (record.isCorrect) buckets[bucket].correct += 1
      else buckets[bucket].wrong += 1
    }
  }
  console.log(`参与校准的普通测试 ${normalRows.length} 个（每题按模型预测答对概率入桶）`)
  console.log('  预测答对概率   题数   真实答对   真实不认识   真实答错')
  for (const [i, bucket] of buckets.entries()) {
    if (!bucket.asked) continue
    console.log(
      `  ${(DECILES[i] * 100).toFixed(0).padStart(4)}–${(DECILES[i + 1] * 100).toFixed(0).padStart(3)}%  ${String(bucket.asked).padStart(6)}  ${((bucket.correct / bucket.asked) * 100).toFixed(1).padStart(6)}%  ${((bucket.unknown / bucket.asked) * 100).toFixed(1).padStart(8)}%  ${((bucket.wrong / bucket.asked) * 100).toFixed(1).padStart(7)}%`
    )
  }

  // ── 3. 作答习惯 ─────────────────────────────────────────────
  console.log('\n── 3. 作答习惯 ──')
  let allAnswers = 0
  let unknownCount = 0
  let wrongPicked = 0
  for (const row of rows) {
    for (const answer of parseAnswers(row.answers)) {
      allAnswers += 1
      if (answer.optionIndex === -1) unknownCount += 1
      else if (!answer.isCorrect) wrongPicked += 1
    }
  }
  if (allAnswers) {
    console.log(
      `  总作答 ${allAnswers}；不认识 ${((unknownCount / allAnswers) * 100).toFixed(1)}%；选了选项但答错 ${((wrongPicked / allAnswers) * 100).toFixed(1)}%（滑手或猜）`
    )
  } else {
    console.log('  还没有真实作答数据')
  }

  // ── 4. 重测稳定性 ─────────────────────────────────────────────
  console.log('\n── 4. 重测稳定性（同一学生多次普通测试）──')
  const byLearner = new Map<string, SessionRow[]>()
  for (const row of normalRows) {
    const list = byLearner.get(row.learnerId) ?? []
    list.push(row)
    byLearner.set(row.learnerId, list)
  }
  const deltas: number[] = []
  let covered = 0
  let coveredTotal = 0
  for (const [, list] of byLearner) {
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]
      const next = list[i]
      deltas.push(Math.abs(next.score - prev.score))
      const radar = prev.radar as { low?: number; high?: number } | null
      if (radar && typeof radar.low === 'number' && typeof radar.high === 'number') {
        coveredTotal += 1
        if (next.score >= radar.low && next.score <= radar.high) covered += 1
      }
    }
  }
  deltas.sort((a, b) => a - b)
  if (deltas.length) {
    const median = deltas[Math.floor(deltas.length / 2)]
    const p90 = deltas[Math.floor(deltas.length * 0.9)]
    console.log(`  重测对 ${deltas.length}（${byLearner.size} 个学生）：分数差中位 ${median}，P90 ${p90}`)
    if (coveredTotal) console.log(`  第二次分数落在首次 90% 区间内的比例：${((covered / coveredTotal) * 100).toFixed(1)}%（目标 ≥90%）`)
  } else {
    console.log('  没有多次普通测试的学生（数据积累后会给出重测信度）')
  }

  if (jsonPath) {
    fs.writeFileSync(
      jsonPath,
      JSON.stringify(
        {
          bands: bandRates.map(({ band, rate }) => ({ band: band + 1, asked: bandAsked[band], rate })),
          anomalies: anomalies.slice(0, 50),
          calibration: buckets.map((bucket, i) => ({
            predictedCorrect: [DECILES[i], DECILES[i + 1]],
            ...bucket
          })),
          retest: { pairs: deltas.length, median: deltas[Math.floor(deltas.length / 2)], covered: covered / Math.max(1, coveredTotal) }
        },
        null,
        2
      ),
      'utf8'
    )
    console.log(`\n明细已写入 ${jsonPath}`)
  }

  await prisma.$disconnect()
}

main().catch(async error => {
  console.error(error)
  await prisma.$disconnect()
  process.exit(1)
})
