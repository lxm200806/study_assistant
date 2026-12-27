import { authAPI } from '@/services/auth'
import { getAuthToken } from '@/services/client'
import { useUserStore } from '@/stores/user'
import { useVocabularyStore } from '@/stores/vocabulary'

const PRACTICE_URL = '/pages/vocabulary-practice/index'
let pending: Promise<void> | null = null

export function readWechatLoginCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    uni.login({
      provider: 'weixin',
      success: (res: { code?: string }) => {
        if (res.code != null && res.code.length > 0) resolve(res.code)
        else reject(new Error('没有拿到微信 code'))
      },
      fail: () => reject(new Error('微信登录失败'))
    })
  })
}

async function chooseFirstBook(): Promise<void> {
  const saved = uni.getStorageSync('currentBookCode')
  if (typeof saved === 'string' && saved.trim().length > 0) return
  const vocabStore = useVocabularyStore()
  try {
    await vocabStore.loadBooks()
  } catch (_) {
    vocabStore.setCurrentBook('mse-ket')
    return
  }
  const first = vocabStore.books[0]
  vocabStore.setCurrentBook(first != null && first.code.length > 0 ? first.code : 'mse-ket')
}

async function enterAsGuestOnce(): Promise<void> {
  const userStore = useUserStore()
  const vocabStore = useVocabularyStore()
  if (getAuthToken() != null && (await userStore.checkLogin()) && userStore.isStudentRole && userStore.roleChosen) {
    await vocabStore.syncBookPreferences(userStore.activeLearnerId, { force: true })
    await chooseFirstBook()
    uni.reLaunch({ url: PRACTICE_URL })
    return
  }
  const code = await readWechatLoginCode()
  const result = await authAPI.wechat(code)
  userStore.adoptSession(result)
  await vocabStore.syncBookPreferences(userStore.activeLearnerId, { force: true })
  await chooseFirstBook()
  uni.reLaunch({ url: PRACTICE_URL })
}

/** 小程序静默游客。不弹授权窗，同一个 OpenID 回到同一个账号。 */
export function enterAsGuest(): Promise<void> {
  if (pending != null) return pending
  pending = enterAsGuestOnce().finally(() => {
    pending = null
  })
  return pending
}
