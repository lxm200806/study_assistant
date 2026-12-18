export type AppxThemeId = 'day-paper' | 'day-mist' | 'night-slate' | 'night-pine'

export interface AppxTheme {
  id: AppxThemeId
  label: string
  group: 'day' | 'night'
  desc: string
  mainBg: string
  surface: string
  surface2: string
  ink: string
  text2: string
  text3: string
  accent: string
  accentSoft: string
  border: string
  navBg: string
  navFront: '#000000' | '#ffffff'
}

const STORAGE_KEY = 'appx-theme-v1'

export const APPX_THEMES: AppxTheme[] = [
  {
    id: 'day-paper',
    label: '日间 · 米色',
    group: 'day',
    desc: '默认：米色内容区 + 青绿强调',
    mainBg: '#f4f1ea',
    surface: '#fffdf8',
    surface2: '#ffffff',
    ink: '#1f1a14',
    text2: '#6d645b',
    text3: '#8a8175',
    accent: '#0f6e6a',
    accentSoft: '#e7f3ef',
    border: '#e0d7cb',
    navBg: '#f4f1ea',
    navFront: '#000000'
  },
  {
    id: 'day-mist',
    label: '日间 · 云灰',
    group: 'day',
    desc: '冷灰底 + 青绿强调',
    mainBg: '#f3f4f6',
    surface: '#ffffff',
    surface2: '#ffffff',
    ink: '#1f2937',
    text2: '#4b5563',
    text3: '#6b7280',
    accent: '#0f6e6a',
    accentSoft: '#e7f3ef',
    border: '#d1d5db',
    navBg: '#f3f4f6',
    navFront: '#000000'
  },
  {
    id: 'night-slate',
    label: '夜间 · 墨灰',
    group: 'night',
    desc: '低反差夜间色板',
    mainBg: '#2c323a',
    surface: '#404854',
    surface2: '#383f49',
    ink: '#e2e5ea',
    text2: '#a8b0ba',
    text3: '#7d8692',
    accent: '#6b9f97',
    accentSoft: '#334842',
    border: 'rgba(255, 255, 255, 0.14)',
    navBg: '#2c323a',
    navFront: '#ffffff'
  },
  {
    id: 'night-pine',
    label: '夜间 · 松青',
    group: 'night',
    desc: '深青底 + 柔和青绿',
    mainBg: '#1e2a27',
    surface: '#334440',
    surface2: '#2a3834',
    ink: '#e4eeea',
    text2: '#a8b8b2',
    text3: '#7d9088',
    accent: '#6b9f97',
    accentSoft: '#2a403c',
    border: 'rgba(255, 255, 255, 0.14)',
    navBg: '#1e2a27',
    navFront: '#ffffff'
  }
]

export function getTheme(id: string): AppxTheme {
  for (let i = 0; i < APPX_THEMES.length; i++) {
    if (APPX_THEMES[i].id === id) return APPX_THEMES[i]
  }
  return APPX_THEMES[0]
}

export function storedThemeId(): string {
  const raw = uni.getStorageSync(STORAGE_KEY)
  return typeof raw === 'string' && raw.length > 0 ? raw : 'day-paper'
}

export function applyTheme(theme: AppxTheme): void {
  uni.setStorageSync(STORAGE_KEY, theme.id)
  try {
    if (typeof document !== 'undefined' && document.documentElement != null) {
      const style = document.documentElement.style
      style.setProperty('--appx-main-bg', theme.mainBg)
      style.setProperty('--appx-surface', theme.surface)
      style.setProperty('--appx-surface-2', theme.surface2)
      style.setProperty('--appx-ink', theme.ink)
      style.setProperty('--appx-text-2', theme.text2)
      style.setProperty('--appx-text-3', theme.text3)
      style.setProperty('--appx-accent', theme.accent)
      style.setProperty('--appx-accent-soft', theme.accentSoft)
      style.setProperty('--appx-border', theme.border)
    }
  } catch (_) {
    // 小程序端没有 document；CSS 变量使用默认浅色主题
  }
  try {
    uni.setNavigationBarColor({
      frontColor: theme.navFront,
      backgroundColor: theme.navBg,
      fail() {}
    })
  } catch (_) {
    // ignore
  }
}

export function initTheme(): void {
  applyTheme(getTheme(storedThemeId()))
}
