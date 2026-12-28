import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MEMORY_PROFILES,
  MEMORY_TIERS,
  answerDelayMs,
  answerRecognition,
  answerTyping,
  chooseTypingMode,
  memoryScoreForIndex,
  mulberry32,
  profileForIndex,
  restDelayMs,
  rngFor,
  spellingLevel
} from '../src/sim.mjs'

const ordinary = MEMORY_PROFILES[8]

test('记忆力三档：9 / 8 / 6 分，确定分配到每个账号', () => {
  assert.deepEqual(MEMORY_TIERS, [9, 8, 6])
  const counts = { 9: 0, 8: 0, 6: 0 }
  for (let index = 1; index <= 200; index++) {
    const score = memoryScoreForIndex(index)
    assert.ok(score === 9 || score === 8 || score === 6)
    counts[score]++
    assert.equal(memoryScoreForIndex(index), score)
    assert.equal(profileForIndex(index), MEMORY_PROFILES[score])
  }
  // 每 20 个号 5 个 9 分 / 9 个 8 分 / 6 个 6 分 → 200 个号正好 50 / 90 / 60
  assert.deepEqual(counts, { 9: 50, 8: 90, 6: 60 })
})

test('随机数与作答延迟：确定性且在合理区间', () => {
  const a = rngFor(3, '2026-12-28')
  const b = rngFor(3, '2026-12-28')
  assert.deepEqual([a(), a(), a()], [b(), b(), b()])
  assert.ok(answerDelayMs(mulberry32(1)) >= 2500)
  assert.ok(restDelayMs(mulberry32(1)) >= 15_000)
})

test('小白新词答对率低；练熟后正确率明显上升', () => {
  const rnd = mulberry32(42)
  // 第一次见到的词：模拟 500 次，约四选一蒙对的 25%
  let firstCorrect = 0
  for (let i = 0; i < 500; i++) {
    const words = {}
    if (answerRecognition(words, `w${i}`, ordinary, rnd).isCorrect) firstCorrect++
  }
  assert.ok(firstCorrect / 500 < 0.35, `首见正确率 ${firstCorrect / 500}`)
  assert.ok(firstCorrect / 500 > 0.1)

  // 反复练同一个词：掌握度不断上升，正确率到 80% 以上
  const words = {}
  for (let i = 0; i < 50; i++) answerRecognition(words, 'w', ordinary, rnd)
  const mastery = words.w.r
  assert.ok(mastery > 0.8, `掌握度 ${mastery}`)
  let later = 0
  for (let i = 0; i < 200; i++) {
    const probe = { w: { r: mastery, s: 0 } }
    if (answerRecognition(probe, 'w', ordinary, rnd).isCorrect) later++
  }
  assert.ok(later / 200 > 0.8, `熟练后正确率 ${later / 200}`)

  // 认读的 familiar 自评随掌握度出现
  assert.equal(answerRecognition(words, 'fresh', ordinary, rnd).familiar, false)
  assert.equal(answerRecognition({ w: { r: 0.9, s: 0 } }, 'w', ordinary, rnd).familiar, true)
})

test('三档记忆力差异：同样练 N 遍，9 分记得最牢、6 分最慢', () => {
  const rnd = mulberry32(99)
  const masteryAfter = (score, encounters, wordsCount = 400) => {
    const profile = MEMORY_PROFILES[score]
    let total = 0
    for (let w = 0; w < wordsCount; w++) {
      const words = {}
      for (let i = 0; i < encounters; i++) answerRecognition(words, 'w', profile, rnd)
      total += words.w.r
    }
    return total / wordsCount
  }
  const m9 = masteryAfter(9, 8)
  const m8 = masteryAfter(8, 8)
  const m6 = masteryAfter(6, 8)
  assert.ok(m9 > m8 + 0.05, `9分 ${m9} vs 8分 ${m8}`)
  assert.ok(m8 > m6 + 0.05, `8分 ${m8} vs 6分 ${m6}`)
  // 6 分多练几遍（40 次）掌握度也能到 0.7 以上（实际约 0.77，比 8/9 分慢一截）
  assert.ok(masteryAfter(6, 40) > 0.7)
})

test('拼写比认读更难，反复练后拼写掌握度上升', () => {
  const rnd = mulberry32(7)
  let firstCorrect = 0
  for (let i = 0; i < 300; i++) {
    const w = {}
    if (answerTyping(w, 'w', ordinary, rnd).isCorrect) firstCorrect++
  }
  assert.ok(firstCorrect / 300 < 0.15)
  const words = {}
  for (let i = 0; i < 60; i++) answerTyping(words, 'w', ordinary, rnd)
  assert.ok(words.w.s > 0.8)
  assert.ok(words.w.r === 0) // 拼写不动认读掌握度
})

test('拼读模式随拼写掌握度从跟打转向默写/听写', () => {
  const rnd = mulberry32(11)
  const countMode = (level, mode) => {
    const words = { w: { r: 0, s: level } }
    let n = 0
    for (let i = 0; i < 200; i++) if (chooseTypingMode(words, rnd) === mode) n++
    return n
  }
  assert.equal(spellingLevel({}), 0)
  assert.ok(countMode(0, 'follow') > 150)
  assert.equal(countMode(0, 'recall') + countMode(0, 'dictation'), 0)
  assert.ok(countMode(0.8, 'follow') < 100)
  assert.ok(countMode(0.8, 'recall') + countMode(0.8, 'dictation') > 50)
})
