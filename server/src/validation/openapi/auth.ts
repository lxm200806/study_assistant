import { registry, credentials, registerBody, refresh, activeStudent, onboardBody, subjectBody, studentNameBody, updateProfileBody, roleBody, idParams, deleteAccountBody, disableTwoFactorBody, changePasswordBody, twoFactorCodeBody, registerPushTokenBody, tokenResponse, refreshResponse, simpleSuccessResponse, reloginRequiredResponse, pushTokenRegistrationResponse, pushTokenRemovalResponse, sessionsResponse, anyDataResponse, twoFactorStatusResponse, twoFactorSetupResponse, twoFactorToggleResponse, activeStudentResponse, profileResponse, studentsResponse, studentMutationResponse, userMutationResponse, wechatLoginUrlQuery, wechatTicketBody, wechatBindQuery, wechatCodeBody, phoneCodeBody, phoneLoginBody, wechatPhoneBindBody, bindingConflictResolveBody, wechatOAuthUrlResponse, wechatBindResponse, accountBindingsResponse, bindingResultResponse, bindingConflictResolveResponse, badRequest, success } from './registry'

export function registerAuthPaths(): void {
  registry.registerPath({
    method: 'post',
    path: '/api/auth/register',
    tags: ['auth'],
    summary: '注册账号（需手机号 + 短信验证码）',
    request: { body: { content: { 'application/json': { schema: registerBody } } } },
    responses: { 201: success(tokenResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/login',
    tags: ['auth'],
    summary: '登录',
    request: { body: { content: { 'application/json': { schema: credentials } } } },
    responses: { 200: success(tokenResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/refresh',
    tags: ['auth'],
    summary: '刷新 access token',
    request: { body: { content: { 'application/json': { schema: refresh } } } },
    responses: { 200: success(refreshResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/auth/students/active',
    tags: ['auth'],
    summary: '切换当前学习者',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: activeStudent } } } },
    responses: { 200: success(activeStudentResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/profile',
    tags: ['auth'],
    summary: '当前账号资料',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(profileResponse) }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/auth/profile',
    tags: ['auth'],
    summary: '修改账号昵称',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: updateProfileBody } } } },
    responses: { 200: success(userMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/logout',
    tags: ['auth'],
    summary: '退出当前设备',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(simpleSuccessResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/logout-all',
    tags: ['auth'],
    summary: '退出全部设备',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(simpleSuccessResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/password',
    tags: ['auth'],
    summary: '修改密码',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: changePasswordBody } } } },
    responses: { 200: success(reloginRequiredResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/sessions',
    tags: ['auth'],
    summary: '当前账号设备会话',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(sessionsResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/2fa/status',
    tags: ['auth'],
    summary: '管理员两步验证状态',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(twoFactorStatusResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/2fa/setup',
    tags: ['auth'],
    summary: '生成管理员两步验证密钥',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(twoFactorSetupResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/2fa/enable',
    tags: ['auth'],
    summary: '启用管理员两步验证',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: twoFactorCodeBody } } } },
    responses: { 200: success(twoFactorToggleResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/2fa/disable',
    tags: ['auth'],
    summary: '关闭管理员两步验证',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: disableTwoFactorBody } } } },
    responses: { 200: success(twoFactorToggleResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/account/export',
    tags: ['auth'],
    summary: '导出账号数据',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(anyDataResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/account/delete',
    tags: ['auth'],
    summary: '注销账号',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: deleteAccountBody } } } },
    responses: { 200: success(simpleSuccessResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/onboard',
    tags: ['auth'],
    summary: '完成首次引导',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: onboardBody } } } },
    responses: { 200: success(userMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/auth/subject',
    tags: ['auth'],
    summary: '切换学科',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: subjectBody } } } },
    responses: { 200: success(userMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/students',
    tags: ['auth'],
    summary: '学习者列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(studentsResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/students',
    tags: ['auth'],
    summary: '创建学习者',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: studentNameBody } } } },
    responses: { 201: success(studentMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/auth/role',
    tags: ['auth'],
    summary: '切换家长/学生角色',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: roleBody } } } },
    responses: { 200: success(userMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/auth/students/{id}',
    tags: ['auth'],
    summary: '修改学习者昵称',
    security: [{ bearerAuth: [] }],
    request: {
      params: idParams,
      body: { content: { 'application/json': { schema: studentNameBody } } }
    },
    responses: { 200: success(studentMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'delete',
    path: '/api/auth/students/{id}',
    tags: ['auth'],
    summary: '归档学习者',
    security: [{ bearerAuth: [] }],
    request: { params: idParams },
    responses: { 200: success(userMutationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/wechat/url',
    tags: ['auth'],
    summary: '获取网页微信登录授权地址（PC 扫码 / 微信内公众号授权）',
    request: { query: wechatLoginUrlQuery },
    responses: { 200: success(wechatOAuthUrlResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/wechat/exchange',
    tags: ['auth'],
    summary: '用微信网页登录 ticket 兑换会话',
    request: { body: { content: { 'application/json': { schema: wechatTicketBody } } } },
    responses: { 200: success(tokenResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/wechat/bind-url',
    tags: ['auth'],
    summary: '获取绑定微信授权地址（微信内公众号 userinfo / 电脑网站应用扫码）',
    security: [{ bearerAuth: [] }],
    request: { query: wechatBindQuery },
    responses: { 200: success(wechatOAuthUrlResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/wechat/bind',
    tags: ['auth'],
    summary: '用一次性 bind ticket 绑定微信（冲突时返回 409 + conflict 选择凭证）',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: wechatTicketBody } } } },
    responses: { 200: success(wechatBindResponse), 400: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/auth/bindings',
    tags: ['auth'],
    summary: '当前账号手机号与微信绑定状态',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(accountBindingsResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/phone/login/send-code',
    tags: ['auth'],
    summary: '发送手机号登录验证码',
    request: { body: { content: { 'application/json': { schema: phoneCodeBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/phone/login',
    tags: ['auth'],
    summary: '手机号验证码登录',
    request: { body: { content: { 'application/json': { schema: phoneLoginBody } } } },
    responses: { 200: success(tokenResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/bindings/phone/send-code',
    tags: ['auth'],
    summary: '发送绑定手机号验证码',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: phoneCodeBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/bindings/phone',
    tags: ['auth'],
    summary: '验证码绑定手机号（被其他账号占用时返回 409 + conflict 选择凭证）',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: phoneLoginBody } } } },
    responses: { 200: success(bindingResultResponse), 400: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/bindings/phone/wechat',
    tags: ['auth'],
    summary: '小程序微信手机号授权 code 绑定手机号',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: wechatPhoneBindBody } } } },
    responses: { 200: success(bindingResultResponse), 400: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/bindings/wechat/mp',
    tags: ['auth'],
    summary: '小程序 wx.login code 绑定当前微信',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: wechatCodeBody } } } },
    responses: { 200: success(bindingResultResponse), 400: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/auth/bindings/conflict',
    tags: ['auth'],
    summary: '处理绑定冲突：保留当前账号合并或保留原账号切换',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: bindingConflictResolveBody } } } },
    responses: { 200: success(bindingConflictResolveResponse), 400: badRequest, 409: badRequest }
  })
}

export function registerPushPaths(): void {
  registry.registerPath({
    method: 'post',
    path: '/api/push/register',
    tags: ['push'],
    summary: '注册推送 token',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: registerPushTokenBody } } } },
    responses: { 201: success(pushTokenRegistrationResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'delete',
    path: '/api/push/register',
    tags: ['push'],
    summary: '移除推送 token',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: registerPushTokenBody } } } },
    responses: { 200: success(pushTokenRemovalResponse), 400: badRequest }
  })
}
