import { request } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type {
  BookPreferences,
  BookProgress,
  BookSessionData,
  DailyStats,
  DueCount,
  PracticeResult,
  ServerStats,
  SkillType
} from '@/types/learning'
import type { VocabularyMapData, WordEnrichmentData } from '@/types/map'
import type { WordScoreListData } from '@/types/score'
import type { ApiResponse } from '@/types/auth'
import type { components } from '@/types/api-generated'
import type { BookUnitData, BookUnitsData } from '@/types/learning'

export const vocabularyAPI = {
  list(page = 1, limit = 20): Promise<ApiResponse<unknown>> {
    return request<unknown>(`/vocab?${buildQuery({ page, limit })}`, 'GET')
  },

  stats(): Promise<ApiResponse<ServerStats>> {
    return request<ServerStats>('/vocab/stats', 'GET')
  },

  scores(limit = 1, offset = 0, search?: string, ids?: string): Promise<ApiResponse<WordScoreListData>> {
    const query = buildQuery({ limit, offset, search, ids })
    return request<WordScoreListData>(`/vocab/scores${query.length > 0 ? `?${query}` : ''}`, 'GET')
  },

  /** 开局时记下分数，结束时算变化；读不到返回 null。 */
  scoreMap(ids: string[]): Promise<Map<string, number> | null> {
    if (ids.length === 0) return Promise.resolve(null)
    return vocabularyAPI
      .scores(ids.length, 0, undefined, ids.join(','))
      .then(result => new Map((result.data?.words ?? []).map(row => [row.wordId, row.score])))
      .catch(() => null)
  },

  enrichment(word: string): Promise<ApiResponse<WordEnrichmentData | null>> {
    return request<WordEnrichmentData | null>(
      `/vocab/enrichment/${encodeURIComponent(word)}`,
      'GET'
    )
  }
}

export const bookAPI = {
  list(): Promise<components['schemas']['BookListResponse']> {
    return request<components['schemas']['BookListResponse']>('/books', 'GET')
  },

  progress(code: string): Promise<ApiResponse<BookProgress>> {
    return request<BookProgress>(`/books/${encodeURIComponent(code)}/progress`, 'GET')
  },

  dueCount(code: string, type?: string): Promise<ApiResponse<DueCount>> {
    const query = buildQuery({ type })
    return request<DueCount>(
      `/books/${encodeURIComponent(code)}/due-count${query.length > 0 ? `?${query}` : ''}`,
      'GET'
    )
  },

  units(code: string): Promise<ApiResponse<BookUnitsData>> {
    return request<BookUnitsData>(`/books/${encodeURIComponent(code)}/units`, 'GET')
  },

  unit(code: string, unitId: string): Promise<ApiResponse<BookUnitData>> {
    return request<BookUnitData>(
      `/books/${encodeURIComponent(code)}/units/${encodeURIComponent(unitId)}`,
      'GET'
    )
  },

  session(
    code: string,
    count: number,
    mode: string,
    type?: string,
    unit?: string,
    extraNew?: boolean
  ): Promise<ApiResponse<BookSessionData>> {
    const query = buildQuery({ count, mode, type, unit, extraNew: extraNew ? '1' : undefined })
    return request<BookSessionData>(
      `/books/${encodeURIComponent(code)}/session?${query}`,
      'GET'
    )
  },

  preferences(): Promise<ApiResponse<BookPreferences>> {
    return request<BookPreferences>('/books/preferences', 'GET')
  },

  savePreferences(patch: Partial<BookPreferences>): Promise<ApiResponse<BookPreferences>> {
    return request<BookPreferences>('/books/preferences', 'PUT', patch)
  }
}

export const trainingAPI = {
  practice(
    wordId: string,
    type: SkillType,
    isCorrect: boolean,
    familiar?: boolean
  ): Promise<ApiResponse<PracticeResult>> {
    const body: { wordId: string; type: SkillType; isCorrect: boolean; familiar?: boolean } = {
      wordId,
      type,
      isCorrect
    }
    if (typeof familiar === 'boolean') body.familiar = familiar
    return request<PracticeResult>('/training/practice', 'POST', body)
  },

  practiceBatch(
    items: Array<{ wordId: string; type: SkillType; isCorrect: boolean; familiar?: boolean }>,
    idempotencyKey?: string
  ): Promise<ApiResponse<{ results: PracticeResult[]; zhidou: unknown[] }>> {
    return request<{ results: PracticeResult[]; zhidou: unknown[] }>(
      '/training/practice/batch',
      'POST',
      { items },
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined
    )
  },

  completeSession(
    bookCode: string,
    wordIds: string[],
    sessionTokens: string[]
  ): Promise<ApiResponse<{ newlyCovered?: number; newWordIds?: string[] }> & { newlyCovered?: number }> {
    return request<{ newlyCovered?: number; newWordIds?: string[] }>('/training/session/complete', 'POST', {
      bookCode,
      wordIds,
      sessionTokens
    }) as unknown as Promise<ApiResponse<{ newlyCovered?: number }> & { newlyCovered?: number }>
  }
}

export interface StudyHistoryDay {
  date: string
  wordCount: number
  phraseCount?: number
  practiceScore: number
  minutes: number
  zhiyuScore: number
}

export interface StudyHistory {
  streak: number
  days: StudyHistoryDay[]
}

export const statsAPI = {
  daily(): Promise<ApiResponse<DailyStats>> {
    return request<DailyStats>('/stats/daily', 'GET')
  },

  history(days = 30): Promise<ApiResponse<StudyHistory>> {
    return request<StudyHistory>(`/stats/history?days=${days}`, 'GET')
  },

  recordDuration(durationMs: number): Promise<ApiResponse<unknown>> {
    return request<unknown>('/stats/duration', 'POST', { durationMs })
  },

  bookMap(code: string, type?: string): Promise<ApiResponse<VocabularyMapData>> {
    const query = buildQuery({ type })
    return request<VocabularyMapData>(
      `/vocab/maps/book/${encodeURIComponent(code)}${query.length > 0 ? `?${query}` : ''}`,
      'GET'
    )
  },

  bookMapPage(code: string, opts: { page: number; filter: string; q: string }): Promise<ApiResponse<VocabularyMapData>> {
    const query = buildQuery({ page: opts.page, filter: opts.filter, q: opts.q })
    return request<VocabularyMapData>(
      `/vocab/maps/book/${encodeURIComponent(code)}/page${query.length > 0 ? `?${query}` : ''}`,
      'GET'
    )
  },

  mineMap(): Promise<ApiResponse<VocabularyMapData>> {
    return request<VocabularyMapData>('/vocab/maps/mine', 'GET')
  },

  globalMap(): Promise<ApiResponse<VocabularyMapData>> {
    return request<VocabularyMapData>('/vocab/maps/global?limit=20000', 'GET')
  }
}
