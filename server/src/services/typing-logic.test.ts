import { describe, expect, it } from 'vitest'
import { builtinArticles } from '../data/practice-articles'
import {
  answersMatch,
  aggregateLearnerHistory,
  articleKeyFor,
  buildTypingSmartCandidates,
  classifyTypingDayRows,
  defaultWordsBySpelling,
  emptyTypingFlags,
  liveMarks,
  mergeLexical,
  mergeModeStats,
  nextWrongBookState,
  normalizeTypingSessionInput,
  summarizeTypingBook,
  typingCandidateFrom,
  typingDayFlags,
  typingFlagsFrom,
  parseWordTokens,
  pickDueSentences,
  pickQueueIds,
  planSentenceEdit,
  sentenceIsDue,
  splitPieces,
  splitSentences,
  wordsForWrongBook,
  type QueueCandidate,
  type TypingMarkFlags
} from './typing-logic'

function row(partial: Partial<QueueCandidate> & Pick<QueueCandidate, 'id'>): QueueCandidate {
  return {
    sortOrder: 0,
    practiced: false,
    dueMs: null,
    recentLapse: false,
    inWrongBook: false,
    favorite: false,
    skipMastered: false,
    ...partial
  }
}

describe('typing queue', () => {
  const candidates = [
    row({ id: 'new', sortOrder: 1 }),
    row({ id: 'due', sortOrder: 2, practiced: true, dueMs: 50 }),
    row({ id: 'lapse', sortOrder: 3, practiced: true, dueMs: 10, recentLapse: true }),
    row({ id: 'later', sortOrder: 0, practiced: true }),
    row({ id: 'skip', sortOrder: 4, practiced: true, dueMs: 1, skipMastered: true, inWrongBook: true, favorite: true }),
    row({ id: 'wrong', sortOrder: 5, inWrongBook: true, practiced: true }),
    row({ id: 'star', sortOrder: 6, favorite: true })
  ]

  it('orders smart practice as lapse, due, unseen, then the rest, and skips mastered', () => {
    expect(pickQueueIds(candidates, 'smart', 10)).toEqual(['lapse', 'due', 'new', 'star', 'later', 'wrong'])
  })

  it('skips mastered words in the wrong-word and favorite sources by default', () => {
    expect(pickQueueIds(candidates, 'wrong', 10)).toEqual(['wrong'])
    expect(pickQueueIds(candidates, 'favorite', 10)).toEqual(['star'])
    expect(pickQueueIds(candidates, 'wrong', 10, { includeMastered: true })).toEqual(['skip', 'wrong'])
    expect(pickQueueIds(candidates, 'favorite', 10, { includeMastered: true })).toEqual(['skip', 'star'])
  })

  it('shuffles random practice with the injected random source', () => {
    const values = [0.9, 0, 0]
    expect(pickQueueIds(candidates.filter(item => !item.skipMastered), 'random', 2, {
      random: () => values.shift() ?? 0
    })).toEqual(['due', 'lapse'])
  })
})

describe('typing same-day role', () => {
  it('先错后对可以再出现，一次选对要排除，答错必须再出现', () => {
    expect(typingDayFlags(true, true)).toEqual({ must: false, exclude: false, weak: true })
    expect(typingDayFlags(true, false)).toEqual({ must: false, exclude: true, weak: false })
    expect(typingDayFlags(false, true)).toEqual({ must: true, exclude: false, weak: false })
  })
})

