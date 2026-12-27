import { Router } from 'express'
import {
  registerHandler,
  sendSmsHandler,
  checkUsernameHandler,
  loginHandler,
  refreshHandler,
  profileHandler,
  updateProfileHandler,
  onboardHandler,
  wechatLoginHandler,
  wechatLoginUrlHandler,
  wechatCallbackHandler,
  wechatExchangeHandler,
  wechatBindUrlHandler,
  wechatBindHandler,
  accountBindingsHandler,
  phoneLoginSendCodeHandler,
  phoneLoginHandler,
  bindPhoneSendCodeHandler,
  bindPhoneHandler,
  bindWechatPhoneHandler,
  bindWechatMiniProgramHandler,
  resolveBindingConflictHandler,
  bindGuestPhoneHandler,
  setSubjectHandler,
  listStudentsHandler,
  createStudentHandler,
  renameStudentHandler,
  archiveStudentHandler,
  setActiveStudentHandler,
  setRoleHandler,
  logoutHandler,
  logoutAllHandler,
  sessionsHandler,
  exportAccountHandler,
  deleteAccountHandler,
  twoFactorStatusHandler,
  twoFactorSetupHandler,
  twoFactorEnableHandler,
  twoFactorDisableHandler,
  changePasswordHandler
} from '../controllers/auth.controller'
import { authMiddleware } from '../middleware/auth'
import { requireFeatureFlag } from '../middleware/feature-flag'
import { rateLimit } from '../middleware/rate-limit'
import { validateBody, validateParams, validateQuery } from '../validation/validate'
import {
  bindingConflictResolveBodySchema,
  changePasswordBodySchema,
  credentialsBodySchema,
  deleteAccountBodySchema,
  disableTwoFactorBodySchema,
  idParamsSchema,
  onboardBodySchema,
  phoneCodeBodySchema,
  phoneLoginBodySchema,
  refreshBodySchema,
  registerBodySchema,
  smsSendBodySchema,
  usernameCheckBodySchema,
  wechatCodeBodySchema,
  wechatPhoneBindBodySchema,
  guestPhoneBodySchema,
  roleBodySchema,
  setActiveStudentBodySchema,
  studentNameBodySchema,
  subjectBodySchema,
  twoFactorCodeBodySchema,
  updateProfileBodySchema,
  wechatBindQuerySchema,
  wechatLoginUrlQuerySchema,
  wechatTicketBodySchema
} from '../validation/schemas'
import { RATE_LIMITS } from '../config/rate-limits'

const router = Router()

const registerLimit = rateLimit({ ...RATE_LIMITS.authRegister, keyPrefix: 'auth-register' })
const loginLimit = rateLimit({
  ...RATE_LIMITS.authLogin,
  keyPrefix: 'auth-login',
  key: req => `${req.ip || 'unknown'}:${String(req.body?.username || '').toLowerCase()}`
})
const refreshLimit = rateLimit({ ...RATE_LIMITS.authRefresh, keyPrefix: 'auth-refresh' })
const passwordLimit = rateLimit({ ...RATE_LIMITS.authPassword, keyPrefix: 'auth-password' })

const smsLimit = rateLimit({ ...RATE_LIMITS.authRegister, keyPrefix: 'auth-sms' })
const phoneSmsLimit = rateLimit({
  ...RATE_LIMITS.authRegister,
  keyPrefix: 'auth-phone-sms',
  key: req => `${req.ip || 'unknown'}:${String(req.body?.phone || '')}`
})
const phoneLoginLimit = rateLimit({
  ...RATE_LIMITS.authLogin,
  keyPrefix: 'auth-phone-login',
  key: req => `${req.ip || 'unknown'}:${String(req.body?.phone || '')}`
})
const bindSmsLimit = rateLimit({ ...RATE_LIMITS.authRegister, keyPrefix: 'auth-bind-sms' })
const wechatWebLimit = rateLimit({ ...RATE_LIMITS.authWechatWeb, keyPrefix: 'auth-wechat-web' })
const wechatLoginGate = requireFeatureFlag('wechat_login')

