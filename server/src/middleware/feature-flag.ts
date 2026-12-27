import { NextFunction, Request, Response } from 'express'
import { getSiteFeatureFlags } from '../services/settings.service'

/** 站点功能开关门禁：后台把开关设为 false 后返回 403 FEATURE_DISABLED。 */
export function requireFeatureFlag(flag: string) {
  return async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const flags = await getSiteFeatureFlags()
      if (flags[flag] === false) {
        res.status(403).json({
          success: false,
          error: '功能暂未开放',
          code: 'FEATURE_DISABLED'
        })
        return
      }
      next()
    } catch (error) {
      next(error)
    }
  }
}