describe('typing text', () => {
  it('graduates a wrong-book word after three consecutive correct answers', () => {
    expect(nextWrongBookState({ inWrongBook: false, wrongStreak: 0 }, false)).toEqual({
      inWrongBook: true,
      wrongStreak: 0,
      graduated: false
    })

    let state = { inWrongBook: true, wrongStreak: 0 }
    state = nextWrongBookState(state, true)
    expect(state).toEqual({ inWrongBook: true, wrongStreak: 1, graduated: false })
    state = nextWrongBookState(state, true)
    expect(state).toEqual({ inWrongBook: true, wrongStreak: 2, graduated: false })
    expect(nextWrongBookState(state, true)).toEqual({ inWrongBook: false, wrongStreak: 0, graduated: true })
  })

  it('resets the streak when a wrong-book word is answered incorrectly again', () => {
    expect(nextWrongBookState({ inWrongBook: true, wrongStreak: 2 }, false)).toEqual({
      inWrongBook: true,
      wrongStreak: 0,
      graduated: false
    })
  })

  it('parses a pasted word list once per spelling', () => {
    expect(parseWordTokens('Apple, apple; mother-in-law\ndon’t 123')).toEqual([
      'apple',
      'mother-in-law',
      "don't"
    ])
  })

  it('splits articles into sentences and keeps titles like Mr.', () => {
    expect(splitSentences('Cats sleep. Dogs run!\nBirds fly')).toEqual([
      'Cats sleep.',
      'Dogs run!',
      'Birds fly'
    ])
    expect(splitSentences('Mr. Bennet waited on Mr. Bingley. Then he went home.')).toEqual([
      'Mr. Bennet waited on Mr. Bingley.',
      'Then he went home.'
    ])
  })

  it('keeps a Chinese translation line for sentence pairing', () => {
    expect(splitPieces('猫在睡觉。\n狗在跑！')).toEqual(['猫在睡觉。', '狗在跑！'])
  })

  it('compares answers without case or extra spaces', () => {
    expect(answersMatch('Apple', ' apple, ', 'word')).toBe(true)
    expect(answersMatch('Apple', 'apply', 'word')).toBe(false)
    expect(answersMatch('Cats  sleep.', 'cats sleep.', 'sentence')).toBe(true)
  })

  it('marks the typed prefix against the shown word', () => {
    expect(liveMarks('Cat', 'cx')).toEqual([
      { ch: 'C', kind: 'ok' },
      { ch: 'a', kind: 'bad' },
      { ch: 't', kind: 'pending' }
    ])
  })
})

describe('mergeLexical', () => {
  it('keeps book values and fills missing fields from the extra source', () => {
    expect(mergeLexical(
      { phoneticUk: '', phoneticUs: 'old', synonyms: 'book-syn' },
      { phoneticUk: 'uk-only', synonyms: '' }
    )).toEqual({
      phoneticUk: 'uk-only',
      phoneticUs: 'old',
      synonyms: 'book-syn',
      roots: '',
      etymology: '',
      phrases: ''
    })
  })
})

describe('article sentence reviews', () => {
  const now = new Date('2026-05-01T00:00:00Z').getTime()

  it('queues only sentences that are already due', () => {
    const cards = [
      { articleKey: 'builtin:library-rain', sentenceIndex: 1, practiceCount: 0, due: new Date(now - 1000), recentLapse: false },
      { articleKey: 'builtin:library-rain', sentenceIndex: 0, practiceCount: 2, due: new Date(now - 5000), recentLapse: false },
      { articleKey: 'user:a', sentenceIndex: 0, practiceCount: 1, due: new Date(now + 60000), recentLapse: false },
      { articleKey: 'user:a', sentenceIndex: 1, practiceCount: 1, due: new Date(now + 60000), recentLapse: true }
    ]
    expect(sentenceIsDue(cards[0], now)).toBe(false)
    expect(pickDueSentences(cards, now, 10).map(card => `${card.articleKey}#${card.sentenceIndex}`)).toEqual([
      'builtin:library-rain#0',
      'user:a#1'
    ])
  })

  it('pairs every built-in sentence with one translation line', () => {
    expect(builtinArticles.length).toBeGreaterThan(0)
    for (const article of builtinArticles) {
      const sentences = splitSentences(article.body)
      const translated = splitPieces(article.translation)
      expect(sentences.length).toBeGreaterThan(1)
      expect(translated).toHaveLength(sentences.length)
    }
  })

  it('keeps built-in keys separate from a learner article id', () => {
    expect(articleKeyFor('builtin:alice-bank').key).toBe('builtin:alice-bank')
    expect(articleKeyFor('article-1')).toEqual({
      key: 'user:article-1',
      builtinKey: null,
      userId: 'article-1'
    })
  })
})

