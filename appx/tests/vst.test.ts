import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildBandRows,
  buildWrongRows,
  formatVstTime,
  optionClassFor,
  progressPct
} from '@/utils/vst-report'
import type { VstAnswerRecord, VstQuestionView, VstRadar } from '@/services/vst'

const client = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/services/client', () => ({ request: client.request }))

import { vstAPI } from '@/services/vst'

function question(over: Partial<VstQuestionView> = {}): VstQuestionView {
  return {
    index: 0,
    band: 3,
    word: 'abandon',
    wordId: 'id-abandon',
    meaningZh: '放弃；抛弃',
    options: ['放弃；抛弃', '在国外', '能力', '碎片'],
    audio: null,
    ...over
  }
}

function answer(over: Partial<VstAnswerRecord> = {}): VstAnswerRecord {
  return {
    index: 0,
    word: 'abandon',
    wordId: 'id-abandon',
    band: 3,
    optionIndex: 0,
    correctOption: 0,
    isCorrect: true,
    ...over
  }
}

function radar(over: Partial<VstRadar> = {}): VstRadar {
  return {
    score: 300,
    bands: [
      { band: 1, size: 861, asked: 8, correct: 6, acc: 0.7222, contribution: 622 },
      { band: 2, size: 1467, asked: 8, correct: 4, acc: 0.5, contribution: 734 },
      { band: 3, size: 1225, asked: 2, correct: 2, acc: 0.75, contribution: 919 },
      { band: 4, size: 2364, asked: 0, correct: 0, acc: 0, contribution: 0 },
      { band: 5, size: 6730, asked: 0, correct: 0, acc: 0, contribution: 0 }
    ],
    ...over
  }
}

describe('vst report helpers', () => {
  it('buildBandRows: null radar → 空数组', () => {
    expect(buildBandRows(null)).toEqual([])
  })

  it('buildBandRows: 按 band 升序，acc 取整百分比，条形宽度按最大贡献归一', () => {
    const rows = buildBandRows(radar())
    expect(rows.map(row => row.band)).toEqual([1, 2, 3, 4, 5])
    expect(rows[0].accPct).toBe(72)
    expect(rows[2].accPct).toBe(75)
    // band3 贡献最大（919）→ 100%；band1 622/919 ≈ 68%
    expect(rows[2].pct).toBe(100)
    expect(rows[0].pct).toBe(68)
    expect(rows[3].pct).toBe(0)
  })

  it('buildBandRows: 贡献全 0 时不除零', () => {
    const rows = buildBandRows(
      radar({ bands: [{ band: 1, size: 861, asked: 0, correct: 0, acc: 0, contribution: 0 }] })
    )
    expect(rows[0].pct).toBe(0)
  })

  it('buildWrongRows: 只留错题，按 index 回查中文义', () => {
    const rows = buildWrongRows(
      [
        answer({ index: 0, isCorrect: true }),
        answer({ index: 1, word: 'ability', wordId: 'id-ability', isCorrect: false, optionIndex: 2, correctOption: 0 }),
        answer({ index: 2, word: 'abroad', isCorrect: false, optionIndex: 1, correctOption: 1 })
      ],
      [question({ index: 1, word: 'ability', meaningZh: '能力' }), question({ index: 2, word: 'abroad', meaningZh: '在国外' })]
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ index: 1, word: 'ability', meaning: '能力', band: 3 })
    expect(rows[1].meaning).toBe('在国外')
  })

  it('buildWrongRows: 题目缺失 → meaning 空串', () => {
    const rows = buildWrongRows([answer({ isCorrect: false, optionIndex: 2 })], [])
    expect(rows).toEqual([{ index: 0, word: 'abandon', meaning: '', band: 3 }])
  })

  it('optionClassFor: 未答 → 空；答后 correct 优先于 wrong', () => {
    expect(optionClassFor(false, 0, 0, 2, false)).toBe('')
    expect(optionClassFor(true, 0, 0, 2, false)).toBe('correct')
    expect(optionClassFor(true, 2, 0, 2, false)).toBe('wrong')
    expect(optionClassFor(true, 1, 0, 2, false)).toBe('')
    // 答对时选中项即正确项
    expect(optionClassFor(true, 2, 2, 2, true)).toBe('correct')
  })

  it('progressPct: 边界与 clamp', () => {
    expect(progressPct(0, 0)).toBe(0)
    expect(progressPct(5, 40)).toBe(13)
    expect(progressPct(40, 40)).toBe(100)
    expect(progressPct(45, 40)).toBe(100)
  })

  it('formatVstTime: 本地 MM-DD HH:mm；空值/非法返回空串', () => {
    expect(formatVstTime(null)).toBe('')
    expect(formatVstTime('')).toBe('')
    expect(formatVstTime('not-a-date')).toBe('')
    const d = new Date(2026, 11, 27, 9, 5)
    expect(formatVstTime(d.toISOString())).toBe('12-27 09:05')
  })
})

describe('vstAPI wrapper', () => {
  beforeEach(() => {
    client.request.mockReset()
  })

  it('start: POST /vst/sessions 带 mode+flow', async () => {
    client.request.mockResolvedValue({ success: true, data: {} })
    await vstAPI.start({ mode: 'listening', flow: 'cat' })
    expect(client.request).toHaveBeenCalledWith('/vst/sessions', 'POST', {
      mode: 'listening',
      flow: 'cat'
    })
  })

  it('get: GET /vst/sessions/:id（id 编码）', async () => {
    client.request.mockResolvedValue({ success: true, data: {} })
    await vstAPI.get('sess 1/x')
    expect(client.request).toHaveBeenCalledWith('/vst/sessions/sess%201%2Fx', 'GET')
  })

  it('answer: POST /vst/sessions/:id/answers 带 index+optionIndex', async () => {
    client.request.mockResolvedValue({ success: true, data: {} })
    await vstAPI.answer('sess-1', { index: 3, optionIndex: 2 })
    expect(client.request).toHaveBeenCalledWith('/vst/sessions/sess-1/answers', 'POST', {
      index: 3,
      optionIndex: 2
    })
  })

  it('active: GET /vst/sessions/active', async () => {
    client.request.mockResolvedValue({ success: true, data: null })
    await vstAPI.active()
    expect(client.request).toHaveBeenCalledWith('/vst/sessions/active', 'GET')
  })

  it('list: GET /vst/sessions 拼接 status/limit 查询串', async () => {
    client.request.mockResolvedValue({ success: true, data: { total: 0, items: [] } })
    await vstAPI.list({ status: 'completed', limit: 5 })
    expect(client.request).toHaveBeenCalledWith(
      '/vst/sessions?status=completed&limit=5',
      'GET'
    )
    await vstAPI.list()
    expect(client.request).toHaveBeenLastCalledWith('/vst/sessions', 'GET')
  })

  it('abandon: POST /vst/sessions/:id/abandon', async () => {
    client.request.mockResolvedValue({ success: true, data: {} })
    await vstAPI.abandon('sess-1')
    expect(client.request).toHaveBeenCalledWith('/vst/sessions/sess-1/abandon', 'POST')
  })
})