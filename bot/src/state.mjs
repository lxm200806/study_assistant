/** 状态文件：账号分组/书进度/词的掌握度/每日学习记录/令牌。 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function loadState(file) {
  try {
    const raw = await readFile(file, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.accounts && typeof parsed.accounts === 'object') {
      if (!parsed.accounts) parsed.accounts = {}
      return parsed
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`[bot] 读取状态文件失败：${error?.message || error}`)
  }
  return { version: 1, nextLoginAt: 0, accounts: {} }
}

async function writeState(file, state) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  await writeFile(tmp, JSON.stringify(state), 'utf8')
  await rename(tmp, file)
}

/**
 * 防抖保存：状态变化时调用 schedule()，最多每 intervalMs 落盘一次；
 * 退出前用 flush() 保证最后一次写入完成。
 */
export function createStateSaver(file, getState, { intervalMs = 3000 } = {}) {
  let timer = null
  let chain = Promise.resolve()
  const write = () => {
    chain = chain
      .then(() => writeState(file, getState()))
      .catch(error => console.warn(`[bot] 写入状态文件失败：${error?.message || error}`))
    return chain
  }
  const schedule = () => {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      void write()
    }, intervalMs)
  }
  const flush = async () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    await write()
  }
  return { schedule, flush }
}
