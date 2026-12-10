import { createHash } from 'node:crypto'

/**
 * 内容主数据（Vocabulary / Book）的确定性 UUID 命名空间。
 *
 * 固定写死，永远不要修改：一旦变化，所有内容 ID 都会重新计算，旧学习记录
 * 将无法对应。用户、学习者、支付等运行数据继续使用随机 UUID。
 */
export const CONTENT_ID_NAMESPACE = '9f0e114c-71ce-4f62-a9b4-db4f9d43eadf'

function namespaceBytes(namespace: string): Buffer {
  const hex = namespace.replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) {
    throw new Error(`Invalid UUID namespace: ${namespace}`)
  }
  return Buffer.from(hex, 'hex')
}

/** RFC 4122 UUID v5（SHA-1 + 固定命名空间）。 */
export function uuidv5(name: string, namespace = CONTENT_ID_NAMESPACE): string {
  const digest = createHash('sha1')
    .update(Buffer.concat([namespaceBytes(namespace), Buffer.from(name, 'utf8')]))
    .digest()
  digest[6] = (digest[6] & 0x0f) | 0x50
  digest[8] = (digest[8] & 0x3f) | 0x80
  const hex = digest.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * 单词使用数据库中最终存储的 word 原文；不要在这里 trim/lower。
 *
 * senseKey 为空表示默认义项：继续沿用历史 ID（只由 word 决定），
 * 保证已有学习记录、WordScore 不受多义项改造影响。
 * 非默认义项使用 `vocabulary:<word>:<senseKey>`，与默认义项隔离。
 */
export function vocabularyContentId(word: string, senseKey = ''): string {
  const key = senseKey.trim()
  return uuidv5(key ? `vocabulary:${word}:${key}` : `vocabulary:${word}`)
}

/** 词书使用稳定的 Book.code；code 变更需要单独的迁移映射。 */
export function bookContentId(code: string): string {
  return uuidv5(`book:${code}`)
}
