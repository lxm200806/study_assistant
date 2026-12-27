import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { authAPI } from '@/services/auth'
import { clearTokenPair, getAuthToken, saveTokenPair } from '@/services/client'
import { unwrapStorage } from '@/platform/storage'
import { useEntitlementsStore } from '@/stores/entitlements'
import { useVocabularyStore } from '@/stores/vocabulary'
import { subjectForAccount } from '@/utils/account-access'
import type { ActiveRole, AuthUser, LearnerInfo, Subject } from '@/types/auth'

const ROLE_CHOSEN_KEY = 'roleChosen'
const USER_STORAGE_KEY = 'user'

function readStoredUser(): AuthUser | null {
  const raw = uni.getStorageSync(USER_STORAGE_KEY)
  const unwrapped = unwrapStorage<AuthUser>(raw)
  if (unwrapped != null) return unwrapped
  return raw as AuthUser | null
}

export const useUserStore = defineStore('user', () => {
  const isLoggedIn = ref(false)
  const username = ref('')
  const userId = ref('')
  const isAdmin = ref(false)
  const hasOnboarded = ref(true)
  const plan = ref('free')
  const activeSubject = ref<Subject>('english')
  const activeRole = ref<ActiveRole>('parent')
  const displayName = ref('')
  const activeLearnerId = ref<string | null>(null)
  const learner = ref<LearnerInfo | null>(null)
  const children = ref<LearnerInfo[]>([])
  const roleChosen = ref(false)
  const isGuest = ref(false)

  let lastPreferenceLearnerId = ''

  function syncLearnerBookPreferences(force = true): void {
    const learnerId = activeLearnerId.value
    if (learnerId == null || learnerId.length === 0) return
    void useVocabularyStore()
      .syncBookPreferences(learnerId, { force })
      .catch(() => undefined)
  }

  const isChinese = computed(() => activeSubject.value === 'chinese')
  const isParent = computed(() => activeRole.value === 'parent')
  const isStudentRole = computed(() => activeRole.value === 'student')
  const learnerName = computed(() => {
    const current = learner.value
    if (current != null && current.name.length > 0) return current.name
    if (displayName.value.length > 0) return displayName.value
    return username.value
  })

  function persistUser(user: AuthUser): void {
    username.value = user.username
    userId.value = user.id
    isAdmin.value = user.isAdmin === true
    isGuest.value = user.isGuest === true
    hasOnboarded.value = user.hasOnboarded !== false
    plan.value = user.plan != null && user.plan.length > 0 ? user.plan : 'free'
    const nextSubject = subjectForAccount(isAdmin.value, user.activeSubject)
    const resetChinese = nextSubject === 'english' && user.activeSubject === 'chinese'
    activeSubject.value = nextSubject
    activeRole.value = user.activeRole === 'student' ? 'student' : 'parent'
    displayName.value =
      user.displayName != null && user.displayName.length > 0 ? user.displayName : user.username
    activeLearnerId.value = user.activeLearnerId != null ? user.activeLearnerId : user.learner?.id ?? null
    learner.value = user.learner ?? null
    children.value = user.children ?? []

    uni.setStorageSync(USER_STORAGE_KEY, {
      ...user,
      accountType: 'parent',
      activeSubject: activeSubject.value,
      activeRole: activeRole.value,
      displayName: displayName.value,
      activeLearnerId: activeLearnerId.value,
      learner: learner.value,
      children: children.value
    })
    if (resetChinese) {
      void authAPI.setSubject('english').catch(() => undefined)
    }
    const nextLearnerId = activeLearnerId.value != null ? activeLearnerId.value : ''
    if (nextLearnerId.length > 0 && nextLearnerId !== lastPreferenceLearnerId) {
      lastPreferenceLearnerId = nextLearnerId
      syncLearnerBookPreferences(true)
    }
  }

  function applyProfile(user: AuthUser): void {
    persistUser(user)
  }

  function markRoleChosen(): void {
    roleChosen.value = true
    uni.setStorageSync(ROLE_CHOSEN_KEY, '1')
  }

  function clearRoleChosen(): void {
    roleChosen.value = false
    uni.removeStorageSync(ROLE_CHOSEN_KEY)
  }

  function setOnboarded(value: boolean): void {
    hasOnboarded.value = value
    const user = readStoredUser()
    if (user != null) {
      persistUser({
        ...user,
        hasOnboarded: value,
        activeSubject: activeSubject.value,
        activeRole: activeRole.value
      })
    }
  }

  async function setSubject(subject: Subject, persistRemote = true): Promise<void> {
    subject = subjectForAccount(isAdmin.value, subject)
    activeSubject.value = subject
    const user = readStoredUser()
    if (user != null) persistUser({ ...user, activeSubject: subject })
    if (persistRemote) {
      try {
        const result = await authAPI.setSubject(subject)
        if (result.user != null) persistUser(result.user)
      } catch (_) {
        // 网络短暂不可用时保留本地切换结果
      }
    }
  }

  async function refreshProfile(): Promise<void> {
    try {
      const result = await authAPI.profile()
      const profile = result.data
      if (profile != null) persistUser(profile)
      await useEntitlementsStore().load(true)
    } catch (_) {
      // 交给外层的登录态检查
    }
  }

  async function setDisplayName(name: string): Promise<void> {
    const result = await authAPI.updateProfile(name.trim())
    if (result.user != null) persistUser(result.user)
  }

  async function createStudent(name: string): Promise<LearnerInfo | undefined> {
    const result = await authAPI.createStudent(name)
    if (result.user != null) persistUser(result.user)
    return result.learner
  }

  async function switchStudent(studentId: string): Promise<void> {
    const result = await authAPI.setActiveStudent(studentId)
    if (result.user != null) persistUser(result.user)
  }

  async function chooseParentRole(): Promise<void> {
    const result = await authAPI.setRole('parent')
    if (result.user != null) persistUser(result.user)
    else {
      activeRole.value = 'parent'
    }
    markRoleChosen()
  }

  async function chooseStudentRole(studentId: string): Promise<void> {
    const result = await authAPI.setRole('student', studentId)
    if (result.user != null) {
      persistUser(result.user)
    } else {
      activeRole.value = 'student'
      activeLearnerId.value = studentId
      const match = children.value.find((item: LearnerInfo) => item.id === studentId)
      if (match != null) learner.value = match
    }
    markRoleChosen()
  }

  async function renameStudent(studentId: string, name: string): Promise<void> {
    const result = await authAPI.renameStudent(studentId, name)
    if (result.user != null) persistUser(result.user)
  }

  async function removeStudent(studentId: string): Promise<void> {
    const previousLearnerId = activeLearnerId.value
    const result = await authAPI.archiveStudent(studentId)
    if (result.user != null) persistUser(result.user)
    if (studentId === previousLearnerId) {
      learner.value = null
      activeLearnerId.value = null
    }
  }

  function goRoles(): void {
    uni.reLaunch({ url: '/pages/family/students' })
  }

  function goHome(): void {
    uni.reLaunch({
      url: isChinese.value ? '/pages/home/home' : '/pages/vocabulary-practice/index'
    })
  }

  async function ensureAccountReady(): Promise<void> {
    if (!hasOnboarded.value) {
      try {
        const result = await authAPI.onboard('english')
        if (result.user != null) persistUser(result.user)
        else setOnboarded(true)
      } catch (_) {
        setOnboarded(true)
      }
      await setSubject('english', false)
    }
    try {
      await chooseParentRole()
    } catch (_) {
      markRoleChosen()
      activeRole.value = 'parent'
    }
  }

  function navigateAfterAuth(): void {
    setTimeout(() => {
      void (async () => {
        await ensureAccountReady()
        goRoles()
      })()
    }, 400)
  }

  function adoptSession(result: { accessToken?: string; refreshToken?: string; user?: AuthUser }): void {
    if (result.accessToken == null || result.accessToken.length === 0) {
      throw new Error('登录失败')
    }
    saveTokenPair(result.accessToken, result.refreshToken)
    if (result.user != null) persistUser(result.user)
    markRoleChosen()
    isLoggedIn.value = true
    syncLearnerBookPreferences(true)
  }

  async function login(user: string, password: string, code?: string): Promise<void> {
    try {
      const result = await authAPI.login(user, password, code)
      if (result.accessToken != null && result.accessToken.length > 0) {
        saveTokenPair(result.accessToken, result.refreshToken)
        clearRoleChosen()
        if (result.user != null) persistUser(result.user)
        isLoggedIn.value = true
        syncLearnerBookPreferences(true)
        await useEntitlementsStore().load(true)
        uni.showToast({ title: '登录成功', icon: 'success' })
        navigateAfterAuth()
      }
    } catch (error) {
      const message = errorMessage(error, '登录失败')
      uni.showToast({ title: message, icon: 'none' })
    }
  }

  /** 手机号 + 短信验证码登录（网页版绑定手机号后可用）。 */
  async function loginWithPhone(phone: string, code: string): Promise<void> {
    try {
      const result = await authAPI.loginByPhone(phone, code)
      if (result.accessToken != null && result.accessToken.length > 0) {
        saveTokenPair(result.accessToken, result.refreshToken)
        clearRoleChosen()
        if (result.user != null) persistUser(result.user)
        isLoggedIn.value = true
        syncLearnerBookPreferences(true)
        await useEntitlementsStore().load(true)
        uni.showToast({ title: '登录成功', icon: 'success' })
        navigateAfterAuth()
      }
    } catch (error) {
      const message = errorMessage(error, '登录失败')
      uni.showToast({ title: message, icon: 'none' })
    }
  }

  /** 绑定冲突时选择保留原账号：换用新账号令牌并刷新本地资料。 */
  async function applyAccountSwitch(payload: {
    accessToken?: string
    refreshToken?: string
    user?: AuthUser
  }): Promise<void> {
    if (payload.accessToken == null || payload.accessToken.length === 0) {
      throw new Error('账号切换失败')
    }
    saveTokenPair(payload.accessToken, payload.refreshToken)
    if (payload.user != null) persistUser(payload.user)
    markRoleChosen()
    isLoggedIn.value = true
    syncLearnerBookPreferences(true)
    await useEntitlementsStore().load(true)
  }

  async function register(user: string, password: string, phone?: string, code?: string): Promise<void> {
    try {
      const result = await authAPI.register(user, password, phone, code)
      if (result.accessToken != null && result.accessToken.length > 0) {
        saveTokenPair(result.accessToken, result.refreshToken)
        clearRoleChosen()
        if (result.user != null) {
          persistUser({ ...result.user, hasOnboarded: false })
        }
        isLoggedIn.value = true
        syncLearnerBookPreferences(true)
        await useEntitlementsStore().load(true)
        uni.showToast({ title: '注册成功', icon: 'success' })
        navigateAfterAuth()
      }
    } catch (error) {
      const message = errorMessage(error, '注册失败')
      uni.showToast({ title: message, icon: 'none' })
    }
  }

  /** 网页版微信登录：用 OAuth 回跳的一次性 ticket 兑换会话，按普通登录完成后续跳转。 */
  async function loginWithWechatTicket(ticket: string): Promise<boolean> {
    try {
      const result = await authAPI.wechatExchange(ticket)
      if (result.accessToken == null || result.accessToken.length === 0) {
        throw new Error('微信登录失败')
      }
      saveTokenPair(result.accessToken, result.refreshToken)
      clearRoleChosen()
      if (result.user != null) persistUser(result.user)
      isLoggedIn.value = true
      syncLearnerBookPreferences(true)
      await useEntitlementsStore().load(true)
      uni.showToast({ title: '登录成功', icon: 'success' })
      navigateAfterAuth()
      return true
    } catch (error) {
      const message = errorMessage(error, '微信登录失败')
      uni.showToast({ title: message, icon: 'none' })
      return false
    }
  }

  function clearSession(options: { toast?: string } = {}): void {
    useEntitlementsStore().reset()
    isLoggedIn.value = false
    username.value = ''
    userId.value = ''
    isAdmin.value = false
    isGuest.value = false
    hasOnboarded.value = true
    plan.value = 'free'
    activeSubject.value = 'english'
    activeRole.value = 'parent'
    displayName.value = ''
    activeLearnerId.value = null
    learner.value = null
    children.value = []
    lastPreferenceLearnerId = ''
    clearRoleChosen()
    clearTokenPair()
    uni.removeStorageSync(USER_STORAGE_KEY)
    if (options.toast != null && options.toast.length > 0) {
      uni.showToast({ title: options.toast, icon: 'none' })
    }
    uni.reLaunch({ url: '/pages/login/login' })
  }

  function logout(): void {
    void authAPI.logout().catch(() => undefined)
    clearSession({ toast: '已退出登录' })
  }

  async function checkLogin(): Promise<boolean> {
    const token = getAuthToken()
    if (token == null) return false

    const user = readStoredUser()
    if (user != null) {
      persistUser({
        ...user,
        isAdmin: user.isAdmin === true,
        hasOnboarded: user.hasOnboarded !== false,
        plan: user.plan != null && user.plan.length > 0 ? user.plan : 'free',
        activeSubject: user.activeSubject === 'chinese' ? 'chinese' : 'english',
        activeRole: user.activeRole === 'student' ? 'student' : 'parent'
      })
    } else {
      await refreshProfile()
    }
    roleChosen.value = uni.getStorageSync(ROLE_CHOSEN_KEY) === '1'
    isLoggedIn.value = true
    await useEntitlementsStore().load()
    return true
  }

  return {
    isLoggedIn,
    username,
    userId,
    isAdmin,
    hasOnboarded,
    plan,
    activeSubject,
    isChinese,
    activeRole,
    displayName,
    isParent,
    isStudentRole,
    activeLearnerId,
    learner,
    children,
    learnerName,
    roleChosen,
    isGuest,
    adoptSession,
    login,
    loginWithPhone,
    applyAccountSwitch,
    register,
    loginWithWechatTicket,
    logout,
    clearSession,
    checkLogin,
    setOnboarded,
    setSubject,
    ensureAccountReady,
    createStudent,
    switchStudent,
    chooseParentRole,
    chooseStudentRole,
    renameStudent,
    removeStudent,
    refreshProfile,
    setDisplayName,
    applyProfile,
    goRoles,
    goHome,
    markRoleChosen,
    clearRoleChosen
  }
})

function errorMessage(error: unknown, fallback: string): string {
  if (error != null && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.length > 0) {
      if (message === 'Username already exists') return '这个用户名已被占用'
      if (message === 'Invalid credentials') return '用户名或密码错误'
      if (message === 'User not found') return '账号不存在，请检查后重试'
      if (message === 'Invalid wechat code') return '微信授权已失效，请重试'
      if (message === 'Username and password are required') return '请输入用户名和密码'
      if (message === 'Invalid refresh token') return '登录已失效，请重新登录'
      if (message === 'WECHAT_BIND_TICKET_INVALID' || message === 'state_invalid') {
        return '微信授权已过期，请重试'
      }
      if (/^[A-Za-z0-9 _:.-]+$/.test(message)) return fallback
      return message
    }
  }
  return fallback
}
