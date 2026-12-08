import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import {
  audioAssetRoot,
  defaultAudioProfile,
  getAudioProfile,
  listAudioProfiles,
  type AudioProfile
} from '../src/services/audio-assets'

/**
 * 音频资产一致性校验：本地 manifest / word-index / examples-index / mp3 对齐，
 * 可选对极空间（或任意静态服务器）做 HEAD 抽样检查。
 *
 * 用法：
 *   npm run tts:verify -- --remote http://192.168.31.184:18090/static/audio
 *   npm run tts:verify -- --remote <base> --all
 *
 * 远程检查依赖服务器支持 HEAD；默认抽样 200 个 MP3，--all 检查全部。
 */

interface ManifestWord {
  file: string
  bytes: number
}

interface ManifestExample {
  text: string
  file: string
  bytes: number
}

interface Manifest {
  profile: AudioProfile
  counts?: {
    words?: { missing?: number }
    examples?: { missing?: number }
  }
  words?: Record<string, ManifestWord>
  examples?: Record<string, ManifestExample>
}

interface WordAudioIndex {
  profile: string
  words: Record<string, string>
}

interface ExampleAudioIndex {
  profile: string
  shard: string
  entries: Record<string, string>
}

interface Options {
  profile: AudioProfile
  assetDir: string
  remote?: string
  sample: number
  all: boolean
  concurrency: number
  timeoutMs: number
}

const DEFAULT_SAMPLE = 200
const DEFAULT_CONCURRENCY = 16
const DEFAULT_TIMEOUT_MS = 8000

