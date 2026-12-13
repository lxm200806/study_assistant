import { useUserStore } from '@/stores/user'

/** APPX 版页面守卫：语言/角色未就绪时回到正确入口。 */
export async function requireEnglishStudent(): Promise<boolean> {
  const userStore = useUserStore()
  if (!(await userStore.checkLogin())) {
    uni.reLaunch({ url: '/pages/login/login' })
    return false
  }
  if (!userStore.roleChosen) {
    uni.reLaunch({ url: '/pages/family/students' })
    return false
  }
  if (!userStore.isStudentRole) {
    uni.showToast({ title: '请先选择一个角色学习', icon: 'none' })
    uni.reLaunch({ url: '/pages/family/students' })
    return false
  }
  if (userStore.isChinese) {
    uni.showToast({ title: '请先切换到英语', icon: 'none' })
    uni.reLaunch({ url: '/pages/home/home' })
    return false
  }
  return true
}

export async function requireChineseStudent(): Promise<boolean> {
  const userStore = useUserStore()
  if (!(await userStore.checkLogin())) {
    uni.reLaunch({ url: '/pages/login/login' })
    return false
  }
  if (!userStore.roleChosen) {
    uni.reLaunch({ url: '/pages/family/students' })
    return false
  }
  if (!userStore.isStudentRole) {
    uni.showToast({ title: '请先选择一个角色学习', icon: 'none' })
    uni.reLaunch({ url: '/pages/family/students' })
    return false
  }
  if (!userStore.isAdmin || !userStore.isChinese) {
    if (!userStore.isAdmin) {
      uni.reLaunch({ url: '/pages/vocabulary-practice/index' })
      return false
    }
    uni.showToast({ title: '请先切换到语文', icon: 'none' })
    uni.reLaunch({ url: '/pages/home/home' })
    return false
  }
  return true
}

/** 登录后的默认落地页。 */
export function goToLanding(): void {
  const userStore = useUserStore()
  if (userStore.isStudentRole) {
    uni.reLaunch({
      url: userStore.isChinese ? '/pages/home/home' : '/pages/vocabulary-practice/index'
    })
    return
  }
  uni.reLaunch({ url: '/pages/family/students' })
}
