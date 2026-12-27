/**
 * 窗口 / 视口 / H5 DOM 适配层。
 *
 * 页面与组件不要直接访问 `window` / `document`，统一通过这里的方法；
 * 非 H5 环境下监听类方法是空操作，跳转返回 false。
 */

export interface WindowSize {
  width: number
  height: number
}

/** 当前窗口尺寸：优先 getWindowInfo（新 API），回退 getSystemInfoSync；取不到时返回 0。 */
export function getWindowSize(): WindowSize {
  try {
    const uniAny = uni as unknown as {
      getWindowInfo?: () => { windowWidth?: number; windowHeight?: number }
    }
    const info = uniAny.getWindowInfo?.()
    const sys = uni.getSystemInfoSync()
    const width = info?.windowWidth != null ? info.windowWidth : sys.windowWidth
    const height = info?.windowHeight != null ? info.windowHeight : sys.windowHeight
    return { width: Number(width) || 0, height: Number(height) || 0 }
  } catch (_) {
    return { width: 0, height: 0 }
  }
}

export function getWindowWidth(): number {
  return getWindowSize().width
}

export function getDevicePixelRatio(): number {
  try {
    if (typeof uni !== 'undefined' && typeof uni.getSystemInfoSync === 'function') {
      const info = uni.getSystemInfoSync()
      const ratio = Number((info as { pixelRatio?: number }).pixelRatio)
      if (ratio > 0) return ratio
    }
  } catch (_) {
    // ignore
  }
  return 1
}

/** H5 视口宽度小于阈值（默认 768px）时视为窄屏；非 H5 返回 false。 */
export function isNarrowViewport(maxWidth = 768): boolean {
  if (typeof window === 'undefined' || typeof window.innerWidth !== 'number') return false
  return window.innerWidth < maxWidth
}

/** 监听 H5 窗口 resize，返回取消监听函数；非 H5 / 无法监听时为空操作。 */
export function onWindowResize(handler: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  window.addEventListener('resize', handler)
  return () => {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', handler)
    }
  }
}

/** 监听 H5 键盘事件，返回取消监听函数；非 H5 / 无法监听时为空操作。 */
export function onWindowKeydown(handler: (event: KeyboardEvent) => void, capture = false): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
  window.addEventListener('keydown', handler, capture)
  return () => {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', handler, capture)
    }
  }
}

/** H5 跳转到外部地址（如微信 H5 支付）；非 H5 环境或地址为空时返回 false。 */
export function openExternalUrl(url: string): boolean {
  if (!url) return false
  if (typeof window === 'undefined' || window.location == null) return false
  window.location.href = url
  return true
}

/** 从当前 hash 路由 query 中移除指定参数（保留路径与其它参数），不触发路由跳转。 */
export function removeHashQueryParams(keys: string[]): void {
  if (
    typeof window === 'undefined' ||
    window.history == null ||
    typeof window.history.replaceState !== 'function'
  ) {
    return
  }
  try {
    const hash = String(window.location.hash || '')
    if (!hash.startsWith('#/')) return
    const route = hash.slice(1)
    const queryIndex = route.indexOf('?')
    if (queryIndex < 0) return
    const pathPart = route.slice(0, queryIndex)
    const removed = new Set(keys)
    const remaining = route
      .slice(queryIndex + 1)
      .split('&')
      .filter(part => part.length > 0)
      .filter(part => {
        let key = part.split('=')[0] || ''
        try {
          key = decodeURIComponent(key)
        } catch (_) {
          // keep raw key
        }
        return !removed.has(key)
      })
    const nextHash = `#${pathPart}${remaining.length > 0 ? `?${remaining.join('&')}` : ''}`
    const base = `${window.location.pathname}${window.location.search}`
    window.history.replaceState(window.history.state, '', `${base}${nextHash}`)
  } catch (_) {
    // ignore
  }
}

/** 把 CSS 变量写到 document 根元素（H5 主题变量）；非 H5 环境为空操作。 */
export function setRootCssVariables(variables: Record<string, string>): void {
  if (typeof document === 'undefined' || document.documentElement == null) return
  try {
    const style = document.documentElement.style
    for (const key of Object.keys(variables)) {
      style.setProperty(key, variables[key])
    }
  } catch (_) {
    // 小程序端没有 document；CSS 变量使用默认浅色主题
  }
}

const NAV_STYLE_ID = 'appx-theme-nav-style'

/**
 * H5 顶部导航栏（uni-page-head）跟随主题。
 * 页面级样式会被 uni-app x 隔离，命不中导航栏 DOM，所以向 document.head 注入一条全局样式，
 * 颜色读取 :root 上的 --appx-nav-* 变量；!important 用于覆盖 uni 运行时写入的行内默认浅色。
 * 非 H5 环境为空操作。
 */
export function ensureNavBarThemeStyle(): void {
  if (typeof document === 'undefined' || document.head == null) return
  if (document.getElementById(NAV_STYLE_ID) != null) return
  try {
    const style = document.createElement('style')
    style.id = NAV_STYLE_ID
    style.textContent = [
      'uni-page-head .uni-page-head{background-color:var(--appx-nav-bg,#f4f1ea)!important;color:var(--appx-nav-front,#000000)!important;}',
      'uni-page-head .uni-page-head__title{color:var(--appx-nav-front,#000000)!important;}',
      'uni-page-head .uni-page-head svg path{fill:var(--appx-nav-front,#000000)!important;}'
    ].join('\n')
    document.head.appendChild(style)
  } catch (_) {
    // ignore
  }
}
