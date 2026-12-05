import { requestDirect } from '@/api/client'
import { buildQuery } from '@/utils/query'

export interface ChineseCourse {
  id: string
  name: string
  note?: string
  itemCount?: number
  item_count?: number
  entryCount?: number
  dailyMinutes?: number
  pendingCount?: number
  isDefault?: boolean
  progress?: {
    title?: string
    hint?: string
    status?: string
    remainingCards?: number
  }
}

export interface ChineseCard {
  id: string
  kind: string
  level: string
  grade: string
  prompt: string
  source?: string
  lemma?: string
  questionType: string
  options: {
    choices?: string[]
    display?: string
    explanation?: string
  }
  answer?: string
  lines?: string[]
  role?: string
  groupSize?: number
  groupIndex?: number
  difficulty?: string
}

export interface ChineseTodayData {
  today?: string
  courseName?: string
  items: ChineseCard[]
  itemCount?: number
  dailyMinutes?: number
  progress?: {
    title?: string
    hint?: string
    status?: string
    todayDoneCount?: number
    todayStreak?: number
  }
}

export interface ChineseReviewBody {
  pointId: string
  answer?: string
  reveal?: boolean
  mode?: string
  selfRating?: '' | 'known' | 'again'
}

export interface ChineseReviewResult {
  correct?: boolean
  quality?: number
  answer?: string
  revealed?: boolean
  updateSm2?: boolean
  feedback?: {
    title?: string
    hint?: string
    next?: string
    wrongChars?: string[]
  }
  chars?: Array<{ char: string; ok: boolean }>
}

export const chineseAPI = {
  courses(): Promise<ChineseCourse[]> {
    return requestDirect<ChineseCourse[]>('/chinese/courses')
  },

  today(courseId: string, mode?: string): Promise<ChineseTodayData> {
    const query = buildQuery({ mode })
    return requestDirect<ChineseTodayData>(
      `/chinese/courses/${courseId}/today${query.length > 0 ? `?${query}` : ''}`
    )
  },

  review(courseId: string, body: ChineseReviewBody): Promise<ChineseReviewResult> {
    return requestDirect<ChineseReviewResult>(`/chinese/courses/${courseId}/review`, 'POST', body)
  }
}
