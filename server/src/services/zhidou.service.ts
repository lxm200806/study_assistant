import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { applyDailyGrant, applyGuestGrant, applyPenalty, spellingShouldCharge } from './zhidou-logic'
import { zhidouEntryTitle } from './zhidou-ledger'

const MEMBER_PLANS = ['english_core_month', 'english_core_year', 'english_core_5y']

export type ZhiDouStatus = {
  balance: number
  member: boolean
  canPlay: boolean
}

async function accountOf(userOrLearnerId: string) {
  const learner = await prisma.learner.findUnique({
    where: { id: userOrLearnerId },
    select: { accountId: true }
  })
  return learner?.accountId ?? userOrLearnerId
}

async function isMember(accountId: string, now: Date) {
  const user = await prisma.user.findUnique({
    where: { id: accountId },
    select: { isAdmin: true, plan: true, planExpiresAt: true }
  })
  if (!user) return false
  if (user.isAdmin) return true
  if (user.plan !== 'free' && (user.planExpiresAt == null || user.planExpiresAt > now)) return true
  const sub = await prisma.subscription.findFirst({
    where: {
      accountId,
      status: 'active',
      endsAt: { gt: now },
      planCode: { in: MEMBER_PLANS }
    },
    select: { id: true }
  })
  return sub != null
}

export async function getZhidouStatus(userOrLearnerId: string): Promise<ZhiDouStatus> {
  const accountId = await accountOf(userOrLearnerId)
  const now = new Date()
  const today = todayKey(now)
  const user = await prisma.user.findUnique({
    where: { id: accountId },
    select: { zhidou: true, zhidouGrantedOn: true, isGuest: true }
  })
  if (!user) return { balance: 0, member: false, canPlay: false }
  const grant = user.isGuest
    ? applyGuestGrant(user.zhidou, user.zhidouGrantedOn)
    : applyDailyGrant(user.zhidou, user.zhidouGrantedOn, today)
  if (grant.granted) {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: accountId },
        data: { zhidou: grant.balance, zhidouGrantedOn: grant.grantedOn }
      }),
      prisma.zhiDouLedger.create({
        data: {
          accountId,
          delta: grant.balance - user.zhidou,
          balanceAfter: grant.balance,
          reason: 'daily',
          note: '',
          wordLabel: ''
        }
      })
    ])
  }
  const member = await isMember(accountId, now)
  return { balance: grant.balance, member, canPlay: member || grant.balance > 0 }
}

export async function assertCanPlay(userOrLearnerId: string) {
  const status = await getZhidouStatus(userOrLearnerId)
  if (!status.canPlay) throw new Error('ZHI_DOU_EMPTY')
}

/** 认读每道错题扣一次。拼写同一个词同一天的默写/听写只扣一次。会员不扣。 */
export async function chargeZhidou(
  userOrLearnerId: string,
  input: { kind: 'recognition' | 'spelling'; wordId: string; mode?: string; wrong: boolean }
): Promise<ZhiDouStatus> {
  const status = await getZhidouStatus(userOrLearnerId)
  if (status.member || !input.wrong) return status
  if (input.kind === 'spelling' && !spellingShouldCharge(input.mode || '', true)) return status
  if (input.kind === 'recognition' && !input.wrong) return status

  const accountId = await accountOf(userOrLearnerId)
  const learner = await prisma.learner.findUnique({
    where: { id: userOrLearnerId },
    select: { id: true }
  })
  const learnerId = learner?.id
  const day = todayKey()
  try {
    const balance = await prisma.$transaction(async tx => {
      if (input.kind === 'spelling' && learnerId) {
        await tx.zhiDouCharge.create({ data: { learnerId, wordId: input.wordId, day } })
      }
      const current = await tx.user.findUnique({ where: { id: accountId }, select: { zhidou: true } })
      const next = applyPenalty(current?.zhidou ?? 0)
      const vocab = await tx.vocabulary.findUnique({
        where: { id: input.wordId },
        select: { word: true, displayWord: true }
      })
      await tx.user.update({ where: { id: accountId }, data: { zhidou: next } })
      await tx.zhiDouLedger.create({
        data: {
          accountId,
          delta: next - (current?.zhidou ?? 0),
          balanceAfter: next,
          reason: 'wrong',
          note: '',
          wordLabel: (vocab?.displayWord || vocab?.word || '').slice(0, 64)
        }
      })
      return next
    })
    return { balance, member: false, canPlay: balance > 0 }
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'P2002') return getZhidouStatus(userOrLearnerId)
    throw error
  }
}

export async function listZhidouLedger(userOrLearnerId: string) {
  const accountId = await accountOf(userOrLearnerId)
  const rows = await prisma.zhiDouLedger.findMany({
    where: { accountId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      delta: true,
      balanceAfter: true,
      reason: true,
      note: true,
      wordLabel: true,
      createdAt: true
    }
  })
  return rows.map(row => ({
    id: row.id,
    delta: row.delta,
    balanceAfter: row.balanceAfter,
    reason: row.reason,
    note: row.note,
    word: row.wordLabel,
    title: zhidouEntryTitle(row.reason, row.wordLabel),
    createdAt: row.createdAt
  }))
}
