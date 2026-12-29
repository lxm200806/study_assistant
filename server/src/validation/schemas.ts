/**
 * Zod 请求校验 schema（按业务域拆分在 ./schema/*）。
 *
 * 本文件只做统一导出，现有代码继续从 `validation/schemas` 导入即可。
 */
export * from './schema/admin'
export * from './schema/auth'
export * from './schema/billing'
export * from './schema/bot'
export * from './schema/chat'
export * from './schema/chinese'
export * from './schema/class'
export * from './schema/feedback'
export * from './schema/common'
export * from './schema/learning'
export * from './schema/reading'
export * from './schema/speech'
export * from './schema/typing'
export * from './schema/vst'
