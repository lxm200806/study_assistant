import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { ENGLISH_ARTIFACTS } from '../src/data/paths'
import {
  audioAssetRoot,
  defaultAudioProfile,
  getAudioProfile,
  listAudioProfiles,
  type AudioProfile
} from '../src/services/audio-assets'

/**
 * 批量音频质检：扫描资产库里的 MP3，按信号特征标记可疑文件。
 *
 * 检查项：
 *   - truncated   结尾没有静音且最后一帧仍有能量（多半是合成被截断）
 *   - too-short   语音时长低于阈值（默认 0.15s）
 *   - too-long    语音时长高于阈值（单词默认 1.2s，带下划线/连字符的短语不检查）
 *   - long-lead   开头静音超过阈值（默认 0.8s）
 *   - empty       整段没有超过 -40dBFS 的音频
 *   - clipped     峰值接近 0dBFS
 *
 * 用法：
 *   npm run tts:audit -- [options]
 *
 * 选项：
 *   --profile <id>       音色档案，默认 profiles.json 第一个
 *   --kind words|examples|all  默认 words
 *   --limit <n>          只检查前 n 个文件
 *   --concurrency <n>    ffmpeg 并发数，默认 8
 *   --asset-dir <dir>    资产根目录，默认 TTS_ASSET_DIR 或 assets/audio
 *   --min-speech <s>     单词语音下限，默认 0.22
 *   --max-speech <s>     单词语音上限，默认 1.2（例句默认 30）
 *   --long-lead <s>      开头静音上限，默认 0.8
 *   --top <n>            摘要里列出最可疑的 n 条，默认 20
 *   --report <file>      JSON 报告路径，默认 data/artifacts/english/audio-reports/tts-audit-*.json
 *   --quiet              只打印摘要
 *   --help               显示帮助
 */

const SAMPLE_RATE = 24000
const WINDOW_SAMPLES = SAMPLE_RATE / 100 // 10ms
const SILENCE_THRESHOLD = Math.round(32768 * 10 ** (-40 / 20)) // -40 dBFS ≈ 328
const CLIP_THRESHOLD = 32700
/** 单个满幅样本通常是 MP3 编码过冲；连续多个才算真削波。 */
const CLIP_MIN_RUN = 5
const DEFAULT_CONCURRENCY = 8

type Kind = 'words' | 'examples' | 'all'

interface Options {
  profile: AudioProfile
  kind: Kind
  limit?: number
  concurrency: number
  assetDir: string
  minSpeech: number
  /** 未显式指定时按文件类型取默认值：单词 1.2s，例句 30s。 */
  maxSpeech?: number
  longLead: number
  since?: number
  top: number
  reportPath?: string
  quiet: boolean
}

interface FileResult {
  file: string
  key: string
  duration: number
  lead: number
  trail: number
  speech: number
  peakDb: number
  clipRun: number
  flags: string[]
  error?: string
}

interface Summary {
  total: number
  flagged: number
  flagCounts: Record<string, number>
  results: FileResult[]
}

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
批量音频质检（默认扫描 assets/audio/<profile>/words）

用法：
  npm run tts:audit -- [options]

选项：
  --profile <id>            音色档案，默认第一个
  --kind words|examples|all 检查内容，默认 words
  --limit <n>               只检查前 n 个文件
  --concurrency <n>         ffmpeg 并发数，默认 ${DEFAULT_CONCURRENCY}
  --asset-dir <dir>         资产根目录
  --min-speech <s>          语音时长下限，默认 0.15
  --max-speech <s>          单词语音上限，默认 1.2（例句默认 30）
  --long-lead <s>           开头静音上限，默认 0.8
  --since <time>            只检查 mtime >= time 的文件（ISO 时间或 epoch 毫秒）
  --top <n>                 摘要列出的可疑条数，默认 20
  --report <file>           JSON 报告路径
  --quiet                   只打印摘要
  --help                    显示帮助
