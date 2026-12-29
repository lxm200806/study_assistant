import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { spellingShouldCharge } from './zhidou-logic'
import { zhidouEntryTitle } from './zhidou-ledger'
import {
  applyPenaltyEvent,
  flushPendingZhidou,
  flushZhidouForAccount,
  getPendingZhidouEvents,
  getRuntimeStatus,
  claimSpellingCharge,
  resolveAccount,
  type RuntimeStatus
} from './account-runtime.service'

export type ZhiDouStatus = {
  balance: number
  member: boolean
  canPlay: boolean
}

function toStatus(status: RuntimeStatus | null): ZhiDouStatus {
  if (!status) return { balance: 0, member: false, canPlay: false }
  return { balance: status.balance, member: status.member, canPlay: status.canPlay }
}

export async function getZhidouStatus(userOrLearnerId: string): Promise<ZhiDouStatus> {
  return toStatus(await getRuntimeStatus(userOrLearnerId))
}

export async function assertCanPlay(userOrLearnerId: string) {
  const status = await getRuntimeStatus(userOrLearnerId)
  if (!status?.canPlay) throw new Error('ZHI_DOU_EMPTY')
  // 开始新一轮前顺手把上一轮未结算的扣豆落库（失败不影响开始学习）。
  await flushPendingZhidou(status.accountId)
}

/** 认读每道错题扣一次。拼写同一个词同一天的默写/听写只扣一次。会员（含班级 VIP）不扣。 */
export async function chargeZhidou(
  userOrLearnerId: string,
  input: { kind: 'recognition' | 'spelling'; wordId: string; mode?: string; wrong: boolean }
): Promise<ZhiDouStatus> {
  const status = await getRuntimeStatus(userOrLearnerId)
  if (!status) return toStatus(null)
  if (status.member || !input.wrong) return toStatus(status)
  if (input.kind === 'spelling' && !spellingShouldCharge(input.mode || '', true)) return toStatus(status)

  const day = todayKey()
  if (input.kind === 'spelling' && status.learnerId) {
    const claimed = await claimSpellingCharge(status.learnerId, input.wordId, day)
    if (!claimed) return toStatus(status)
  }
  applyPenaltyEvent(status, { kind: input.kind, wordId: input.wordId, day, at: new Date() })
  const balance = status.state.zhidou
  return { balance, member: false, canPlay: balance > 0 }
}

export async function listZhidouLedger(userOrLearnerId: string) {
  const { accountId } = await resolveAccount(userOrLearnerId)
  await flushZhidouForAccount(accountId)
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
  const mapped: Array<{
    id: string
    delta: number
    balanceAfter: number
    reason: string
    note: string
    word: string
    title: string
    createdAt: Date
  }> = rows.map(row => ({
    id: row.id,
    delta: row.delta,
    balanceAfter: row.balanceAfter,
    reason: row.reason,
    note: row.note,
    word: row.wordLabel,
    title: zhidouEntryTitle(row.reason, row.wordLabel),
    createdAt: row.createdAt
  }))

  // 落库失败时把内存里还没写进去的扣豆补到列表前面，保证明细与内存余额一致。
  const pending = getPendingZhidouEvents(accountId)
  if (pending.length === 0) return mapped
  const pendingWordIds = [...new Set(pending.map(event => event.wordId))]
  const vocab = pendingWordIds.length
    ? await prisma.vocabulary.findMany({
        where: { id: { in: pendingWordIds } },
        select: { id: true, word: true, displayWord: true }
      })
    : []
  const labelById = new Map(
    vocab.map(row => [row.id, (row.displayWord || row.word || '').slice(0, 64)] as const)
  )
  const pendingRows = pending
    .map(event => {
      const wordLabel = labelById.get(event.wordId) ?? ''
      return {
        id: event.id,
        delta: event.delta,
        balanceAfter: event.balanceAfter,
        reason: 'wrong',
        note: '',
        word: wordLabel,
        title: zhidouEntryTitle('wrong', wordLabel),
        createdAt: event.at
      }
    })
    .reverse()
  return [...pendingRows, ...mapped].slice(0, 50)
}
