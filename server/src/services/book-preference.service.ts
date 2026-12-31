import prisma from '../prisma/client'
import type { BookPreferencesBody } from '../validation/schemas'
import { clearEnglishDailyNewWordTargetCache } from './settings.service'

export interface BookPreferences {
  activeBookCode: string
  unitBookCode: string
  dailyNewWordTarget: number
}

function toPreferences(row: { activeBookCode: string; unitBookCode: string; dailyNewWordTarget: number }): BookPreferences {
  return { activeBookCode: row.activeBookCode, unitBookCode: row.unitBookCode, dailyNewWordTarget: row.dailyNewWordTarget }
}

export async function getBookPreferences(learnerId: string): Promise<BookPreferences> {
  const learner = await prisma.learner.findUnique({
    where: { id: learnerId },
    select: { activeBookCode: true, unitBookCode: true, dailyNewWordTarget: true }
  })
  if (!learner) throw new Error('LEARNER_NOT_FOUND')
  return toPreferences(learner)
}

export async function updateBookPreferences(
  learnerId: string,
  patch: BookPreferencesBody
): Promise<BookPreferences> {
  const codes: string[] = []
  if (patch.activeBookCode != null && patch.activeBookCode.length > 0) {
    codes.push(patch.activeBookCode)
  }
  if (patch.unitBookCode != null && patch.unitBookCode.length > 0) {
    codes.push(patch.unitBookCode)
  }
  if (codes.length > 0) {
    const found = await prisma.book.findMany({
      where: { code: { in: codes } },
      select: { code: true }
    })
    const known = new Set(found.map(book => book.code))
    const missing = codes.find(code => !known.has(code))
    if (missing != null) throw new Error('BOOK_NOT_FOUND')
  }

  const data: { activeBookCode?: string; unitBookCode?: string; dailyNewWordTarget?: number } = {}
  if (patch.activeBookCode != null) data.activeBookCode = patch.activeBookCode
  if (patch.unitBookCode != null) data.unitBookCode = patch.unitBookCode
  if (patch.dailyNewWordTarget != null) data.dailyNewWordTarget = patch.dailyNewWordTarget
  const learner = await prisma.learner.update({
    where: { id: learnerId },
    data,
    select: { activeBookCode: true, unitBookCode: true, dailyNewWordTarget: true }
  })
  if (patch.dailyNewWordTarget != null) clearEnglishDailyNewWordTargetCache(learnerId)
  return toPreferences(learner)
}
