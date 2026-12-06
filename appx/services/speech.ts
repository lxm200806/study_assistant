import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

export interface SpeechAssessResult {
  transcript: string
  score: number
  passed: boolean
  feedback: string
}

export const speechAPI = {
  asrConfig(): Promise<ApiResponse<{ provider: 'xfyun' | 'whisper' }>> {
    return request<{ provider: 'xfyun' | 'whisper' }>('/speech/asr/config', 'GET')
  },

  transcribe(audioBase64: string, mimeType = 'audio/mp3'): Promise<ApiResponse<{ text: string }>> {
    return request<{ text: string }>('/speech/transcribe', 'POST', { audioBase64, mimeType })
  },

  assess(
    referenceText: string,
    audioBase64: string,
    mimeType = 'audio/mp3'
  ): Promise<ApiResponse<SpeechAssessResult>> {
    return request<SpeechAssessResult>('/speech/assess', 'POST', {
      referenceText,
      audioBase64,
      mimeType
    })
  }
}
