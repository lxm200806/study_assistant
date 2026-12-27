import { Request, Response } from 'express'
import QRCode from 'qrcode'
import { register, login, loginWithPhone, refreshToken, getProfile, updateDisplayName, completeOnboarding, wechatGuestLogin, bindGuestPhone, setActiveSubject, setActiveRole, getTwoFactorStatus, setupTwoFactor, enableTwoFactor, disableTwoFactor, changePassword } from '../services/auth.service'
import {
  bindWithWechatTicket,
  createWechatBindUrl,
  createWechatLoginUrl,
  exchangeWechatTicket,
  handleWechatOAuthCallback
} from '../services/wechat-oauth.service'
import {
  BindingError,
  bindPhoneWithSms,
  bindPhoneWithWechatCode,
  bindWechatWithMiniProgramCode,
  getAccountBindings,
  resolveBindingConflict
} from '../services/account-binding.service'
import { normalizeAppBase, wechatLoginRedirect } from '../services/wechat-oauth-logic'
import { validatedQuery } from '../validation/validate'
import type {
  BindingConflictResolveBody,
  PhoneCodeBody,
  PhoneLoginBody,
  WechatBindQuery,
  WechatLoginUrlQuery,
  WechatPhoneBindBody,
  WechatTicketBody
} from '../validation/schemas'
import {
  checkRegisterUsername,
  sendBindPhoneSms,
  sendPhoneLoginSms,
  sendRegisterSms
} from '../services/sms.service'
import { RegisterWaitError } from '../services/register-throttle'
import { archiveChild, createChild, listChildren, renameChild, setActiveLearner } from '../services/family.service'
import { listSessions, revokeAllSessions, revokeSession, type SessionContext } from '../services/auth-session.service'
import { deleteAccount, exportAccount } from '../services/account.service'
import { dropSessionCache, dropUserCache } from '../services/auth-cache.service'

function sessionContext(req: Request): SessionContext {
  return {
    userAgent: String(req.headers['user-agent'] || ''),
    ip: String(req.ip || '')
  }
}

/** 学生增删/切换后清掉当前会话缓存，让下一次请求重新解析 activeLearnerId。 */
async function invalidateLearnerCache(req: Request): Promise<void> {
  await Promise.all([dropSessionCache(req.sessionId), dropUserCache(req.userId)])
}

function waitBody(error: unknown) {
  if (!(error instanceof RegisterWaitError)) return {}
  return { waitMs: error.waitMs, tomorrow: error.tomorrow }
}

export async function checkUsernameHandler(req: Request, res: Response) {
  try {
    const data = await checkRegisterUsername(req.body.username, String(req.ip || ''))
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message, ...waitBody(error) })
  }
}

export async function sendSmsHandler(req: Request, res: Response) {
  try {
    const data = await sendRegisterSms(req.body.phone, String(req.ip || ''))
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message, ...waitBody(error) })
  }
}

