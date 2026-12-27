import { useUserStore } from '@/stores/user'
import { lastPrimaryBookCode, lastPrimaryUnitId } from '@/utils/primary'
import { articlePracticeEnabled } from '@/utils/article-access'

function openArticle(): void {
  const code = lastPrimaryBookCode()
  if (code.length === 0) {
    uni.reLaunch({ url: '/pages/primary/index' })
    return
  }
  const unit = lastPrimaryUnitId(code)
  uni.reLaunch({
    url: unit.length > 0
      ? `/pages/primary/unit?code=${encodeURIComponent(code)}&id=${encodeURIComponent(unit)}`
      : `/pages/primary/book?code=${encodeURIComponent(code)}`
  })
}

/** 原来底部「更多」里的入口。我的页打开时不再重复「账号」。 */
export function openMoreMenu(includeAccount: boolean): void {
  const userStore = useUserStore()
  const subjectLabel = userStore.isChinese ? '切换到英语' : '切换到语文'
  const items: Array<{ label: string; run: () => void }> = []
  if (!userStore.isChinese && articlePracticeEnabled(userStore.isAdmin)) {
    items.push({ label: '文章练习', run: () => openArticle() })
  }
  if (userStore.isAdmin) {
    items.push(
      { label: '口语', run: () => uni.navigateTo({ url: '/pages/speaking/speaking' }) },
      {
        label: subjectLabel,
        run: () => {
          const nextSubject = userStore.isChinese ? 'english' : 'chinese'
          void (async () => {
            try {
              await userStore.setSubject(nextSubject)
              uni.reLaunch({
                url: nextSubject === 'chinese' ? '/pages/home/home' : '/pages/vocabulary-practice/index'
              })
            } catch (error) {
              const message = error != null && typeof error === 'object' && 'message' in error
                ? String((error as { message: unknown }).message)
                : '切换学科失败'
              uni.showToast({ title: message, icon: 'none' })
            }
          })()
        }
      }
    )
  }
  items.push({ label: '主题', run: () => uni.navigateTo({ url: '/pages/theme/theme' }) })
  if (includeAccount) {
    items.push({ label: '账号', run: () => uni.reLaunch({ url: '/pages/mine/mine' }) })
  }
  items.push({ label: '切换学习者', run: () => uni.reLaunch({ url: '/pages/family/students' }) })
  uni.showActionSheet({
    itemList: items.map(item => item.label),
    success: (res: { tapIndex?: number }) => {
      const index = res.tapIndex
      if (index == null) return
      const picked = items[index]
      if (picked != null) picked.run()
    },
    fail: () => {}
  })
}
