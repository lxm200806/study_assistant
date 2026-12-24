import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getDevicePixelRatio,
  getWindowSize,
  getWindowWidth,
  isNarrowViewport,
  onWindowKeydown,
  onWindowResize,
  openExternalUrl,
  removeHashQueryParams,
  setRootCssVariables
} from '@/platform/window'

describe('platform window adapters', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.documentElement.removeAttribute('style')
  })

  it('prefers getWindowInfo and falls back to getSystemInfoSync', () => {
    vi.stubGlobal('uni', {
      getWindowInfo: () => ({ windowWidth: 390, windowHeight: 700 }),
      getSystemInfoSync: () => ({ windowWidth: 320, windowHeight: 480, pixelRatio: 2 })
    })
    expect(getWindowSize()).toEqual({ width: 390, height: 700 })
    expect(getWindowWidth()).toBe(390)
    expect(getDevicePixelRatio()).toBe(2)
  })

  it('falls back to getSystemInfoSync when getWindowInfo is missing', () => {
    vi.stubGlobal('uni', { getSystemInfoSync: () => ({ windowWidth: 320, windowHeight: 480 }) })
    expect(getWindowSize()).toEqual({ width: 320, height: 480 })
  })

  it('returns zero size and dpr 1 when window info is unavailable', () => {
    vi.stubGlobal('uni', {
      getSystemInfoSync: () => {
        throw new Error('unavailable')
      }
    })
    expect(getWindowSize()).toEqual({ width: 0, height: 0 })
    expect(getDevicePixelRatio()).toBe(1)
  })

  it('detects narrow H5 viewport', () => {
    const original = window.innerWidth
    try {
      Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true })
      expect(isNarrowViewport()).toBe(true)
      expect(isNarrowViewport(400)).toBe(false)
      Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true })
      expect(isNarrowViewport()).toBe(false)
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: original, configurable: true })
    }
  })

  it('adds and removes resize / keydown listeners via returned cleanup', () => {
    const onResize = vi.fn()
    const stopResize = onWindowResize(onResize)
    window.dispatchEvent(new Event('resize'))
    expect(onResize).toHaveBeenCalledTimes(1)
    stopResize()
    window.dispatchEvent(new Event('resize'))
    expect(onResize).toHaveBeenCalledTimes(1)

    const onKey = vi.fn()
    const stopKey = onWindowKeydown(onKey, true)
    window.dispatchEvent(new Event('keydown'))
    expect(onKey).toHaveBeenCalledTimes(1)
    stopKey()
    window.dispatchEvent(new Event('keydown'))
    expect(onKey).toHaveBeenCalledTimes(1)
  })

  it('ignores empty external url', () => {
    expect(openExternalUrl('')).toBe(false)
  })

  it('writes theme css variables to the document root', () => {
    setRootCssVariables({ '--appx-accent': '#123456' })
    expect(document.documentElement.style.getPropertyValue('--appx-accent')).toBe('#123456')
  })

  it('removes named hash query params while keeping the route and other params', () => {
    window.location.hash = '#/pages/login/login?wechatTicket=abc&keep=1'
    removeHashQueryParams(['wechatTicket'])
    expect(window.location.hash).toBe('#/pages/login/login?keep=1')

    window.location.hash = '#/pages/membership/membership?wechatBindTicket=bt'
    removeHashQueryParams(['wechatBindTicket'])
    expect(window.location.hash).toBe('#/pages/membership/membership')
    window.location.hash = ''
  })
})