export async function registerHandler(req: Request, res: Response) {
  try {
    const { username, password, phone, code } = req.body
    const result = await register({ username, password, phone, code }, sessionContext(req))
    res.status(201).json(result)
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function loginHandler(req: Request, res: Response) {
  try {
    const { username, password, code } = req.body

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' })
    }

    const result = await login({ username, password, code }, sessionContext(req))
    res.status(200).json(result)
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function refreshHandler(req: Request, res: Response) {
  try {
    const { refreshToken: token } = req.body

    if (!token) {
      return res.status(400).json({ error: 'Refresh token is required' })
    }

    const result = await refreshToken(token, sessionContext(req))
    res.status(200).json(result)
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function logoutHandler(req: Request, res: Response) {
  try {
    if (req.sessionId) await revokeSession(req.sessionId)
    res.status(200).json({ success: true })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function logoutAllHandler(req: Request, res: Response) {
  try {
    await revokeAllSessions(req.userId!)
    res.status(200).json({ success: true })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function sessionsHandler(req: Request, res: Response) {
  try {
    const data = await listSessions(req.userId!, req.sessionId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function twoFactorStatusHandler(req: Request, res: Response) {
  try {
    const data = await getTwoFactorStatus(req.userId!)
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function twoFactorSetupHandler(req: Request, res: Response) {
  try {
    const data = await setupTwoFactor(req.userId!)
    const qrCodeDataUrl = await QRCode.toDataURL(data.otpauth, {
      width: 260,
      margin: 1,
      errorCorrectionLevel: 'M'
    })
    res.status(200).json({ success: true, data: { ...data, qrCodeDataUrl } })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function twoFactorEnableHandler(req: Request, res: Response) {
  try {
    const data = await enableTwoFactor(req.userId!, String(req.body?.code || ''))
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function twoFactorDisableHandler(req: Request, res: Response) {
  try {
    const data = await disableTwoFactor(req.userId!, String(req.body?.password || ''))
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function changePasswordHandler(req: Request, res: Response) {
  try {
    const data = await changePassword(
      req.userId!,
      String(req.body?.currentPassword || ''),
      String(req.body?.newPassword || '')
    )
    res.status(200).json({ success: true, data })
  } catch (error) {
    // 密码错误返回 400，避免客户端按 401 处理成会话过期
    res.status(400).json({ success: false, error: (error as Error).message })
  }
}

export async function exportAccountHandler(req: Request, res: Response) {
  try {
    const data = await exportAccount(req.userId!)
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function deleteAccountHandler(req: Request, res: Response) {
  try {
    await deleteAccount(req.userId!, String(req.body?.password || ''))
    res.status(200).json({ success: true })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function profileHandler(req: Request, res: Response) {
  try {
    const user = await getProfile(req.userId!)
    res.status(200).json({ success: true, data: user })
  } catch (error) {
    res.status(404).json({ error: (error as Error).message })
  }
}

export async function updateProfileHandler(req: Request, res: Response) {
  try {
    const user = await updateDisplayName(req.userId!, String(req.body?.displayName || ''))
    res.status(200).json({ success: true, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function onboardHandler(req: Request, res: Response) {
  try {
    const user = await completeOnboarding(req.userId!, req.body?.subject)
    res.status(200).json({ success: true, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function setSubjectHandler(req: Request, res: Response) {
  try {
    const user = await setActiveSubject(req.userId!, String(req.body?.subject || ''))
    res.status(200).json({ success: true, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function listStudentsHandler(req: Request, res: Response) {
  try {
    const children = await listChildren(req.userId!)
    res.status(200).json({ success: true, data: children })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function createStudentHandler(req: Request, res: Response) {
  try {
    const learner = await createChild(req.userId!, String(req.body?.name || ''))
    const user = await getProfile(req.userId!)
    await invalidateLearnerCache(req)
    res.status(201).json({ success: true, learner, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function renameStudentHandler(req: Request, res: Response) {
  try {
    const learner = await renameChild(req.userId!, req.params.id, String(req.body?.name || ''))
    const user = await getProfile(req.userId!)
    res.status(200).json({ success: true, learner, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function archiveStudentHandler(req: Request, res: Response) {
  try {
    await archiveChild(req.userId!, req.params.id)
    const user = await getProfile(req.userId!)
    await invalidateLearnerCache(req)
    res.status(200).json({ success: true, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function setActiveStudentHandler(req: Request, res: Response) {
  try {
    const learner = await setActiveLearner(req.userId!, String(req.body?.studentId || req.body?.id || ''))
    const user = await getProfile(req.userId!)
    await invalidateLearnerCache(req)
    res.status(200).json({ success: true, learner, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function setRoleHandler(req: Request, res: Response) {
  try {
    const user = await setActiveRole(req.userId!, String(req.body?.role || ''), String(req.body?.studentId || req.body?.id || ''))
    await invalidateLearnerCache(req)
    res.status(200).json({ success: true, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function bindGuestPhoneHandler(req: Request, res: Response) {
  try {
    const user = await bindGuestPhone(req.userId!, String(req.body?.phone || ''), String(req.body?.code || ''))
    res.status(200).json({ success: true, user })
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function wechatLoginHandler(req: Request, res: Response) {
  try {
    const { code } = req.body
    const result = await wechatGuestLogin(code, sessionContext(req))
    res.status(200).json(result)
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

function requestOrigin(req: Request): string {
  return `${req.protocol}://${req.get('host') || ''}`
}

export async function wechatLoginUrlHandler(req: Request, res: Response) {
  try {
    const query = validatedQuery<WechatLoginUrlQuery>(res)
    const data = await createWechatLoginUrl({
      mode: query.mode,
      userAgent: String(req.headers['user-agent'] || ''),
      requestOrigin: requestOrigin(req)
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message })
  }
}

export async function wechatCallbackHandler(req: Request, res: Response) {
  try {
    const result = await handleWechatOAuthCallback({
      code: typeof req.query.code === 'string' ? req.query.code : '',
      state: typeof req.query.state === 'string' ? req.query.state : '',
      error: typeof req.query.error === 'string' ? req.query.error : '',
      requestOrigin: requestOrigin(req)
    })
    res.redirect(302, result.redirectUrl)
  } catch (error) {
    const appBase = normalizeAppBase(process.env.WECHAT_OAUTH_APP_URL, requestOrigin(req))
    res.redirect(302, wechatLoginRedirect(appBase, { error: (error as Error).message || '微信登录失败' }))
  }
}

export async function wechatExchangeHandler(req: Request, res: Response) {
  try {
    const { ticket } = req.body as WechatTicketBody
    const result = await exchangeWechatTicket(ticket, sessionContext(req))
    res.status(200).json(result)
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function wechatBindUrlHandler(req: Request, res: Response) {
  try {
    const query = validatedQuery<WechatBindQuery>(res)
    const data = await createWechatBindUrl({
      redirect: query.redirect,
      mode: query.mode,
      userAgent: String(req.headers['user-agent'] || ''),
      requestOrigin: requestOrigin(req)
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message })
  }
}

function sendBindingError(res: Response, error: unknown) {
  if (error instanceof BindingError) {
    return res.status(error.status).json({
      success: false,
      error: error.message,
      code: error.code
    })
  }
  const code = (error as Error).message
  if (code === 'WECHAT_OPENID_TAKEN' || code === 'WECHAT_UNIONID_TAKEN') {
    return res.status(409).json({ success: false, error: '该微信已绑定其他账号', code })
  }
  if (code === 'WECHAT_OA_ALREADY_BOUND' || code === 'WECHAT_ALREADY_BOUND') {
    return res.status(409).json({ success: false, error: '当前账号已绑定其他微信', code })
  }
  if (code === 'WECHAT_BIND_TICKET_INVALID') {
    return res.status(400).json({ success: false, error: '微信授权已过期，请重试', code })
  }
  if (code === 'CONFLICT_EXPIRED') {
    return res.status(400).json({ success: false, error: '操作已过期，请重新验证', code })
  }
  const message = typeof (error as Error)?.message === 'string' && (error as Error).message.length > 0
    ? (error as Error).message
    : '绑定失败，请重试'
  return res.status(400).json({ success: false, error: message, code: code || undefined })
}

export async function wechatBindHandler(req: Request, res: Response) {
  try {
    const { ticket } = req.body as WechatTicketBody
    const result = await bindWithWechatTicket(req.userId!, ticket)
    if (result.status === 'conflict') {
      return res.status(409).json({
        success: false,
        error: result.message,
        code: result.code,
        conflict: result.conflict
      })
    }
    res.status(200).json({ success: true, data: { bound: true, user: result.user } })
  } catch (error) {
    sendBindingError(res, error)
  }
}

export async function accountBindingsHandler(req: Request, res: Response) {
  try {
    const data = await getAccountBindings(req.userId!)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendBindingError(res, error)
  }
}

export async function phoneLoginSendCodeHandler(req: Request, res: Response) {
  try {
    const data = await sendPhoneLoginSms(req.body.phone, String(req.ip || ''))
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message, ...waitBody(error) })
  }
}

export async function phoneLoginHandler(req: Request, res: Response) {
  try {
    const body = req.body as PhoneLoginBody
    const result = await loginWithPhone(body.phone, body.code, sessionContext(req))
    res.status(200).json(result)
  } catch (error) {
    res.status(400).json({ error: (error as Error).message })
  }
}

export async function bindPhoneSendCodeHandler(req: Request, res: Response) {
  try {
    const body = req.body as PhoneCodeBody
    const data = await sendBindPhoneSms(body.phone, String(req.ip || ''))
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message, ...waitBody(error) })
  }
}

export async function bindPhoneHandler(req: Request, res: Response) {
  try {
    const body = req.body as PhoneLoginBody
    const result = await bindPhoneWithSms(req.userId!, body.phone, body.code)
    if (result.status === 'conflict') {
      return res.status(409).json({
        success: false,
        error: result.message,
        code: result.code,
        conflict: result.conflict
      })
    }
    res.status(200).json({ success: true, data: { bound: true, user: result.user } })
  } catch (error) {
    sendBindingError(res, error)
  }
}

export async function bindWechatPhoneHandler(req: Request, res: Response) {
  try {
    const body = req.body as WechatPhoneBindBody
    const result = await bindPhoneWithWechatCode(req.userId!, body.code)
    if (result.status === 'conflict') {
      return res.status(409).json({
        success: false,
        error: result.message,
        code: result.code,
        conflict: result.conflict
      })
    }
    res.status(200).json({ success: true, data: { bound: true, user: result.user } })
  } catch (error) {
    sendBindingError(res, error)
  }
}

export async function bindWechatMiniProgramHandler(req: Request, res: Response) {
  try {
    const code = String(req.body?.code || '')
    const result = await bindWechatWithMiniProgramCode(req.userId!, code)
    if (result.status === 'conflict') {
      return res.status(409).json({
        success: false,
        error: result.message,
        code: result.code,
        conflict: result.conflict
      })
    }
    res.status(200).json({ success: true, data: { bound: true, user: result.user } })
  } catch (error) {
    sendBindingError(res, error)
  }
}

export async function resolveBindingConflictHandler(req: Request, res: Response) {
  try {
    const body = req.body as BindingConflictResolveBody
    const data = await resolveBindingConflict(
      req.userId!,
      body.token,
      body.action,
      sessionContext(req)
    )
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendBindingError(res, error)
  }
}
