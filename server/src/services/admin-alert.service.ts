export type AdminAlertLevel = 'info' | 'warn' | 'error'

export interface AdminAlertChannels {
  wecom: boolean
  dingtalk: boolean
  webhook: boolean
}

function envUrl(key: string): string {
  return String(process.env[key] || '').trim()
}

export function getAdminAlertChannels(): AdminAlertChannels {
  return {
    wecom: envUrl('WECOM_WEBHOOK_URL').length > 0,
    dingtalk: envUrl('DINGTALK_WEBHOOK_URL').length > 0,
    webhook: envUrl('ADMIN_ALERT_WEBHOOK_URL').length > 0
  }
}

async function postJson(url: string, payload: unknown): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5_000)
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

/**
 * 发送后台告警到企业微信 / 钉钉 / 通用 Webhook（邮件可通过通用 Webhook 接邮件网关）。
 * 未配置通道或发送失败只记日志，不影响主流程。
 */
export async function notifyAdmin(
  title: string,
  lines: string[],
  level: AdminAlertLevel = 'info'
): Promise<AdminAlertChannels> {
  const channels = getAdminAlertChannels()
  if (!channels.wecom && !channels.dingtalk && !channels.webhook) return channels
  const timestamp = new Date().toISOString()
  const text = [`【${level.toUpperCase()}】${title}`, ...lines, `时间：${timestamp}`].join('\n')
  const tasks: Array<Promise<void>> = []
  const wecom = envUrl('WECOM_WEBHOOK_URL')
  if (wecom) {
    tasks.push(postJson(wecom, { msgtype: 'markdown', markdown: { content: text } }))
  }
  const dingtalk = envUrl('DINGTALK_WEBHOOK_URL')
  if (dingtalk) {
    tasks.push(postJson(dingtalk, { msgtype: 'markdown', markdown: { title, text } }))
  }
  const webhook = envUrl('ADMIN_ALERT_WEBHOOK_URL')
  if (webhook) {
    tasks.push(
      postJson(webhook, {
        title,
        level,
        lines,
        text,
        timestamp
      })
    )
  }
  const results = await Promise.allSettled(tasks)
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('[alert] failed to send admin alert:', (result.reason as Error)?.message || result.reason)
    }
  }
  return channels
}

export function notifyAdminQuiet(
  title: string,
  lines: string[],
  level: AdminAlertLevel = 'info'
): void {
  void notifyAdmin(title, lines, level).catch(() => undefined)
}
