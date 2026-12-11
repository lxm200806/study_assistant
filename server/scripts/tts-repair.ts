import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import {
  audioAssetRoot,
  getAudioProfile,
  listAudioProfiles,
  prepareAssetText,
  wordSynthesisOverride,
  type AudioProfile
} from '../src/services/audio-assets'
import { synthesizeLocalAudio } from '../src/services/tts-local'

/**
 * 按 tts:audit 的报告重生成有问题的音频。
 *
 * 默认只修复确定性故障：truncated / empty / decode-error / clipped。
 * too-short、too-long、long-lead 可能是短词或短语的正常特征，默认不动，
 * 需要时加 --all-flags 或 --flags 显式选择。
 *
 * 用法：
 *   npm run tts:repair -- --report data/artifacts/english/audio-reports/<report>.json
 *
 * 选项：
 *   --report <file>     tts:audit 生成的报告（必填）
 *   --profile <id>      音色档案，默认取报告里的 profile
 *   --asset-dir <dir>   资产根目录，默认 TTS_ASSET_DIR 或 assets/audio
 *   --flags <a,b>       要修复的标记，默认 truncated,empty,decode-error,clipped
 *   --all-flags         修复报告里所有带标记的文件
 *   --limit <n>         最多修复 n 条
 *   --dry-run           只打印计划，不调用 sidecar、不写文件
 *   --retry <n>         单条失败重试次数，默认 2
 *   --verbose           每条都打印
 *   --help              显示帮助
 */

const DEFAULT_FLAGS = ['truncated', 'empty', 'decode-error', 'clipped']
const DEFAULT_RETRY = 2

interface AuditFile {
  file: string
  key: string
  flags: string[]
}

interface AuditReport {
  profile: string
  files: AuditFile[]
}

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
  words: Record<string, ManifestWord>
  examples: Record<string, ManifestExample>
  [key: string]: unknown
}

