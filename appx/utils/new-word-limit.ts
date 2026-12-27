/** 智能推荐到了每日新词上限、又没有要复习的词时，问学生要不要再学一组。 */
export function askExtraNewWords(): Promise<boolean> {
  return new Promise(resolve => {
    uni.showModal({
      title: '今天的新词学完了',
      content: '暂时也没有要复习的词。要再学一组新词吗？',
      confirmText: '再学一组',
      cancelText: '明天再学',
      success: res => resolve(res.confirm === true),
      fail: () => resolve(false)
    })
  })
}
