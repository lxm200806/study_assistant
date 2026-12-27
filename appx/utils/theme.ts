import { ensureNavBarThemeStyle, setRootCssVariables } from '@/platform/window'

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
  onAccent: string
  onAccentSoft: string
  line: string
  track: string
  border: string
  borderStrong: string
  solid: string
  onSolid: string
  danger: string
  dangerSoft: string
  warning: string
  warningSoft: string
  success: string
  highlight: string
  syllableColors: string[]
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
    onAccent: '#ffffff',
    onAccentSoft: '#d9ece8',
    line: '#f0eee9',
    track: '#efe7da',
    border: '#e0d7cb',
    borderStrong: 'rgba(31, 26, 20, 0.14)',
    solid: '#1f1a14',
    onSolid: '#f4f1ea',
    danger: '#b91c1c',
    dangerSoft: '#fdecec',
    warning: '#b45309',
    warningSoft: '#fff3e0',
    success: '#16a34a',
    highlight: '#fff1c9',
    syllableColors: ['#1d4ed8', '#c2410c', '#0f6e6a', '#7c3aed', '#be185d', '#0e7490'],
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
    onAccent: '#ffffff',
    onAccentSoft: '#d9ece8',
    line: '#e5e7eb',
    track: '#e5e7eb',
    border: '#d1d5db',
    borderStrong: 'rgba(31, 41, 55, 0.14)',
    solid: '#1f2937',
    onSolid: '#f9fafb',
    danger: '#b91c1c',
    dangerSoft: '#fee2e2',
    warning: '#b45309',
    warningSoft: '#fef3c7',
    success: '#16a34a',
    highlight: '#fef3c7',
    syllableColors: ['#1d4ed8', '#c2410c', '#0f6e6a', '#7c3aed', '#be185d', '#0e7490'],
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
    accent: '#7cc2b8',
    accentSoft: '#334842',
    onAccent: '#12201c',
    onAccentSoft: '#1b2a26',
    line: 'rgba(255, 255, 255, 0.08)',
    track: '#2f3640',
    border: 'rgba(255, 255, 255, 0.14)',
    borderStrong: 'rgba(255, 255, 255, 0.22)',
    solid: '#c5cbd3',
    onSolid: '#2c323a',
    danger: '#f08a8a',
    dangerSoft: '#4a3532',
    warning: '#e5ab67',
    warningSoft: '#473b2c',
    success: '#7dd3a8',
    highlight: '#4a4128',
    syllableColors: ['#8ab4ff', '#fdba74', '#6fd3c7', '#c4b5fd', '#f9a8d4', '#67e8f9'],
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
    accent: '#7cc2b8',
    accentSoft: '#2a403c',
    onAccent: '#12201c',
    onAccentSoft: '#1b2a26',
    line: 'rgba(255, 255, 255, 0.08)',
    track: '#253430',
    border: 'rgba(255, 255, 255, 0.14)',
    borderStrong: 'rgba(255, 255, 255, 0.22)',
    solid: '#c9d8d3',
    onSolid: '#1e2a27',
    danger: '#f09a96',
    dangerSoft: '#47312e',
    warning: '#e2b071',
    warningSoft: '#443a2b',
    success: '#82d2ab',
    highlight: '#454225',
    syllableColors: ['#8ab4ff', '#fdba74', '#6fd3c7', '#c4b5fd', '#f9a8d4', '#67e8f9'],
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
  const vars: Record<string, string> = {
    '--appx-main-bg': theme.mainBg,
    '--appx-surface': theme.surface,
    '--appx-surface-2': theme.surface2,
    '--appx-ink': theme.ink,
    '--appx-text-2': theme.text2,
    '--appx-text-3': theme.text3,
    '--appx-accent': theme.accent,
    '--appx-accent-soft': theme.accentSoft,
    '--appx-on-accent': theme.onAccent,
    '--appx-on-accent-soft': theme.onAccentSoft,
    '--appx-line': theme.line,
    '--appx-track': theme.track,
    '--appx-border': theme.border,
    '--appx-border-strong': theme.borderStrong,
    '--appx-solid': theme.solid,
    '--appx-on-solid': theme.onSolid,
    '--appx-danger': theme.danger,
    '--appx-danger-soft': theme.dangerSoft,
    '--appx-warning': theme.warning,
    '--appx-warning-soft': theme.warningSoft,
    '--appx-success': theme.success,
    '--appx-highlight': theme.highlight,
    '--appx-nav-bg': theme.navBg,
    '--appx-nav-front': theme.navFront
  }
  for (let i = 0; i < theme.syllableColors.length; i++) {
    vars['--appx-syllable-' + i] = theme.syllableColors[i]
  }
  setRootCssVariables(vars)
  ensureNavBarThemeStyle()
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
