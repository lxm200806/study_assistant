import { OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi'
import { registry } from './openapi/registry'
import { registerAuthPaths, registerPushPaths } from './openapi/auth'
import { registerLearningPaths } from './openapi/learning'
import { registerVstPaths } from './openapi/vst'
import { registerTypingPaths } from './openapi/typing'
import { registerChineseTodayPaths, registerChinesePaths } from './openapi/chinese'
import { registerChatPaths } from './openapi/chat'
import { registerAdminContentPaths, registerAdminClassPaths } from './openapi/admin'
import { registerSpeechPaths } from './openapi/speech'
import { registerBillingPaths } from './openapi/billing'
import { registerStatsPaths } from './openapi/stats'
import { registerClassPaths } from './openapi/class'
import { registerReadingPaths } from './openapi/reading'

registerAuthPaths()
registerLearningPaths()
registerVstPaths()
registerTypingPaths()
registerChineseTodayPaths()
registerChatPaths()
registerChinesePaths()
registerAdminContentPaths()
registerSpeechPaths()
registerBillingPaths()
registerPushPaths()
registerStatsPaths()
registerReadingPaths()
registerClassPaths()
registerAdminClassPaths()

const generator = new OpenApiGeneratorV3(registry.definitions)

export const openApiDocument = generator.generateDocument({
  openapi: '3.0.0',
  info: {
    title: '知语 API',
    version: '1.0.0',
    description:
      '核心接口的 Zod schema 与 OpenAPI 文档。当前覆盖登录、词书会话、训练、拼读、语文、会员、推送和统计核心链路。'
  },
  servers: [{ url: `http://localhost:${process.env.PORT || 3005}` }]
})

openApiDocument.components = openApiDocument.components || {}
openApiDocument.components.securitySchemes = {
  bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
}
