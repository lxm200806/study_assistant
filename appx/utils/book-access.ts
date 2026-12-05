import { useUserStore } from '@/stores/user'
import { useEntitlementsStore } from '@/stores/entitlements'
import { PERMISSIONS } from '@/utils/permissions'

/** 与现有 uni-app 的 isBookAccessible 保持一致；会员/权限接入后由 entitlements 决定。 */
export function isBookAccessible(bookCode: string, isFree?: boolean): boolean {
  const userStore = useUserStore()
  const entitlements = useEntitlementsStore()
  if (userStore.isAdmin || entitlements.has(PERMISSIONS.ENGLISH_BOOKS_ALL)) return true
  if (isFree === true || bookCode === 'mse-ket' || bookCode === 'ket') return true
  if (bookCode.indexOf('pep-g') === 0) return true
  return false
}