router.post('/username/check', validateBody(usernameCheckBodySchema), checkUsernameHandler)
router.post('/sms/send', smsLimit, validateBody(smsSendBodySchema), sendSmsHandler)
router.post('/register', registerLimit, validateBody(registerBodySchema), registerHandler)
router.post('/login', loginLimit, validateBody(credentialsBodySchema), loginHandler)
router.post('/refresh', refreshLimit, validateBody(refreshBodySchema), refreshHandler)
router.get('/profile', authMiddleware, profileHandler)
router.put('/profile', authMiddleware, validateBody(updateProfileBodySchema), updateProfileHandler)
router.post('/logout', authMiddleware, logoutHandler)
router.post('/logout-all', authMiddleware, logoutAllHandler)
router.post('/password', authMiddleware, passwordLimit, validateBody(changePasswordBodySchema), changePasswordHandler)
router.get('/sessions', authMiddleware, sessionsHandler)
router.get('/2fa/status', authMiddleware, twoFactorStatusHandler)
router.post('/2fa/setup', authMiddleware, twoFactorSetupHandler)
router.post('/2fa/enable', authMiddleware, validateBody(twoFactorCodeBodySchema), twoFactorEnableHandler)
router.post('/2fa/disable', authMiddleware, validateBody(disableTwoFactorBodySchema), twoFactorDisableHandler)
router.get('/account/export', authMiddleware, exportAccountHandler)
router.post('/account/delete', authMiddleware, validateBody(deleteAccountBodySchema), deleteAccountHandler)
router.post('/onboard', authMiddleware, validateBody(onboardBodySchema), onboardHandler)
router.put('/subject', authMiddleware, validateBody(subjectBodySchema), setSubjectHandler)
router.get('/students', authMiddleware, listStudentsHandler)
router.post('/students', authMiddleware, validateBody(studentNameBodySchema), createStudentHandler)
router.put('/role', authMiddleware, validateBody(roleBodySchema), setRoleHandler)
router.put('/students/active', authMiddleware, validateBody(setActiveStudentBodySchema), setActiveStudentHandler)
router.put('/students/:id', authMiddleware, validateParams(idParamsSchema), validateBody(studentNameBodySchema), renameStudentHandler)
router.delete('/students/:id', authMiddleware, validateParams(idParamsSchema), archiveStudentHandler)
router.post(
  '/wechat',
  wechatLoginGate,
  rateLimit({ ...RATE_LIMITS.authWechat, keyPrefix: 'auth-wechat' }),
  validateBody(wechatCodeBodySchema),
  wechatLoginHandler
)
router.get(
  '/wechat/url',
  wechatLoginGate,
  wechatWebLimit,
  validateQuery(wechatLoginUrlQuerySchema),
  wechatLoginUrlHandler
)
router.get('/wechat/callback', wechatCallbackHandler)
router.post(
  '/wechat/exchange',
  wechatLoginGate,
  wechatWebLimit,
  validateBody(wechatTicketBodySchema),
  wechatExchangeHandler
)
router.get(
  '/wechat/bind-url',
  wechatLoginGate,
  authMiddleware,
  wechatWebLimit,
  validateQuery(wechatBindQuerySchema),
  wechatBindUrlHandler
)
router.post(
  '/wechat/bind',
  wechatLoginGate,
  authMiddleware,
  wechatWebLimit,
  validateBody(wechatTicketBodySchema),
  wechatBindHandler
)
router.post(
  '/guest/phone',
  authMiddleware,
  smsLimit,
  validateBody(guestPhoneBodySchema),
  bindGuestPhoneHandler
)
router.get('/bindings', authMiddleware, accountBindingsHandler)
router.post(
  '/phone/login/send-code',
  phoneSmsLimit,
  validateBody(phoneCodeBodySchema),
  phoneLoginSendCodeHandler
)
router.post(
  '/phone/login',
  phoneLoginLimit,
  validateBody(phoneLoginBodySchema),
  phoneLoginHandler
)
router.post(
  '/bindings/phone/send-code',
  authMiddleware,
  bindSmsLimit,
  validateBody(phoneCodeBodySchema),
  bindPhoneSendCodeHandler
)
router.post(
  '/bindings/phone',
  authMiddleware,
  bindSmsLimit,
  validateBody(phoneLoginBodySchema),
  bindPhoneHandler
)
router.post(
  '/bindings/phone/wechat',
  wechatLoginGate,
  authMiddleware,
  wechatWebLimit,
  validateBody(wechatPhoneBindBodySchema),
  bindWechatPhoneHandler
)
router.post(
  '/bindings/wechat/mp',
  wechatLoginGate,
  authMiddleware,
  wechatWebLimit,
  validateBody(wechatCodeBodySchema),
  bindWechatMiniProgramHandler
)
router.post(
  '/bindings/conflict',
  authMiddleware,
  validateBody(bindingConflictResolveBodySchema),
  resolveBindingConflictHandler
)

export default router