function optionValue(argv: string[], index: number): { value: string; next: number } {
  const arg = argv[index]
  const eq = arg.indexOf('=')
  if (eq >= 0) return { value: arg.slice(eq + 1), next: index }
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${arg}`)
  return { value, next: index + 1 }
}

function usage(): string {
  return `
音频资产校验（manifest / word-index / examples-index / mp3）

用法：
  npm run tts:verify -- [options]

选项：
  --profile <id>       音色档案，默认取第一个
  --asset-dir <dir>    资产根目录，默认 TTS_ASSET_DIR 或 assets/audio
  --remote <base>      远端音频根地址，如 http://192.168.31.184:18090/static/audio；
                       默认读 TTS_ASSET_BASE_URL
  --sample <n>         远端 MP3 抽样数量，默认 ${DEFAULT_SAMPLE}
  --all                远端检查全部 MP3（较慢）
  --concurrency <n>    HEAD 并发，默认 ${DEFAULT_CONCURRENCY}
  --timeout <ms>       单次 HEAD 超时，默认 ${DEFAULT_TIMEOUT_MS}
  --help               显示帮助
`.trim()
}

function parseArgs(argv: string[]): Options {
  let profileId: string | undefined
  let assetDir = audioAssetRoot()
  let remote = process.env.TTS_ASSET_BASE_URL?.trim() || undefined
  let sample = DEFAULT_SAMPLE
  let all = false
  let concurrency = DEFAULT_CONCURRENCY
  let timeoutMs = DEFAULT_TIMEOUT_MS

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    }
    if (arg === '--all') {
      all = true
      continue
    }
    const name = arg.split('=')[0]
    if (name === '--profile') {
      const { value, next } = optionValue(argv, index)
      index = next
      profileId = value.trim()
    } else if (name === '--asset-dir') {
      const { value, next } = optionValue(argv, index)
      index = next
      assetDir = path.resolve(value)
    } else if (name === '--remote') {
      const { value, next } = optionValue(argv, index)
      index = next
      remote = value.trim().replace(/\/+$/, '')
    } else if (name === '--sample') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`非法 --sample：${value}`)
      sample = parsed
    } else if (name === '--concurrency') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`非法 --concurrency：${value}`)
      concurrency = parsed
    } else if (name === '--timeout') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`非法 --timeout：${value}`)
      timeoutMs = parsed
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  const profile =
    (profileId ? getAudioProfile(profileId) : undefined) ||
    (profileId ? undefined : defaultAudioProfile())
  if (!profile) {
    throw new Error(
      `未知音色档案：${profileId}\n可用：` +
        listAudioProfiles()
          .map(item => item.id)
          .join(', ')
    )
  }

  return { profile, assetDir, remote, sample, all, concurrency, timeoutMs }
}

function listMp3Files(dir: string, prefix = ''): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...listMp3Files(path.join(dir, entry.name), relative))
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.mp3')) {
      out.push(relative)
    }
  }
  return out
}

function statSize(filePath: string): number {
  try {
    const stat = fs.statSync(filePath)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
}

function verifyLocal(options: Options): {
  failures: string[]
  wordFiles: Set<string>
  exampleFiles: Set<string>
  exampleShards: string[]
} {
  const profileDir = path.join(options.assetDir, options.profile.id)
  const failures: string[] = []
  const fail = (message: string) => {
    failures.push(message)
  }
  const checkFile = (relative: string, expectedBytes: number | null, label: string) => {
    const fullPath = path.join(profileDir, relative)
    const size = statSize(fullPath)
    if (size <= 0) fail(`${label}: 文件不存在或为空 → ${relative}`)
    else if (expectedBytes != null && size !== expectedBytes) {
      fail(`${label}: 字节数 ${size} != manifest ${expectedBytes} → ${relative}`)
    }
  }

  const profilesPath = path.join(options.assetDir, 'profiles.json')
  if (!fs.existsSync(profilesPath)) {
    fail(`缺少 profiles.json：${profilesPath}`)
  } else {
    const profiles = readJson<AudioProfile[]>(profilesPath)
    if (!profiles.some(item => item.id === options.profile.id)) {
      fail(`profiles.json 中没有 ${options.profile.id}`)
    }
  }

  const manifestPath = path.join(profileDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) throw new Error(`缺少 manifest：${manifestPath}`)
  const manifest = readJson<Manifest>(manifestPath)
  if (manifest.profile?.id !== options.profile.id) {
    fail(`manifest profile=${manifest.profile?.id}，期望 ${options.profile.id}`)
  }
  if ((manifest.counts?.words?.missing ?? 0) > 0) {
    fail(`manifest words 缺失 ${manifest.counts?.words?.missing}`)
  }
  if ((manifest.counts?.examples?.missing ?? 0) > 0) {
    fail(`manifest examples 缺失 ${manifest.counts?.examples?.missing}`)
  }

  const wordFiles = new Set<string>()
  for (const [word, item] of Object.entries(manifest.words || {})) {
    checkFile(item.file, item.bytes, `word ${word}`)
    wordFiles.add(item.file)
  }
  const exampleFiles = new Set<string>()
  for (const [hash, item] of Object.entries(manifest.examples || {})) {
    checkFile(item.file, item.bytes, `example ${hash}`)
    exampleFiles.add(item.file)
  }

  const wordIndexPath = path.join(profileDir, 'word-index.json')
  if (!fs.existsSync(wordIndexPath)) {
    fail(`缺少 word-index.json：${wordIndexPath}`)
  } else {
    const index = readJson<WordAudioIndex>(wordIndexPath)
    if (index.profile !== options.profile.id) {
      fail(`word-index profile=${index.profile}，期望 ${options.profile.id}`)
    }
    const indexedFiles = new Set<string>()
    for (const [word, relative] of Object.entries(index.words || {})) {
      checkFile(relative, null, `word-index ${word}`)
      indexedFiles.add(relative)
      const manifestWord = manifest.words?.[word]
      if (manifestWord && manifestWord.file !== relative) {
        fail(`word-index ${word} → ${relative}，manifest → ${manifestWord.file}`)
      }
    }
    for (const file of wordFiles) {
      if (!indexedFiles.has(file)) fail(`word-index 缺少 ${file}`)
    }
  }

  const exampleIndexDir = path.join(profileDir, 'examples-index')
  const exampleShards = fs.existsSync(exampleIndexDir)
    ? fs
        .readdirSync(exampleIndexDir)
        .filter(name => name.endsWith('.json'))
        .sort()
    : []
  if (!exampleShards.length) fail(`缺少 examples-index：${exampleIndexDir}`)
  const indexedExampleFiles = new Set<string>()
  let exampleEntries = 0
  for (const shardFile of exampleShards) {
    const shard = shardFile.replace(/\.json$/, '')
    const index = readJson<ExampleAudioIndex>(path.join(exampleIndexDir, shardFile))
    if (index.profile !== options.profile.id) {
      fail(`examples-index/${shardFile} profile=${index.profile}`)
    }
    if (index.shard !== shard) {
      fail(`examples-index/${shardFile} shard=${index.shard}`)
    }
    for (const [key, relative] of Object.entries(index.entries || {})) {
      exampleEntries += 1
      checkFile(relative, null, `examples-index ${shard}:${key}`)
      indexedExampleFiles.add(relative)
    }
  }
  for (const file of exampleFiles) {
    if (!indexedExampleFiles.has(file)) fail(`examples-index 缺少 ${file}`)
  }

  const actualMp3 = listMp3Files(profileDir)
  const manifestFiles = new Set([...wordFiles, ...exampleFiles])
  for (const file of actualMp3) {
    if (!manifestFiles.has(file)) fail(`目录中有 manifest 未收录的 mp3：${file}`)
  }

  console.log(`本地资产：${options.profile.id}`)
  console.log(
    `  words ${wordFiles.size}，examples ${exampleFiles.size}，` +
      `word-index ${wordFiles.size ? '已覆盖' : '空'}，` +
      `examples-index ${exampleShards.length} 分片 / ${exampleEntries} 条，` +
      `磁盘 mp3 ${actualMp3.length}`
  )
  return { failures, wordFiles, exampleFiles, exampleShards }
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let cursor = 0
  async function consume(): Promise<void> {
    while (cursor < items.length) {
      const item = items[cursor]
      cursor += 1
      await worker(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, consume))
}

async function head(url: string, timeoutMs: number): Promise<Response> {
  return fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) })
}

async function verifyRemote(
  options: Options,
  local: ReturnType<typeof verifyLocal>
): Promise<string[]> {
  const base = options.remote
  if (!base) {
    console.log('远端检查：未配置 --remote / TTS_ASSET_BASE_URL，跳过。')
    return []
  }
  const failures: string[] = []
  const profileId = options.profile.id
  const jsonPaths = [
    'profiles.json',
    `${profileId}/word-index.json`,
    ...local.exampleShards.map(shard => `${profileId}/examples-index/${shard}`)
  ]

  for (const relative of jsonPaths) {
    const url = `${base}/${relative}`
    try {
      const response = await head(url, options.timeoutMs)
      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !contentType.includes('application/json')) {
        failures.push(`JSON ${url} → HTTP ${response.status} ${contentType}`)
      }
    } catch (error) {
      failures.push(`JSON ${url} → ${(error as Error).message}`)
    }
  }

  const allFiles = [...new Set([...local.wordFiles, ...local.exampleFiles])].sort()
  let selected = allFiles
  if (!options.all) {
    const step = Math.max(1, Math.floor(allFiles.length / options.sample))
    selected = allFiles.filter((_, index) => index % step === 0).slice(0, options.sample)
  }

  await mapPool(selected, options.concurrency, async relative => {
    const url = `${base}/${profileId}/${relative}`
    try {
      const response = await head(url, options.timeoutMs)
      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !contentType.includes('audio/mpeg')) {
        failures.push(`MP3 ${url} → HTTP ${response.status} ${contentType}`)
      }
    } catch (error) {
      failures.push(`MP3 ${url} → ${(error as Error).message}`)
    }
  })

  console.log(
    `远端检查：${jsonPaths.length} 个 JSON + ${selected.length}/${allFiles.length} 个 MP3 ` +
      `（并发 ${options.concurrency}）`
  )
  return failures
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const local = verifyLocal(options)
  const remoteFailures = await verifyRemote(options, local)
  const failures = [...local.failures, ...remoteFailures]

  if (failures.length === 0) {
    console.log('校验通过：本地索引/文件一致，远端检查正常。')
    return
  }

  console.error(`\n发现 ${failures.length} 个问题：`)
  for (const failure of failures.slice(0, 50)) console.error(`  - ${failure}`)
  if (failures.length > 50) console.error(`  ... 还有 ${failures.length - 50} 条`)
  process.exitCode = 1
}

main().catch(error => {
  console.error('[tts:verify]', (error as Error).message)
  process.exitCode = 1
})
