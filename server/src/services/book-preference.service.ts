import prisma from '../prisma/client'
import type { BookPreferencesBody } from '../validation/schemas'

export interface BookPreferences {
  activeBookCode: string
  unitBookCode: string
}

function toPreferences(row: { activeBookCode: string; unitBookCode: string }): BookPreferences {
  return { activeBookCode: row.activeBookCode, unitBookCode: row.unitBookCode }
}

export async function getBookPreferences(learnerId: string): Promise<BookPreferences> {
  const learner = await prisma.learner.findUnique({
    where: { id: learnerId },
    select: { activeBookCode: true, unitBookCode: true }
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

  const data: { activeBookCode?: string; unitBookCode?: string } = {}
  if (patch.activeBookCode != null) data.activeBookCode = patch.activeBookCode
  if (patch.unitBookCode != null) data.unitBookCode = patch.unitBookCode
  const learner = await prisma.learner.update({
    where: { id: learnerId },
    data,
    select: { activeBookCode: true, unitBookCode: true }
  })
  return toPreferences(learner)
}