interface Options {
  reportPath: string
  profile: AudioProfile
  assetDir: string
  flags: string[]
  limit?: number
  dryRun: boolean
  retry: number
  verbose: boolean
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
按质检报告重生成有问题的音频

用法：
  npm run tts:repair -- --report <report.json> [options]

选项：
  --report <file>     必填，tts:audit 的 JSON 报告
  --profile <id>      音色档案，默认取报告里的 profile
  --asset-dir <dir>   资产根目录
  --flags <a,b>       默认 ${DEFAULT_FLAGS.join(',')}
  --all-flags         修复报告里的所有标记
  --limit <n>         最多修复 n 条
  --dry-run           只打印计划
  --retry <n>         重试次数，默认 ${DEFAULT_RETRY}
  --verbose           每条都打印
  --help              显示帮助
`.trim()
}

function parseArgs(argv: string[]): Options {
  let reportPath: string | undefined
  let profileId: string | undefined
  let assetDir = audioAssetRoot()
  let flags = DEFAULT_FLAGS.slice()
  let limit: number | undefined
  let dryRun = false
  let retry = DEFAULT_RETRY
  let verbose = false

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    }
    if (arg === '--dry-run') {
      dryRun = true
      continue
    }
    if (arg === '--all-flags') {
      flags = []
      continue
    }
    if (arg === '--verbose') {
      verbose = true
      continue
    }

    const name = arg.split('=')[0]
    if (name === '--report') {
      const { value, next } = optionValue(argv, index)
      index = next
      reportPath = path.resolve(value)
    } else if (name === '--profile') {
      const { value, next } = optionValue(argv, index)
      index = next
      profileId = value.trim()
    } else if (name === '--asset-dir') {
      const { value, next } = optionValue(argv, index)
      index = next
      assetDir = path.resolve(value)
    } else if (name === '--flags') {
      const { value, next } = optionValue(argv, index)
      index = next
      flags = value
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)
      if (!flags.length) throw new Error(`非法 --flags：${value}`)
    } else if (name === '--limit') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`非法 --limit：${value}`)
      limit = parsed
    } else if (name === '--retry') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`非法 --retry：${value}`)
      retry = parsed
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  if (!reportPath) throw new Error('缺少 --report')
  if (!fs.existsSync(reportPath)) throw new Error(`报告不存在：${reportPath}`)
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as AuditReport

  const selectedProfileId = profileId || report.profile
  const profile = getAudioProfile(selectedProfileId)
  if (!profile) {
    throw new Error(
      `未知音色档案：${selectedProfileId}\n可用：` +
        listAudioProfiles()
          .map(item => item.id)
          .join(', ')
    )
  }

  return {
    reportPath,
    profile,
    assetDir,
    flags,
    limit,
    dryRun,
    retry,
    verbose
  }
}

function looksLikeMp3(buffer: Buffer): boolean {
  if (buffer.length < 4) return false
  if (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) return true // ID3
  return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0 // MPEG frame sync
}

function writeFileAtomic(filePath: string, buffer: Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-repair-${process.pid}`
  fs.writeFileSync(tmp, buffer)
  fs.renameSync(tmp, filePath)
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  const tmp = `${filePath}.tmp-repair-${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  fs.renameSync(tmp, filePath)
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function selected(result: AuditFile, flags: string[]): boolean {
  if (!flags.length) return result.flags.length > 0
  return result.flags.some(flag => flags.includes(flag))
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  // 首个请求可能包含 Kokoro 模型加载，默认 60s 不够。
  if (!process.env.TTS_LOCAL_TIMEOUT_MS?.trim()) {
    process.env.TTS_LOCAL_TIMEOUT_MS = '180000'
  }
  const report = JSON.parse(fs.readFileSync(options.reportPath, 'utf8')) as AuditReport
  const profileDir = path.join(options.assetDir, options.profile.id)
  const manifestPath = path.join(profileDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`manifest 不存在：${manifestPath}`)
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Manifest

  const wordByFile = new Map<string, string>()
  for (const [word, item] of Object.entries(manifest.words || {})) {
    wordByFile.set(item.file, word)
  }
  const exampleByFile = new Map<string, ManifestExample>()
  for (const item of Object.values(manifest.examples || {})) {
    exampleByFile.set(item.file, item)
  }

  let jobs = (report.files || []).filter(item => selected(item, options.flags))
  if (options.limit !== undefined) jobs = jobs.slice(0, options.limit)

  if (!jobs.length) {
    console.log(`报告里没有需要修复的文件（flags=${options.flags.join(',') || 'all'}）。`)
    return
  }

  console.log(
    `音色：${options.profile.id} | 待修复：${jobs.length} | ` +
      `flags=${options.flags.join(',') || 'all'}${options.dryRun ? ' | dry-run' : ''}`
  )

  let repaired = 0
  let failed = 0
  let skipped = 0
  let manifestDirty = false

  for (let index = 0; index < jobs.length; index += 1) {
    const result = jobs[index]
    const label = `[${index + 1}/${jobs.length}] ${result.file}`
    const isWord = result.file.startsWith('words/')
    let text: string | undefined
    let word: string | undefined

    if (isWord) {
      word = wordByFile.get(result.file)
      if (!word) {
        console.error(`${label} 跳过：manifest 中找不到对应单词`)
        skipped += 1
        continue
      }
      text = wordSynthesisOverride(word) ?? prepareAssetText(word, 'word')?.display
    } else if (result.file.startsWith('examples/')) {
      const example = exampleByFile.get(result.file)
      if (!example) {
        console.error(`${label} 跳过：manifest 中找不到对应例句文本`)
        skipped += 1
        continue
      }
      text = example.text
    } else {
      console.error(`${label} 跳过：未知路径`)
      skipped += 1
      continue
    }

    if (!text) {
      console.error(`${label} 跳过：文本无法用于合成`)
      skipped += 1
      continue
    }

    if (options.dryRun) {
      console.log(`${label} -> ${JSON.stringify(text)} flags=${result.flags.join(',')}`)
      repaired += 1
      continue
    }

    const filePath = path.join(profileDir, result.file)
    let ok = false
    let lastError = ''
    for (let attempt = 0; attempt <= options.retry; attempt += 1) {
      try {
        const buffer = await synthesizeLocalAudio(text, options.profile.voice)
        if (!looksLikeMp3(buffer)) throw new Error('返回内容不是有效 MP3')
        writeFileAtomic(filePath, buffer)
        if (isWord && word && manifest.words[word]) {
          manifest.words[word].bytes = buffer.length
          manifestDirty = true
        } else if (result.file.startsWith('examples/')) {
          const example = exampleByFile.get(result.file)
          if (example) {
            example.bytes = buffer.length
            manifestDirty = true
          }
        }
        ok = true
        break
      } catch (error) {
        lastError = (error as Error).message
        if (attempt < options.retry) await sleep(1000)
      }
    }

    if (ok) {
      repaired += 1
      if (options.verbose) console.log(`${label} 已修复 -> ${JSON.stringify(text)}`)
    } else {
      failed += 1
      console.error(`${label} 失败：${lastError || 'TTS_SYNTHESIS_FAILED'}`)
    }
  }

  if (manifestDirty) {
    writeJsonAtomic(manifestPath, manifest)
    console.log(`manifest 已更新：${manifestPath}`)
  }

  console.log(
    `完成：repaired=${repaired} failed=${failed} skipped=${skipped}` +
      (options.dryRun ? '（dry-run，未写文件）' : '')
  )
  if (failed > 0) process.exitCode = 1
}

main().catch(error => {
  console.error('[tts:repair]', (error as Error).message)
  console.error(usage())
  process.exitCode = 1
})
