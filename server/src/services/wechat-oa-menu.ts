import { WECHAT_OA_MENU_KEY_CONTACT, WECHAT_OA_MENU_KEY_FEEDBACK } from './wechat-oa-logic'

/**
 * 服务号自定义菜单定义（菜单发布脚本的唯一来源）。
 * 微信限制：一级菜单最多 3 个，每个一级最多 5 个二级；一级名称不超过 16 字节，二级不超过 60 字节。
 */

export type WechatOaMenuButton =
  | { type: 'view'; name: string; url: string }
  | { type: 'click'; name: string; key: string }
  | { type: 'miniprogram'; name: string; url: string; appid: string; pagepath: string }

export interface WechatOaMenuTop {
  name: string
  sub_button: WechatOaMenuButton[]
}

export interface WechatOaMenu {
  button: WechatOaMenuTop[]
}

export interface BuildWechatOaMenuOptions {
  /** 小程序对外发布并与公众号关联后传 true，在「开始学习」里增加「打开小程序」 */
  includeMiniProgram?: boolean
  webAppUrl?: string
  siteUrl?: string
  miniProgramAppId?: string
  miniProgramPagePath?: string
}

export const WECHAT_OA_WEB_APP_URL = 'https://app.muxizhiyu.cn'
export const WECHAT_OA_SITE_URL = 'https://www.muxizhiyu.cn'
export const WECHAT_OA_MINIPROGRAM_APPID = 'wx1168f8eb7a664106'
export const WECHAT_OA_MINIPROGRAM_ENTRY_PATH = 'pages/login/login'

export function buildWechatOaMenu(options: BuildWechatOaMenuOptions = {}): WechatOaMenu {
  const webAppUrl = (options.webAppUrl || WECHAT_OA_WEB_APP_URL).replace(/\/+$/, '')
  const siteUrl = (options.siteUrl || WECHAT_OA_SITE_URL).replace(/\/+$/, '')
  const miniProgramAppId =
    options.miniProgramAppId || process.env.WECHAT_MP_APPID?.trim() || WECHAT_OA_MINIPROGRAM_APPID
  const miniProgramPagePath = options.miniProgramPagePath || WECHAT_OA_MINIPROGRAM_ENTRY_PATH

  const startSubButtons: WechatOaMenuButton[] = [
    { type: 'view', name: '网页版学习', url: `${webAppUrl}/#/pages/login/login?oa=1` }
  ]
  if (options.includeMiniProgram) {
    startSubButtons.push({
      type: 'miniprogram',
      name: '打开小程序',
      url: `${webAppUrl}/`,
      appid: miniProgramAppId,
      pagepath: miniProgramPagePath
    })
  }
  startSubButtons.push({ type: 'view', name: '新手指南', url: `${siteUrl}/zhiyu/help/#start` })

  return {
    button: [
      { name: '开始学习', sub_button: startSubButtons },
      {
        name: '帮助说明',
        sub_button: [
          { type: 'view', name: '常见问题', url: `${siteUrl}/zhiyu/help/#faq` },
          { type: 'view', name: '会员与支付', url: `${siteUrl}/zhiyu/help/#pay` },
          { type: 'click', name: '意见反馈', key: WECHAT_OA_MENU_KEY_FEEDBACK }
        ]
      },
      {
        name: '联系合作',
        sub_button: [
          { type: 'click', name: '联系客服', key: WECHAT_OA_MENU_KEY_CONTACT },
          { type: 'view', name: '商务与推广合作', url: `${siteUrl}/custom/` },
          { type: 'view', name: '关于我们', url: `${siteUrl}/zhiyu/` }
        ]
      }
    ]
  }
}
