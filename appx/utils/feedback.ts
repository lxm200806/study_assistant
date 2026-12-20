/**
 * 长错误提示用弹窗完整展示。
 * uni-app x 的 H5 toast（uni.showToast icon:'none'）最大宽度只有 200px、最多 2 行，
 * 约 20 个汉字就会被截断；超过阈值改用 showModal 完整显示。
 */
export function showErrorDialog(message: string, fallback = '操作失败'): void {
  const content = message.trim().length > 0 ? message.trim() : fallback
  if (content.length > 16) {
    uni.showModal({
      title: '提示',
      content,
      showCancel: false,
      confirmText: '知道了'
    })
    return
  }
  uni.showToast({ title: content, icon: 'none' })
}