describe('article edits', () => {
  const cards = [
    { sentenceIndex: 0, text: 'Cats sleep.', due: 'keep-a', stability: 4 },
    { sentenceIndex: 1, text: 'Dogs run.', due: 'keep-b', stability: 2 },
    { sentenceIndex: 2, text: 'Birds fly.', due: 'keep-c', stability: 9 }
  ]

  it('keeps the schedule of sentences whose text did not change', () => {
    const plan = planSentenceEdit(cards, [
      { text: 'Birds fly.', translation: '鸟' },
      { text: 'Cats sleep.', translation: '猫' }
    ])
    expect(plan.kept.map(item => ({ text: item.card.text, due: item.card.due, stability: item.card.stability, index: item.sentenceIndex }))).toEqual([
      { text: 'Birds fly.', due: 'keep-c', stability: 9, index: 0 },
      { text: 'Cats sleep.', due: 'keep-a', stability: 4, index: 1 }
    ])
    expect(plan.reset).toEqual([])
    expect(plan.retired.map(card => card.text)).toEqual(['Dogs run.'])
  })

  it('resets only a sentence that was edited, split, or added', () => {
    const plan = planSentenceEdit(cards, [
      { text: 'Cats sleep.', translation: '猫' },
      { text: 'Dogs sprint.', translation: '狗冲' },
      { text: 'Birds fly.', translation: '鸟' },
      { text: 'Fish swim.', translation: '鱼' }
    ])
    expect(plan.kept.map(item => item.card.due)).toEqual(['keep-a', 'keep-c'])
    expect(plan.kept[1].card.stability).toBe(9)
    expect(plan.reset.map(item => item.text)).toEqual(['Dogs sprint.', 'Fish swim.'])
    expect(plan.retired.map(card => card.text)).toEqual(['Dogs run.'])
  })
})

describe('missed sentence words', () => {
  const known = new Set(['cat', 'saw', 'the', 'and'])

  it('adds each known content word once and skips words that are not in the vocabulary', () => {
    expect(wordsForWrongBook('The cat saw the cat and a zyzzx.', known, new Set())).toEqual(['cat', 'saw'])
  })

  it('does not add a word that is already in the wrong-word book', () => {
    expect(wordsForWrongBook('The cat saw the cat.', known, new Set(['cat']))).toEqual(['saw'])
  })
})

describe('typing history', () => {
  it('counts only the requested learner in the heatmap and speed chart', () => {
    const rows = [
      {
        learnerId: 'learner-a',
        date: '2026-05-01',
        durationMs: 60000,
        typedChars: 140,
        correctChars: 120,
        itemCount: 4,
        correctCount: 3,
        createdAt: '2026-05-01T01:00:00.000Z'
      },
      {
        learnerId: 'learner-b',
        date: '2026-05-01',
        durationMs: 60000,
        typedChars: 900,
        correctChars: 800,
        itemCount: 40,
        correctCount: 40,
        createdAt: '2026-05-01T02:00:00.000Z'
      },
      {
        learnerId: 'learner-a',
        date: '2026-05-02',
        durationMs: 1000,
        typedChars: 20,
        correctChars: 20,
        itemCount: 1,
        correctCount: 1,
        createdAt: '2026-05-02T01:00:00.000Z'
      }
    ]
    const history = aggregateLearnerHistory('learner-a', rows, ['2026-05-01', '2026-05-02'])
    expect(history.days.map(day => day.items)).toEqual([4, 1])
    expect(history.days[0].charsPerMinute).toBe(120)
    expect(history.speed).toEqual([
      { at: '2026-05-01T01:00:00.000Z', charsPerMinute: 120, items: 4 }
    ])
  })
})

