import { z } from 'zod'

/** 学习机器人后台控制与心跳上报的请求 schema。 */

export const botPlanOverrideSchema = z
  .object({
    minMinutes: z.number().min(1).max(1440),
    maxMinutes: z.number().min(1).max(1440),
    capMinutes: z.number().min(1).max(1440),
    longRatio: z.number().min(0).max(1)
  })
  .refine(value => value.minMinutes <= value.maxMinutes && value.maxMinutes <= value.capMinutes, {
    message: '时长需满足 最短 ≤ 正常 ≤ 封顶（分钟）',
    path: ['maxMinutes']
  })

export const adminBotControlBodySchema = z
  .object({
    paused: z.boolean().optional(),
    concurrency: z.number().int().min(1).max(200).nullable().optional(),
    plan: botPlanOverrideSchema.nullable().optional(),
    pausedAccounts: z.array(z.string().trim().min(1).max(64)).max(500).optional()
  })
  .refine(
    value =>
      value.paused !== undefined ||
      value.concurrency !== undefined ||
      value.plan !== undefined ||
      value.pausedAccounts !== undefined,
    { message: 'at least one bot control field is required', path: ['paused'] }
  )

const botCounterSchema = z.number().int().min(0).max(10_000)

export const botStatusBodySchema = z.object({
  at: z.string().datetime(),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式需为 YYYY-MM-DD'),
  tz: z.string().trim().min(1).max(64).optional().default('Asia/Shanghai'),
  paused: z.boolean(),
  concurrency: z.number().int().min(1).max(1000),
  total: botCounterSchema,
  running: botCounterSchema,
  done: botCounterSchema,
  pending: botCounterSchema,
  memory: z.object({
    '9': botCounterSchema.default(0),
    '8': botCounterSchema.default(0),
    '6': botCounterSchema.default(0)
  }),
  config: z.object({
    concurrency: z.number().int().min(1).max(1000),
    pollMs: z.number().int().min(1000).max(3_600_000).optional().default(15_000),
    minMinutes: z.number().min(0).max(1440),
    maxMinutes: z.number().min(0).max(1440),
    capMinutes: z.number().min(0).max(1440),
    longRatio: z.number().min(0).max(1),
    startHour: z.number().int().min(0).max(24),
    endHour: z.number().int().min(1).max(24)
  }),
  accounts: z
    .array(
      z.object({
        u: z.string().trim().min(1).max(64),
        group: z.string().trim().min(1).max(40),
        memory: z.number().int().min(0).max(10),
        book: z.string().trim().max(80),
        status: z.enum(['done', 'running', 'waiting', 'paused']),
        spentMin: z.number().min(0).max(1440),
        targetMin: z.number().min(0).max(1440),
        startMin: z.number().int().min(0).max(1440)
      })
    )
    .max(1000)
})

export type AdminBotControlBody = z.infer<typeof adminBotControlBodySchema>
export type BotStatusBody = z.infer<typeof botStatusBodySchema>
