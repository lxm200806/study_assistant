import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const authMocks = vi.hoisted(() => ({
  login: vi.fn(),
  register: vi.fn(),
  wechatExchange: vi.fn(),
  profile: vi.fn(),
  updateProfile: vi.fn(),
  logout: vi.fn(),
  onboard: vi.fn(),
  setSubject: vi.fn(),
  setRole: vi.fn(),
  students: vi.fn(),
  createStudent: vi.fn(),
  setActiveStudent: vi.fn(),
  renameStudent: vi.fn(),
  archiveStudent: vi.fn()
}))

vi.mock('@/services/auth', () => ({ authAPI: authMocks }))

vi.mock('@/services/entitlements', () => ({
  entitlementsAPI: {
    get: vi.fn(async () => ({
      data: {
        accountId: 'account-1',
        isAdmin: false,
        permissions: {},
        subscriptions: [],
        credits: { balance: 0 },
        legacyPlan: { plan: 'free', expiresAt: null }
      }
    }))
  }
}))

import { useUserStore } from '@/stores/user'
import type { AuthUser } from '@/types/auth'

const demoUser: AuthUser = {
  id: 'account-1',
  username: 'mptest_20261205',
  isAdmin: false,
  hasOnboarded: true,
  plan: 'free',
  activeSubject: 'english',
  activeRole: 'parent',
  activeLearnerId: 'learner-1',
  learner: { id: 'learner-1', name: '小明' },
  children: [{ id: 'learner-1', name: '小明' }]
}

let storage: Map<string, unknown>
let reLaunch: ReturnType<typeof vi.fn>
let loginReLaunch: ReturnType<typeof vi.fn>

beforeEach(() => {
  storage = new Map()
  reLaunch = vi.fn()
  loginReLaunch = vi.fn()
  setActivePinia(createPinia())
  vi.useFakeTimers()
  vi.stubGlobal('uni', {
    getStorageSync: (key: string) => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key: string, value: unknown) => {
      storage.set(key, value)
    },
    removeStorageSync: (key: string) => {
      storage.delete(key)
    },
    showToast: vi.fn(),
    showModal: vi.fn(),
    reLaunch: (options: { url: string }) => {
      if (options.url.includes('login')) loginReLaunch(options)
      else reLaunch(options)
    }
  })
  vi.clearAllMocks()
})

describe('appx user store', () => {
  it('logs in, stores tokens, and lands on role selection', async () => {
    authMocks.login.mockResolvedValue({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      user: demoUser
    })
    authMocks.setRole.mockResolvedValue({
      user: { ...demoUser, activeRole: 'parent' }
    })

    const store = useUserStore()
    await store.login('mptest_20261205', 'test123456')
    await vi.runAllTimersAsync()

    expect(storage.get('accessToken')).toBe('access-1')
    expect(storage.get('refreshToken')).toBe('refresh-1')
    expect(store.isLoggedIn).toBe(true)
    expect(store.learnerName).toBe('小明')
    expect(authMocks.setRole).toHaveBeenCalledWith('parent')
    expect(reLaunch).toHaveBeenCalledWith({ url: '/pages/family/students' })
  })

  it('restores a stored session and enters a student role', async () => {
    storage.set('accessToken', 'access-1')
    storage.set('user', demoUser)
    authMocks.setRole.mockResolvedValue({
      user: {
        ...demoUser,
        activeRole: 'student',
        activeLearnerId: 'learner-1',
        learner: { id: 'learner-1', name: '小明' }
      }
    })

    const store = useUserStore()
    expect(await store.checkLogin()).toBe(true)
    expect(store.isLoggedIn).toBe(true)

    await store.chooseStudentRole('learner-1')
    expect(store.activeRole).toBe('student')
    expect(store.activeLearnerId).toBe('learner-1')
    expect(storage.get('roleChosen')).toBe('1')
  })

  it('keeps a normal account on English even if the profile says Chinese', async () => {
    storage.set('accessToken', 'access-1')
    storage.set('user', { ...demoUser, activeSubject: 'chinese', isAdmin: false })
    authMocks.setSubject.mockResolvedValue({ user: { ...demoUser, activeSubject: 'english' } })

    const store = useUserStore()
    expect(await store.checkLogin()).toBe(true)
    expect(store.isChinese).toBe(false)
    expect(authMocks.setSubject).toHaveBeenCalledWith('english')
  })

  it('logs in with a WeChat OAuth ticket and lands on role selection', async () => {
    authMocks.wechatExchange.mockResolvedValue({
      accessToken: 'access-wx',
      refreshToken: 'refresh-wx',
      user: demoUser
    })
    authMocks.setRole.mockResolvedValue({
      user: { ...demoUser, activeRole: 'parent' }
    })

    const store = useUserStore()
    const ok = await store.loginWithWechatTicket('ticket-1')
    await vi.runAllTimersAsync()

    expect(ok).toBe(true)
    expect(authMocks.wechatExchange).toHaveBeenCalledWith('ticket-1')
    expect(storage.get('accessToken')).toBe('access-wx')
    expect(storage.get('refreshToken')).toBe('refresh-wx')
    expect(store.isLoggedIn).toBe(true)
    expect(reLaunch).toHaveBeenCalledWith({ url: '/pages/family/students' })
  })

  it('returns false and keeps the session cleared when the WeChat ticket is invalid', async () => {
    authMocks.wechatExchange.mockRejectedValue(new Error('登录凭证无效或已过期'))

    const store = useUserStore()
    const ok = await store.loginWithWechatTicket('bad-ticket')

    expect(ok).toBe(false)
    expect(storage.has('accessToken')).toBe(false)
    expect(store.isLoggedIn).toBe(false)
    expect(reLaunch).not.toHaveBeenCalled()
  })

  it('updates the account nickname through the profile endpoint', async () => {
    storage.set('accessToken', 'access-1')
    storage.set('user', demoUser)
    authMocks.updateProfile.mockResolvedValue({
      user: { ...demoUser, displayName: '张三' }
    })

    const store = useUserStore()
    expect(await store.checkLogin()).toBe(true)
    await store.setDisplayName('  张三  ')

    expect(authMocks.updateProfile).toHaveBeenCalledWith('张三')
    expect(store.displayName).toBe('张三')
  })

  it('clears tokens and returns to login on logout', () => {
    storage.set('accessToken', 'access-1')
    storage.set('refreshToken', 'refresh-1')
    storage.set('user', demoUser)
    authMocks.logout.mockResolvedValue({ success: true })

    const store = useUserStore()
    store.logout()

    expect(storage.has('accessToken')).toBe(false)
    expect(storage.has('refreshToken')).toBe(false)
    expect(store.isLoggedIn).toBe(false)
    expect(loginReLaunch).toHaveBeenCalledWith({ url: '/pages/login/login' })
  })
})