describe('typing queue helpers', () => {
  const flags = (partial: Partial<TypingMarkFlags> = {}): TypingMarkFlags => ({
    ...emptyTypingFlags(),
    ...partial
  })

  it('normalizes learner word marks and clears wrong-book fields outside the wrong book', () => {
    expect(typingFlagsFrom(null)).toEqual(emptyTypingFlags())
    expect(
      typingFlagsFrom({
        favorite: true,
        skipMastered: false,
        inWrongBook: false,
        wrongSource: 'sentence',
        wrongStreak: 2
      })
    ).toEqual({
      favorite: true,
      skipMastered: false,
      inWrongBook: false,
      wrongSource: '',
      wrongStreak: 0
    })
    expect(
      typingFlagsFrom({
        favorite: false,
        skipMastered: true,
        inWrongBook: true,
        wrongSource: 'sentence',
        wrongStreak: 2
      })
    ).toEqual({
      favorite: false,
      skipMastered: true,
      inWrongBook: true,
      wrongSource: 'sentence',
      wrongStreak: 2
    })
  })

  it('builds queue candidates with due timestamps only when due', () => {
    const now = new Date('2026-12-24T00:00:00Z').getTime()
    const mark = flags({ favorite: true, inWrongBook: true })
    expect(typingCandidateFrom('a', 3, undefined, mark, now)).toEqual({
      id: 'a',
      sortOrder: 3,
      practiced: false,
      dueMs: null,
      recentLapse: false,
      inWrongBook: true,
      favorite: true,
      skipMastered: false
    })
    expect(
      typingCandidateFrom(
        'b',
        1,
        { practiceCount: 2, due: new Date('2026-12-23T00:00:00Z'), recentLapse: true },
        emptyTypingFlags(),
        now
      )
    ).toMatchObject({
      practiced: true,
      dueMs: new Date('2026-12-23T00:00:00Z').getTime(),
      recentLapse: true
    })
    expect(
      typingCandidateFrom(
        'c',
        2,
        { practiceCount: 1, due: new Date('2026-12-25T00:00:00Z'), recentLapse: false },
        emptyTypingFlags(),
        now
      )
    ).toMatchObject({ practiced: true, dueMs: null, recentLapse: false })
  })

  it('summarizes due, unseen and skipped counts for a book', () => {
    const now = new Date('2026-12-24T00:00:00Z').getTime()
    const statById = new Map([
      ['due', { practiceCount: 2, due: new Date('2026-12-23T00:00:00Z'), recentLapse: false }],
      ['lapse', { practiceCount: 1, due: null, recentLapse: true }],
      ['later', { practiceCount: 1, due: new Date('2026-12-26T00:00:00Z'), recentLapse: false }]
    ])
    const markById = new Map([['skip', { skipMastered: true }]])
    expect(summarizeTypingBook(['skip', 'due', 'lapse', 'later', 'new'], statById, markById, now)).toEqual({
      due: 2,
      unseen: 1,
      skipped: 1
    })
  })

  it('classifies daily rows into must-repeat and excluded words', () => {
    const dayFlags = new Map([
      ['a', typingDayFlags(false, false)],
      ['b', typingDayFlags(true, false)],
      ['c', typingDayFlags(true, true)]
    ])
    const result = classifyTypingDayRows([{ wordId: 'a' }, { wordId: 'b' }, { wordId: 'c' }], dayFlags)
    expect([...result.mustIds]).toEqual(['a'])
    expect([...result.excludedIds]).toEqual(['b'])
  })

  it('builds smart candidates excluding must-repeat and excluded words', () => {
    const now = new Date('2026-12-24T00:00:00Z').getTime()
    const eligible = [
      { wordId: 'w1', sortOrder: 1 },
      { wordId: 'w2', sortOrder: 2 },
      { wordId: 'w3', sortOrder: 3 },
      { wordId: 'w4', sortOrder: 4 }
    ]
    const statById = new Map([
      ['w1', { practiceCount: 2, due: new Date('2026-12-20T00:00:00Z'), recentLapse: true }]
    ])
    const flagById = new Map([['w2', flags({ inWrongBook: true })]])
    const dayFlags = new Map([['w2', typingDayFlags(true, true)]])
    const candidates = buildTypingSmartCandidates({
      eligible,
      statById,
      flagById,
      dayFlags,
      mustIds: new Set(['w3']),
      excludedIds: new Set(['w4']),
      now
    })
    expect(candidates).toEqual([
      {
        id: 'w1',
        order: 1,
        score: 100,
        isNew: false,
        due: true,
        dueMs: new Date('2026-12-20T00:00:00Z').getTime(),
        weak: true,
        recentWrong: false,
        lapses: 0
      },
      {
        id: 'w2',
        order: 2,
        score: 80,
        isNew: true,
        due: false,
        dueMs: null,
        weak: true,
        recentWrong: true,
        lapses: 0
      }
    ])
  })
})

