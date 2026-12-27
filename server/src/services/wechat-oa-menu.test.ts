import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildWechatOaMenu } from './wechat-oa-menu'
import { WECHAT_OA_CLICK_REPLIES } from './wechat-oa-logic'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('wechat oa menu definition', () => {
  it('stays within WeChat menu limits and wires view/click buttons', () => {
    const menu = buildWechatOaMenu()
    expect(menu.button).toHaveLength(3)
    for (const top of menu.button) {
      expect(Buffer.byteLength(top.name, 'utf8')).toBeLessThanOrEqual(16)
      expect(top.sub_button.length).toBeGreaterThan(0)
      expect(top.sub_button.length).toBeLessThanOrEqual(5)
      for (const child of top.sub_button) {
        expect(Buffer.byteLength(child.name, 'utf8')).toBeLessThanOrEqual(60)
        if (child.type === 'click') {
          expect(WECHAT_OA_CLICK_REPLIES[child.key]).toBeTruthy()
        }
        if (child.type === 'view') {
          expect(child.url.startsWith('https://')).toBe(true)
        }
      }
    }
    const names = menu.button.map(top => top.name)
    expect(names).toEqual(['开始学习', '帮助说明', '联系合作'])
    expect(JSON.stringify(menu)).not.toContain('打开小程序')
  })

  it('links web app entry with auto WeChat login and help anchors', () => {
    const menu = buildWechatOaMenu()
    const start = menu.button[0].sub_button
    expect(start[0]).toEqual({
      type: 'view',
      name: '网页版学习',
      url: 'https://app.muxizhiyu.cn/#/pages/login/login?oa=1'
    })
    expect(start[start.length - 1]).toMatchObject({
      type: 'view',
      name: '新手指南',
      url: 'https://www.muxizhiyu.cn/zhiyu/help/#start'
    })
    const help = menu.button[1].sub_button
    expect(help).toContainEqual({
      type: 'view',
      name: '常见问题',
      url: 'https://www.muxizhiyu.cn/zhiyu/help/#faq'
    })
    expect(help).toContainEqual({
      type: 'view',
      name: '会员与支付',
      url: 'https://www.muxizhiyu.cn/zhiyu/help/#pay'
    })
  })

  it('adds the mini program button only when enabled', () => {
    vi.stubEnv('WECHAT_MP_APPID', 'wx-mp-1')
    const menu = buildWechatOaMenu({ includeMiniProgram: true })
    const entries = menu.button[0].sub_button.filter(item => item.type === 'miniprogram')
    expect(entries).toEqual([
      {
        type: 'miniprogram',
        name: '打开小程序',
        url: 'https://app.muxizhiyu.cn/',
        appid: 'wx-mp-1',
        pagepath: 'pages/login/login'
      }
    ])
  })
})
