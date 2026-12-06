let recorder: any = null
let startResolve: (() => void) | null = null
let startReject: ((error: Error) => void) | null = null
let stopResolve: ((path: string) => void) | null = null
let stopReject: ((error: Error) => void) | null = null
let activeAudio: any = null

function ensureRecorder(): any {
  if (recorder != null) return recorder
  if (typeof uni === 'undefined' || typeof uni.getRecorderManager !== 'function') {
    throw new Error('当前环境不支持录音')
  }
  recorder = uni.getRecorderManager()
  recorder.onStart(() => {
    if (startResolve != null) {
      const resolve = startResolve
      startResolve = null
      startReject = null
      resolve()
    }
  })
  recorder.onStop((res: any) => {
    if (stopResolve != null) {
      const resolve = stopResolve
      stopResolve = null
      stopReject = null
      resolve(String(res.tempFilePath || ''))
    }
  })
  recorder.onError((err: any) => {
    const error = new Error(err?.errMsg != null ? String(err.errMsg) : '录音失败')
    if (startReject != null) startReject(error)
    if (stopReject != null) stopReject(error)
    startResolve = null
    startReject = null
    stopResolve = null
    stopReject = null
  })
  return recorder
}

export function startRecording(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    try {
      const manager = ensureRecorder()
      startResolve = resolve
      startReject = reject
      manager.start({
        duration: 60000,
        format: 'mp3',
        sampleRate: 16000,
        numberOfChannels: 1,
        encodeBitRate: 48000
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error('无法开始录音'))
    }
  })
}

export function stopRecording(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    try {
      const manager = ensureRecorder()
      stopResolve = resolve
      stopReject = reject
      manager.stop()
    } catch (error) {
      reject(error instanceof Error ? error : new Error('无法停止录音'))
    }
  })
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '')
      resolve(dataUrl.indexOf(',') >= 0 ? dataUrl.split(',')[1] : dataUrl)
    }
    reader.onerror = () => reject(new Error('读取录音失败'))
    reader.readAsDataURL(blob)
  })
}

export async function recordingToBase64(
  path: string
): Promise<{ base64: string; mimeType: string }> {
  if (path.length === 0) throw new Error('录音文件为空')

  try {
    const uniAny = uni as unknown as {
      getFileSystemManager?: () => {
        readFile: (options: {
          filePath: string
          encoding: 'base64'
          success: (res: { data: string }) => void
          fail: (err: { errMsg?: string }) => void
        }) => void
      }
    }
    if (typeof uniAny.getFileSystemManager === 'function') {
      const base64 = await new Promise<string>((resolve, reject) => {
        uniAny.getFileSystemManager!().readFile({
          filePath: path,
          encoding: 'base64',
          success: res => resolve(res.data),
          fail: err => reject(new Error(err.errMsg || '读取录音失败'))
        })
      })
      return { base64, mimeType: 'audio/mp3' }
    }
  } catch (_) {
    // fall through to H5 blob reading
  }

  if (typeof fetch === 'function') {
    const response = await fetch(path)
    const blob = await response.blob()
    return { base64: await blobToBase64(blob), mimeType: blob.type || 'audio/mp3' }
  }

  throw new Error('当前环境无法读取录音')
}

export function playRecording(path: string): Promise<void> {
  stopRecordingPlayback()
  return new Promise<void>((resolve, reject) => {
    try {
      const audio = uni.createInnerAudioContext()
      activeAudio = audio
      audio.src = path
      audio.onEnded(() => {
        stopRecordingPlayback()
        resolve()
      })
      audio.onError(() => {
        stopRecordingPlayback()
        reject(new Error('回放失败'))
      })
      audio.play()
    } catch (error) {
      reject(error instanceof Error ? error : new Error('回放失败'))
    }
  })
}

export function stopRecordingPlayback(): void {
  if (activeAudio != null) {
    try {
      activeAudio.stop()
      activeAudio.destroy()
    } catch (_) {
      // ignore
    }
    activeAudio = null
  }
}
