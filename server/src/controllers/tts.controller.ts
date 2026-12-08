import fs from 'fs'
import { Request, Response, NextFunction } from 'express'
import { findPreRenderedAudio, getExternalAudioUrl } from '../services/audio-assets'
import { parseTtsAccent, parseTtsGender } from '../services/tts-accent'
import { validatedQuery } from '../validation/validate'
import type { TtsQuery } from '../validation/schemas'

export async function getTtsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const { word, accent, gender } = validatedQuery<TtsQuery>(res)
    const parsedAccent = parseTtsAccent(accent)
    const parsedGender = parseTtsGender(gender)

    // 配置了外部静态资源根地址时，命中的预渲染音频直接 302 到 NAS/CDN，
    // 音频字节不经过 API。
    const externalUrl = getExternalAudioUrl(word, parsedAccent, parsedGender)
    if (externalUrl) {
      // 映射稳定，允许短期缓存；同一 token 会话内重复播放例句不再命中 API。
      res.setHeader('Cache-Control', 'public, max-age=3600')
      return res.redirect(302, externalUrl)
    }

    // 外部模式只认预渲染资产；没有就 404，不再做实时合成。
    if (process.env.TTS_ASSET_BASE_URL?.trim()) {
      res.setHeader('Cache-Control', 'no-store')
      return res
        .status(404)
        .json({ success: false, error: 'Audio not found', code: 'AUDIO_NOT_FOUND' })
    }

    // 未配置外部静态地址时（本地开发）直接流式返回预渲染文件；
    // 同样没有就 404，不在请求链路里合成。
    const filePath = findPreRenderedAudio(word, parsedAccent, parsedGender)
    if (!filePath) {
      res.setHeader('Cache-Control', 'no-store')
      return res
        .status(404)
        .json({ success: false, error: 'Audio not found', code: 'AUDIO_NOT_FOUND' })
    }

    res.setHeader('Content-Type', 'audio/mpeg')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')

    const stream = fs.createReadStream(filePath)
    stream.on('error', next)
    stream.pipe(res)
  } catch (error) {
    next(error)
  }
}