`.trim()
}

function parseArgs(argv: string[]): Options {
  let profileId: string | undefined
  let kind: Kind = 'words'
  let limit: number | undefined
  let concurrency = DEFAULT_CONCURRENCY
  let assetDir = audioAssetRoot()
  let minSpeech = 0.15
  let maxSpeech: number | undefined
  let longLead = 0.8
  let since: number | undefined
  let top = 20
  let reportPath: string | undefined
  let quiet = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    }
    if (arg === '--quiet') {
      quiet = true
      continue
    }

    const name = arg.split('=')[0]
    if (name === '--profile') {
      const { value, next } = optionValue(argv, index)
      index = next
      profileId = value.trim()
    } else if (name === '--kind') {
      const { value, next } = optionValue(argv, index)
      index = next
      if (value !== 'words' && value !== 'examples' && value !== 'all') {
        throw new Error(`未知 --kind：${value}`)
      }
      kind = value
    } else if (name === '--limit') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`非法 --limit：${value}`)
      limit = parsed
    } else if (name === '--concurrency') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`非法 --concurrency：${value}`)
      concurrency = parsed
    } else if (name === '--asset-dir') {
      const { value, next } = optionValue(argv, index)
      index = next
      assetDir = path.resolve(value)
    } else if (name === '--min-speech') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`非法 --min-speech：${value}`)
      minSpeech = parsed
    } else if (name === '--max-speech') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`非法 --max-speech：${value}`)
      maxSpeech = parsed
    } else if (name === '--long-lead') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`非法 --long-lead：${value}`)
      longLead = parsed
    } else if (name === '--since') {
      const { value, next } = optionValue(argv, index)
      index = next
      const numeric = Number(value)
      const parsed = Number.isFinite(numeric) && numeric > 0 ? numeric : Date.parse(value)
      if (!Number.isFinite(parsed)) throw new Error(`非法 --since：${value}`)
      since = parsed
    } else if (name === '--top') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`非法 --top：${value}`)
      top = parsed
    } else if (name === '--report') {
      const { value, next } = optionValue(argv, index)
      index = next
      reportPath = path.resolve(value)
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

  return {
    profile,
    kind,
    limit,
    concurrency,
    assetDir,
    minSpeech,
    maxSpeech,
    longLead,
    since,
    top,
    reportPath,
    quiet
  }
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

function decodePcm(filePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        filePath,
        '-f',
        's16le',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-'
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )
    const chunks: Buffer[] = []
    let stderr = ''
    proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    proc.on('error', reject)
    proc.on('close', code => {
      if (code === 0) {
        resolve(Buffer.concat(chunks))
      } else {
        reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`))
      }
    })
  })
}

function analyze(pcm: Buffer, options: Options, relative: string): FileResult {
  const samples = Math.floor(pcm.length / 2)
  const duration = samples / SAMPLE_RATE
  let peak = 0
  let firstSpeech = -1
  let lastSpeech = -1
  let clipRun = 0
  let maxClipRun = 0
  const windowCount = Math.ceil(samples / WINDOW_SAMPLES)

  for (let w = 0; w < windowCount; w += 1) {
    const start = w * WINDOW_SAMPLES
    const end = Math.min(samples, start + WINDOW_SAMPLES)
    let windowPeak = 0
    for (let i = start; i < end; i += 1) {
      const value = Math.abs(pcm.readInt16LE(i * 2))
      if (value > windowPeak) windowPeak = value
      if (value > peak) peak = value
      if (value >= CLIP_THRESHOLD) {
        clipRun += 1
        if (clipRun > maxClipRun) maxClipRun = clipRun
      } else {
        clipRun = 0
      }
    }
    if (windowPeak >= SILENCE_THRESHOLD) {
      if (firstSpeech < 0) firstSpeech = w
      lastSpeech = w
    }
  }

  const flags: string[] = []
  const peakDb = peak > 0 ? Number((20 * Math.log10(peak / 32768)).toFixed(1)) : -120
  if (firstSpeech < 0) flags.push('empty')

  const lead = firstSpeech >= 0 ? firstSpeech / 100 : duration
  const trail = lastSpeech >= 0 ? duration - (lastSpeech + 1) / 100 : 0
  const speech = lastSpeech >= 0 ? (lastSpeech - firstSpeech + 1) / 100 : 0

  if (firstSpeech >= 0 && trail < 0.03) flags.push('truncated')
  if (firstSpeech >= 0 && speech < options.minSpeech) flags.push('too-short')
  // 例句默认放宽到 30s；单词里带下划线/连字符的是多词短语，不检查长度上限。
  const isExample = relative.startsWith('examples/')
  const maxSpeech = options.maxSpeech ?? (isExample ? 30 : 1.2)
  const isPhrase = !isExample && /[_-]/.test(relative)
  if (firstSpeech >= 0 && !isPhrase && speech > maxSpeech) flags.push('too-long')
  if (lead > options.longLead) flags.push('long-lead')
  if (maxClipRun >= CLIP_MIN_RUN) flags.push('clipped')

  return {
    file: relative,
    key: path.basename(relative, '.mp3'),
    duration: Number(duration.toFixed(3)),
    lead: Number(lead.toFixed(3)),
    trail: Number(trail.toFixed(3)),
    speech: Number(speech.toFixed(3)),
    peakDb,
    clipRun: maxClipRun,
    flags
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  async function consume(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, consume))
  return results
}