describe('merged mode stats', () => {
  const stat = (mode: string, lastReview: string | null, due: string, recentLapse = false, practiceCount = 1) => ({
    wordId: 'w',
    mode,
    practiceCount,
    lastReview: lastReview ? new Date(lastReview) : null,
    due: new Date(due),
    recentLapse
  })

  it('takes the schedule of the latest reviewed mode and counts practice in any mode', () => {
    const merged = mergeModeStats([
      stat('dictation', '2026-03-01', '2026-04-01'),
      stat('follow', '2026-01-01', '2026-01-05', true, 2),
      stat('self', null, '2025-01-01', false, 0)
    ])
    expect(merged.get('w')).toMatchObject({
      practiceCount: 3,
      due: new Date('2026-04-01'),
      recentLapse: false
    })
  })

  it('prefers the harder mode when two modes were reviewed at the same moment', () => {
    const merged = mergeModeStats([
      stat('dictation', '2026-03-01', '2026-03-02', true),
      stat('follow', '2026-03-01', '2026-04-01')
    ])
    expect(merged.get('w')).toMatchObject({ due: new Date('2026-03-02'), recentLapse: true })
  })
})

describe('typing session input', () => {
  it('rejects invalid date, kind and item count', () => {
    expect(normalizeTypingSessionInput({})).toBeNull()
    expect(normalizeTypingSessionInput({ date: '2026-02-30', kind: 'words', itemCount: 1 })).toBeNull()
    expect(normalizeTypingSessionInput({ date: '2026-12-24', kind: 'other', itemCount: 1 })).toBeNull()
    expect(normalizeTypingSessionInput({ date: '2026-12-24', kind: 'words', itemCount: 0 })).toBeNull()
    expect(normalizeTypingSessionInput({ date: '2026-12-24', kind: 'words', itemCount: 'abc' })).toBeNull()
  })

  it('clamps numeric fields and correctCount to itemCount', () => {
    expect(
      normalizeTypingSessionInput({
        date: '2026-12-24',
        kind: 'article',
        durationMs: '5000',
        typedChars: '100',
        correctChars: '90',
        itemCount: '12',
        correctCount: '10'
      })
    ).toEqual({
      date: '2026-12-24',
      kind: 'article',
      durationMs: 5000,
      typedChars: 100,
      correctChars: 90,
      itemCount: 12,
      correctCount: 10
    })
    expect(
      normalizeTypingSessionInput({
        date: '2026-12-24',
        kind: 'words',
        durationMs: 99_999_999,
        typedChars: 50_000,
        correctChars: -5,
        itemCount: 999,
        correctCount: 999
      })
    ).toEqual({
      date: '2026-12-24',
      kind: 'words',
      durationMs: 7_200_000,
      typedChars: 20_000,
      correctChars: 0,
      itemCount: 200,
      correctCount: 200
    })
  })

  it('picks the default sense when merging found words by spelling', () => {
    const bySpelling = defaultWordsBySpelling([
      { id: 'heteronym', word: 'China', senseKey: 'country' },
      { id: 'default', word: 'china', senseKey: '' },
      { id: 'other', word: 'china', senseKey: 'porcelain' }
    ])
    expect(bySpelling.get('china')?.id).toBe('default')

    const onlyHeteronym = defaultWordsBySpelling([{ id: 'h', word: 'May', senseKey: 'month' }])
    expect(onlyHeteronym.get('may')?.id).toBe('h')
  })
})
