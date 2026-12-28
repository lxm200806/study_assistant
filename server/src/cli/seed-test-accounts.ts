/**
 * 批量创建测试学生账号（供学习机器人使用）。
 *
 * 本地调试：
 *   cd server
 *   npm run seed:test-accounts -- --count 200 --password 'ZhiyuBot@2026'
 * 线上（server/Dockerfile 会把本文件编译到 dist/cli/，在 api 容器里执行）：
 *   docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
 *     node dist/cli/seed-test-accounts.js --count 200 --password 'ZhiyuBot@2026'
 *
 * 幂等：已存在的账号只重置密码/显示名并补齐学习者，不会重复创建。
 * 用户名规则与 bot 一致：<prefix><序号补足 3 位>，如 bot001 … bot200。
 * 测试账号设为会员（plan=premium）：不扣知豆（免费账号错题扣知豆，机器人小白会很快用完）。
 * 传 --class-group 时把这些账号加入指定班级群（群名 / 邀请码 / 群 id 都可以；
 * 如 --class-group "官方群三群"）：把群里逐出过的成员恢复为在群，容量不够时自动扩容。
 * 参数：--count N（默认 200） --prefix bot --password <8 位以上> --start 1
 *       --class-group <群名|邀请码>（默认取环境变量 BOT_CLASS_GROUP）
 */
import '../config/env'
import prisma from '../prisma/client'
import { matchClassGroup } from '../services/class-logic'
import { hashPassword } from '../utils/password'

const DEFAULT_PASSWORD = 'ZhiyuBot@2026'

function argValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`)
  const value = index >= 0 ? process.argv[index + 1] : undefined
  return value != null && value.trim().length > 0 ? value.trim() : fallback
}

function usernameOf(prefix: string, index: number): string {
  return `${prefix}${String(index).padStart(3, '0')}`
}

function displayNameOf(index: number): string {
  return `测试学生${String(index).padStart(3, '0')}`
}

async function main(): Promise<void> {
  const rawCount = Number(argValue('count', process.env.BOT_COUNT || '200'))
  if (!Number.isFinite(rawCount) || rawCount < 1 || rawCount > 10000) {
    throw new Error('--count 需要是 1–10000 的整数')
  }
  const count = Math.floor(rawCount)
  const start = Math.max(1, Math.floor(Number(argValue('start', '1')) || 1))
  const prefix = argValue('prefix', process.env.BOT_PREFIX || 'bot')
  const password = argValue('password', process.env.BOT_PASSWORD || DEFAULT_PASSWORD)
  if (password.length < 8) throw new Error('密码至少 8 位')

  // 同一个密码共用一次 bcrypt 哈希即可（验证时按密码比对，与盐无关）。
  const passwordHash = await hashPassword(password)
  let created = 0
  let existing = 0
  let learnersCreated = 0
  const accounts: { id: string; username: string }[] = []

  for (let i = start; i < start + count; i++) {
    const username = usernameOf(prefix, i)
    const displayName = displayNameOf(i)
    const found = await prisma.user.findUnique({
      where: { username },
      select: { id: true, activeLearnerId: true }
    })
    const user = found
      ? await prisma.user.update({
          where: { id: found.id },
          data: { passwordHash, displayName, plan: 'premium', planExpiresAt: null }
        })
      : await prisma.user.create({
          data: {
            username,
            passwordHash,
            displayName,
            isAdmin: false,
            activeRole: 'parent',
            activeSubject: 'english',
            hasOnboarded: true,
            plan: 'premium',
            planExpiresAt: null
          }
        })
    if (found) existing++
    else created++

    const learner = await prisma.learner.findFirst({
      where: { accountId: user.id, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true }
    })
    let learnerId = learner?.id
    if (!learnerId) {
      const createdLearner = await prisma.learner.create({
        data: { accountId: user.id, name: displayName, activeSubject: 'english' },
        select: { id: true }
      })
      learnerId = createdLearner.id
      learnersCreated++
    }
    if (user.activeLearnerId !== learnerId) {
      await prisma.user.update({ where: { id: user.id }, data: { activeLearnerId: learnerId } })
    }
    accounts.push({ id: user.id, username })
  }

  const last = usernameOf(prefix, start + count - 1)
  console.log(
    `测试账号就绪：新建 ${created}，已存在 ${existing}，新学习者 ${learnersCreated}；` +
      `用户名 ${usernameOf(prefix, start)} … ${last}（${prefix} + 3 位序号），密码已统一设置。`
  )

  const classGroupQuery = argValue('class-group', process.env.BOT_CLASS_GROUP || '')
  if (classGroupQuery.length > 0) {
    await joinClassGroup(classGroupQuery, accounts)
  }
}

/** 把这些账号加入指定班级群：已在群跳过，被逐出的恢复，容量不足时自动扩容到够。 */
async function joinClassGroup(
  query: string,
  accounts: { id: string; username: string }[]
): Promise<void> {
  const groups = await prisma.classGroup.findMany({
    select: {
      id: true,
      name: true,
      inviteCode: true,
      capacity: true,
      ownerId: true,
      owner: { select: { username: true } }
    }
  })
  const match = matchClassGroup(groups, query)
  if (match.kind === 'not_found') {
    const listed = groups
      .map(g => `  - ${g.name}（邀请码 ${g.inviteCode}，群主 ${g.owner.username}）`)
      .join('\n')
    throw new Error(`没有找到班级群「${query}」。现有班级群：\n${listed || '  （无）'}`)
  }
  if (match.kind === 'ambiguous') {
    const listed = match.groups
      .map(g => `  - ${g.name}（邀请码 ${g.inviteCode}，群 id ${g.id}）`)
      .join('\n')
    throw new Error(`「${query}」匹配到多个班级群，请写完整群名或邀请码：\n${listed}`)
  }
  const group = match.group
  const members = accounts.filter(account => account.id !== group.ownerId)
  const skippedOwner = accounts.length - members.length
  const accountIds = members.map(account => account.id)

  const now = new Date()
  const existing = await prisma.classMember.findMany({
    where: { groupId: group.id, accountId: { in: accountIds } },
    select: { id: true, accountId: true, removedAt: true }
  })
  const existingIds = new Set(existing.map(member => member.accountId))
  const already = existing.filter(member => member.removedAt == null).length
  const restored = existing.filter(member => member.removedAt != null)
  const toCreate = accountIds.filter(accountId => !existingIds.has(accountId))
  const adding = restored.length + toCreate.length
  const activeBefore = await prisma.classMember.count({
    where: { groupId: group.id, removedAt: null }
  })
  const capacityAfter = Math.max(group.capacity, activeBefore + adding)

  await prisma.$transaction(async tx => {
    if (capacityAfter > group.capacity) {
      await tx.classGroup.update({
        where: { id: group.id },
        data: { capacity: capacityAfter }
      })
    }
    if (restored.length > 0) {
      await tx.classMember.updateMany({
        where: { id: { in: restored.map(member => member.id) } },
        data: { removedAt: null, joinedAt: now }
      })
    }
    if (toCreate.length > 0) {
      await tx.classMember.createMany({
        data: toCreate.map(accountId => ({ groupId: group.id, accountId, joinedAt: now }))
      })
    }
  })

  console.log(
    `已加入班级群「${group.name}」（邀请码 ${group.inviteCode}）：新增 ${toCreate.length}，恢复 ${restored.length}，` +
      `已在群 ${already}${skippedOwner > 0 ? `，跳过群主账号 ${skippedOwner}` : ''}；` +
      `现有成员 ${activeBefore + adding} / 容量 ${capacityAfter}` +
      (capacityAfter > group.capacity
        ? `（原容量 ${group.capacity} 不足，已自动扩容）`
        : '')
  )
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