function formatTop(results: FileResult[], top: number): string[] {
  const flagged = results.filter(item => item.flags.length > 0)
  flagged.sort((a, b) => {
    const aBad = a.flags.includes('decode-error') ? 0 : a.flags.includes('truncated') ? 1 : 2
    const bBad = b.flags.includes('decode-error') ? 0 : b.flags.includes('truncated') ? 1 : 2
    if (aBad !== bBad) return aBad - bBad
    return a.speech - b.speech
  })
  return flagged.slice(0, top).map(item => {
    const flag = item.flags.join(',')
    const error = item.error ? ` error=${item.error}` : ''
    return (
      `${item.file} speech=${item.speech}s lead=${item.lead}s trail=${item.trail}s ` +
      `peak=${item.peakDb}dB flags=${flag}${error}`
    )
  })
}

function writeReport(summary: Summary, options: Options): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const defaultPath = path.join(
    ENGLISH_ARTIFACTS,
    'audio-reports',
    `tts-audit-${options.profile.id}-${options.kind}-${stamp}.json`
  )
  const reportPath = options.reportPath || defaultPath
  fs.mkdirSync(path.dirname(reportPath), { recursive: true })
  fs.writeFileSync(
    reportPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        profile: options.profile.id,
        kind: options.kind,
        thresholds: {
          minSpeech: options.minSpeech,
          maxSpeech: options.maxSpeech ?? 'per-kind',
          longLead: options.longLead,
          since: options.since !== undefined ? new Date(options.since).toISOString() : null,
          silenceDbfs: -40
        },
        total: summary.total,
        flagged: summary.flagged,
        flagCounts: summary.flagCounts,
        files: summary.results
      },
      null,
      2
    )}\n`
  )
  return reportPath
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const profileDir = path.join(options.assetDir, options.profile.id)
  const kinds: Array<'words' | 'examples'> =
    options.kind === 'all' ? ['words', 'examples'] : [options.kind]

  let files: string[] = []
  for (const kind of kinds) {
    files.push(...listMp3Files(path.join(profileDir, kind)).map(file => `${kind}/${file}`))
  }
  if (options.since !== undefined) {
    files = files.filter(relative => {
      try {
        return fs.statSync(path.join(profileDir, relative)).mtimeMs >= options.since!
      } catch {
        return false
      }
    })
  }
  if (options.limit !== undefined) files = files.slice(0, options.limit)

  if (!files.length) {
    throw new Error(`没有找到 MP3：${profileDir}`)
  }

  console.log(
    `音色：${options.profile.id} | 类型：${options.kind} | 文件：${files.length} | ` +
      `并发：${options.concurrency}`
  )

  let done = 0
  const started = Date.now()
  const results = await mapPool(files, options.concurrency, async relative => {
    let result: FileResult
    try {
      const pcm = await decodePcm(path.join(profileDir, relative))
      result = analyze(pcm, options, relative)
    } catch (error) {
      result = {
        file: relative,
        key: path.basename(relative, '.mp3'),
        duration: 0,
        lead: 0,
        trail: 0,
        speech: 0,
        peakDb: -120,
        clipRun: 0,
        flags: ['decode-error'],
        error: (error as Error).message.split('\n').pop()
      }
    }
    done += 1
    if (!options.quiet && (done === 1 || done % 500 === 0 || done === files.length)) {
      const elapsed = (Date.now() - started) / 1000
      console.log(`[${done}/${files.length}] ${elapsed.toFixed(0)}s`)
    }
    return result
  })

  const flagCounts: Record<string, number> = {}
  for (const result of results) {
    for (const flag of result.flags) {
      flagCounts[flag] = (flagCounts[flag] ?? 0) + 1
    }
  }
  const flagged = results.filter(item => item.flags.length > 0).length
  const summary: Summary = { total: results.length, flagged, flagCounts, results }

  console.log('')
  console.log(`总计 ${results.length}，标记 ${flagged}`)
  for (const [flag, count] of Object.entries(flagCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${flag}: ${count}`)
  }

  const topLines = formatTop(results, options.top)
  if (topLines.length) {
    console.log('')
    console.log(`最可疑 ${topLines.length} 条：`)
    for (const line of topLines) console.log(`  ${line}`)
  }

  const reportPath = writeReport(summary, options)
  console.log('')
  console.log(`报告：${reportPath}`)
}

main().catch(error => {
  console.error('[tts:audit]', (error as Error).message)
  process.exitCode = 1
})
