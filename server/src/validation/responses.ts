/**
 * Zod 响应 schema（按业务域拆分在 ./response/*）。
 *
 * 本文件只做统一导出，openapi.ts 继续从 `validation/responses` 导入即可。
 */
export * from './response/admin'
export * from './response/auth'
export * from './response/billing'
export * from './response/chat'
export * from './response/chinese'
export * from './response/common'
export * from './response/learning'
export * from './response/reading'
export * from './response/speech'
export * from './response/stats'
export * from './response/typing'
export * from './response/vst'
