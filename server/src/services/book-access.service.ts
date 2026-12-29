import prisma from '../prisma/client'
import { hasPermission } from '../entitlements/entitlement.service'
import { PERMISSIONS } from '../entitlements/permissions'
import { getZhidouStatus } from './zhidou.service'
import { getBookAccessMeta } from './book.service'

type BillingAccount = {
  id: string
  isAdmin: boolean
}

async function resolveBillingAccount(userId: string): Promise<BillingAccount | null> {
  const learner = await prisma.learner.findUnique({
    where: { id: userId },
    include: { account: true }
  })
  if (learner) {
    return { id: learner.account.id, isAdmin: learner.account.isAdmin }
  }
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, isAdmin: true }
  })
}

async function hasFullBookAccess(user: BillingAccount): Promise<boolean> {
  if (user.isAdmin) return true
  return hasPermission(user.id, PERMISSIONS.ENGLISH_BOOKS_ALL)
}

export async function canAccessBook(userId: string, bookCode: string): Promise<boolean> {
  const book = await getBookAccessMeta(bookCode)
  if (!book) return false
  // 免费词书所有人都可以直接选（不用单独买书），不查用户/权限/知豆；
  // 能不能开始学仍由调用方的 assertCanPlay 用内存知豆状态判断。
  if (book.isFree) return true

  const user = await resolveBillingAccount(userId)
  if (!user) return false
  if (await hasFullBookAccess(user)) return true
  const zhidou = await getZhidouStatus(user.id)
  if (zhidou.canPlay) return true

  const unlock = await prisma.userBookUnlock.findUnique({
    where: { userId_bookId: { userId: user.id, bookId: book.id } }
  })
  return !!unlock
}

export interface BookAccessScope {
  /** true means the account can access every book (admin / active premium) */
  all: boolean
  /** book codes accessible to a free or partially unlocked account */
  codes: Set<string>
}

export async function getBookAccessScope(userId: string): Promise<BookAccessScope> {
  const user = await resolveBillingAccount(userId)
  if (!user) return { all: false, codes: new Set() }
  if (await hasFullBookAccess(user)) return { all: true, codes: new Set() }
  const zhidou = await getZhidouStatus(user.id)
  if (zhidou.canPlay) return { all: true, codes: new Set() }

  const [books, unlocks] = await Promise.all([
    prisma.book.findMany({ select: { id: true, code: true, isFree: true } }),
    prisma.userBookUnlock.findMany({
      where: { userId: user.id },
      select: { bookId: true }
    })
  ])
  const unlockedIds = new Set(unlocks.map(row => row.bookId))

  return {
    all: false,
    codes: new Set(
      books.filter(book => book.isFree || unlockedIds.has(book.id)).map(book => book.code)
    )
  }
}

export async function assertBookAccess(userId: string, bookCode: string) {
  const ok = await canAccessBook(userId, bookCode)
  if (!ok) {
    const error = new Error('BOOK_LOCKED') as Error & { status?: number; code?: string }
    error.status = 403
    error.code = 'BOOK_LOCKED'
    throw error
  }
}
