import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { loadGlobalSenses, sensesDirPath } from '../src/data/vocabulary/senses'
import { resolveWordAudioTarget, type WordAudioTarget } from '../src/services/tts.service'
import {
  getLocalBackend,
  localCacheSuffix,
  localVoiceForAccent,
  synthesizeLocalAudio
} from '../src/services/tts-local'
import { isValidTtsText, sanitizeForTts } from '../src/utils/tts-text'
import { profileVoiceFor } from '../src/services/audio-assets'
import type { TtsAccent, TtsGender } from '../src/services/tts-accent'

const SERVER_ROOT = path.join(__dirname, '..')
const DEFAULT_CACHE_DIR = path.join(SERVER_ROOT, 'data', 'tts-cache')
const DEFAULT_MANIFEST_PATH = path.join(
  SERVER_ROOT,
  'data',
  'tts-export',
  'dictionary-audio',
  'manifest.json'
)
const DEFAULT_CACHE_MAX_FILES = 3000
const DEFAULT_RETRY = 2
const FIRST_REQUEST_TIMEOUT_MS = 180_000
const MANIFEST_VERSION = 1
/** Rough Kokoro CPU speed for dry-run estimates only. */
const KOKORO_SECONDS_PER_FILE = 0.65

const USAGE = `
词典全量音频预生成（senses → 本地 TTS 缓存）

用法：
  npm run tts:dict-audio -- [options]

选项：
  --accent us|uk|both          英美音，默认 us
  --gender female|male|both    音色性别，默认 female
  --limit <n>                  本次最多生成 n 个词（默认全部缺失）
  --word <a,b,c>               只处理指定词（可重复；会做存在性校验）
  --dry-run                    只扫描并报告缺失，不调用生成引擎、不写 manifest
  --force                      已有音频也重新生成
  --retry <n>                  单词失败重试次数，默认 ${DEFAULT_RETRY}
  --cache-dir <dir>            缓存目录，默认 TTS_CACHE_DIR 或 server/data/tts-cache
  --manifest <file>            manifest 路径，默认 data/tts-export/dictionary-audio/manifest.json
  --no-manifest                不写 manifest
  --verbose                    每个文件都打印进度
  --help                       显示帮助

说明：
  - 直接调用 tts-service sidecar（默认 http://127.0.0.1:8020），与 study_tools 的朗读页同一引擎。
  - 缓存目录就是 /api/tts 读取的目录；文件名带 .local.<backend>-<voice>.mp3 后缀。
  - 目录扫描是“是否已生成”的唯一依据；manifest.json 是每次运行后重建的清单/报告。
  - 词表来自 server/data/sources/senses/*.json；新增词下次运行会自动补齐。
  - 要真正被 API 使用，server/.env 需设置 TTS_PROVIDER=local，并保持音色配置一致。
  - 大批量前请调大 TTS_CACHE_MAX_FILES（见运行后的提示）。
`

interface Options {
  accents: TtsAccent[]
  genders: TtsGender[]
  limit?: number
  words?: string[]
  dryRun: boolean
  force: boolean
  retry: number
  cacheDir: string
  manifestPath: string
  writeManifest: boolean
  verbose: boolean
}

interface Variant {
  accent: TtsAccent
  gender: TtsGender
  label: string
  voice: string
  suffix: string
}

interface Job {
  word: string
  variant: Variant
  target: WordAudioTarget
}

interface Failure {
  word: string
  variant: string
  error: string
  attempts: number
}

interface RunStats {
  startedAt: string
  finishedAt: string
  dryRun: boolean
  limit: number | null
  requestedWords: string[] | null
  plannedWords: number
  plannedFiles: number
  generated: number
  failed: number
  failures: Failure[]
}

function optionValue(argv: string[], index: number): { value: string; next: number } {
  const arg = argv[index]
  const eq = arg.indexOf('=')
  if (eq >= 0) return { value: arg.slice(eq + 1), next: index }
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw new Error(`缺少参数值：${arg}`)
  }
  return { value, next: index + 1 }
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    accents: ['us'],
    genders: ['female'],
    dryRun: false,
    force: false,
    retry: DEFAULT_RETRY,
    cacheDir: process.env.TTS_CACHE_DIR?.trim()
      ? path.resolve(process.env.TTS_CACHE_DIR.trim())
      : DEFAULT_CACHE_DIR,
    manifestPath: DEFAULT_MANIFEST_PATH,
    writeManifest: true,
    verbose: false
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE.trim())
      process.exit(0)
    }
    if (arg === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (arg === '--force') {
      options.force = true
      continue
    }
    if (arg === '--no-manifest') {
      options.writeManifest = false
      continue
    }
    if (arg === '--verbose') {
      options.verbose = true
      continue
    }

    const name = arg.split('=')[0]
    if (name === '--accent') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.accents =
        value === 'both' ? ['us', 'uk'] : value === 'us' || value === 'uk' ? [value] : []
      if (!options.accents.length) throw new Error(`未知 --accent：${value}`)
    } else if (name === '--gender') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.genders =
        value === 'both'
          ? ['female', 'male']
          : value === 'female' || value === 'male'
            ? [value]
            : []
      if (!options.genders.length) throw new Error(`未知 --gender：${value}`)
    } else if (name === '--limit') {
      const { value, next } = optionValue(argv, index)
      index = next
      const limit = Number(value)
      if (!Number.isInteger(limit) || limit < 0) throw new Error(`非法 --limit：${value}`)
      if (limit > 0) options.limit = limit
    } else if (name === '--word' || name === '--words') {
      const { value, next } = optionValue(argv, index)
      index = next
      const words = value
        .split(',')
        .map(item => item.trim().toLowerCase())
        .filter(Boolean)
      if (!words.length) throw new Error(`非法 --word：${value}`)
      options.words = [...(options.words || []), ...words]
    } else if (name === '--retry') {
      const { value, next } = optionValue(argv, index)
      index = next
      const retry = Number(value)
      if (!Number.isInteger(retry) || retry < 0) throw new Error(`非法 --retry：${value}`)
      options.retry = retry
    } else if (name === '--cache-dir') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.cacheDir = path.resolve(value)
    } else if (name === '--manifest') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.manifestPath = path.resolve(value)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  return options
}

function serviceUrl(): string {
  return (process.env.TTS_SERVICE_URL?.trim() || 'http://127.0.0.1:8020').replace(/\/+$/, '')
}

function serviceHeaders(): Record<string, string> {
  const token = process.env.TTS_SERVICE_TOKEN?.trim()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

function sidecarStartCommand(): string {
  return process.platform === 'win32'
    ? '.venv\\Scripts\\python -m uvicorn app.main:app --host 127.0.0.1 --port 8020'
    : '.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8020'
}

async function fetchSidecarJson<T>(pathname: string, timeoutMs: number): Promise<T> {
  const response = await fetch(`${serviceUrl()}${pathname}`, {
    headers: serviceHeaders(),
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`${pathname} -> HTTP ${response.status}`)
  return (await response.json()) as T
}

async function inspectSidecar(): Promise<{
  backend: string
  loaded: boolean
  voices: string[]
}> {
  let health: { backend?: string; loaded?: boolean }
  let voiceData: { voices?: string[] }
  try {
    health = await fetchSidecarJson('/health', 5000)
    voiceData = await fetchSidecarJson('/v1/audio/voices', 10_000)
  } catch (error) {
    throw new Error(
      `无法连接 TTS sidecar（${serviceUrl()}）：${(error as Error).message}\n` +
        `请先启动 sidecar：\n  cd tts-service\n  ${sidecarStartCommand()}`
    )
  }
  return {
    backend: String(health.backend || ''),
    loaded: !!health.loaded,
    voices: Array.isArray(voiceData.voices) ? voiceData.voices.map(String) : []
  }
}

/**
 * Curly quotes/dashes are normalized to ASCII by sanitizeForTts, so they are
 * fine. Other non-ASCII letters would be stripped and change pronunciation
 * (e.g. café -> caf), so skip those words instead of producing wrong audio.
 */
const NORMALIZED_PUNCTUATION = /[‘’‚′‵“”„″‶–—]/g

function unsupportedReason(word: string): string | null {
  if (/[^\x00-\x7F]/.test(word.replace(NORMALIZED_PUNCTUATION, ''))) {
    return '包含非 ASCII 字符，清洗后会改变发音'
  }
  const text = sanitizeForTts(word)
  if (!isValidTtsText(text)) return '清洗后不足 2 个英文字母'
  return null
}

function looksLikeMp3(buffer: Buffer): boolean {
  if (buffer.length < 4) return false
  if (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) return true // ID3
  return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0 // MPEG frame sync
}

function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  if (hours) return `${hours} 小时 ${minutes} 分`
  if (minutes) return `${minutes} 分 ${rest} 秒`
  return `${rest} 秒`
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function variantLabel(accent: TtsAccent, gender: TtsGender): string {
  return `${accent}.${gender}`
}

function buildVariants(options: Options): Variant[] {
  const variants: Variant[] = []
  for (const accent of options.accents) {
    for (const gender of options.genders) {
      const voice = profileVoiceFor(accent, gender) || localVoiceForAccent(accent, gender)
      variants.push({
        accent,
        gender,
        label: variantLabel(accent, gender),
        voice,
        suffix: localCacheSuffix(accent, gender, voice)
      })
    }
  }
  return variants
}

function listCacheNames(dir: string): Set<string> {
  if (!fs.existsSync(dir)) return new Set()
  return new Set(fs.readdirSync(dir))
}

function expectedCacheName(word: string, variant: Variant): string | null {
  const target = resolveWordAudioTarget(word, variant.accent, variant.gender)
  return target ? path.basename(target.filePath) : null
}

interface CoverageResult {
  names: Set<string>
  presentByVariant: Map<string, number>
  coverage: Record<string, string[]>
  orphans: string[]
}

function scanCoverage(words: string[], variants: Variant[], cacheDir: string): CoverageResult {
  const names = listCacheNames(cacheDir)
  const presentByVariant = new Map<string, number>()
  for (const variant of variants) presentByVariant.set(variant.label, 0)

  const coverage: Record<string, string[]> = {}
  const expected = new Set<string>()

  for (const word of words) {
    const labels: string[] = []
    for (const variant of variants) {
      const name = expectedCacheName(word, variant)
      if (!name) continue
      expected.add(name)
      if (!names.has(name)) continue
      labels.push(variant.label)
      presentByVariant.set(variant.label, (presentByVariant.get(variant.label) || 0) + 1)
    }
    if (labels.length) coverage[word] = labels
  }

  const orphans = [...names].filter(name => {
    if (expected.has(name)) return false
    return variants.some(variant => name.endsWith(variant.suffix))
  })

  return { names, presentByVariant, coverage, orphans }
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  fs.renameSync(tmp, filePath)
}

function cacheLimit(): { limit: number; configured: boolean } {
  const raw = Number(process.env.TTS_CACHE_MAX_FILES)
  if (Number.isFinite(raw) && raw > 0) {
    return { limit: Math.floor(raw), configured: true }
  }
  return { limit: DEFAULT_CACHE_MAX_FILES, configured: false }
}

function reportEnvironmentHints(cacheFileCount: number, originalProvider: string): void {
  const { limit, configured } = cacheLimit()
  if (cacheFileCount > limit) {
    const suggested = Math.max(cacheFileCount + 10_000, 20_000)
    console.warn(
      `\n注意：缓存目录现有 ${cacheFileCount} 个文件，但 TTS_CACHE_MAX_FILES=${limit}` +
        `（${configured ? '来自环境/.env' : '默认值'}）。\n` +
        `服务进程再写入 25 个新音频后会按 mtime 清理最旧文件，可能删除本次预生成的音频。\n` +
        `请在 server/.env 设置 TTS_CACHE_MAX_FILES=${suggested} 后重启 API。`
    )
  }
  if (originalProvider !== 'local') {
    console.log(
      `\n提示：server/.env 当前 TTS_PROVIDER=${originalProvider}。` +
        `这些文件只有在 API 以 TTS_PROVIDER=local 运行、且音色配置一致时才会被 /api/tts 使用。`
    )
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const originalProvider = process.env.TTS_PROVIDER?.trim().toLowerCase() || 'edge'

  // Batch generation always targets local sidecar cache names. Serving them
  // through /api/tts still requires TTS_PROVIDER=local on the API process.
  process.env.TTS_PROVIDER = 'local'
  // resolveWordAudioTarget reads TTS_CACHE_DIR at call time; keep --cache-dir
  // and the path resolver in sync.
  process.env.TTS_CACHE_DIR = options.cacheDir
  if (!process.env.TTS_LOCAL_TIMEOUT_MS?.trim()) {
    process.env.TTS_LOCAL_TIMEOUT_MS = String(FIRST_REQUEST_TIMEOUT_MS)
  }

  const backend = getLocalBackend()
  const variants = buildVariants(options)
  const senses = loadGlobalSenses()
  const dictionary = Object.keys(senses)
    .map(word => word.trim().toLowerCase())
    .sort()
  if (!dictionary.length) {
    throw new Error(`词典为空：${sensesDirPath()}`)
  }
  const dictionarySet = new Set(dictionary)

  if (options.words) {
    const unknown = options.words.filter(word => !dictionarySet.has(word))
    if (unknown.length) {
      throw new Error(`以下词不在 senses 词典中：${unknown.join(', ')}`)
    }
  }

  const allUnsupported: Array<{ word: string; reason: string }> = []
  const unsupportedByWord = new Map<string, string>()
  for (const word of dictionary) {
    const reason = unsupportedReason(word)
    if (!reason) continue
    allUnsupported.push({ word, reason })
    unsupportedByWord.set(word, reason)
  }
  const validWords = dictionary.length - allUnsupported.length

  const selectedWords = options.words ? options.words : dictionary
  fs.mkdirSync(options.cacheDir, { recursive: true })

  const run: RunStats = {
    startedAt: new Date().toISOString(),
    finishedAt: '',
    dryRun: options.dryRun,
    limit: options.limit ?? null,
    requestedWords: options.words || null,
    plannedWords: 0,
    plannedFiles: 0,
    generated: 0,
    failed: 0,
    failures: []
  }

  const before = scanCoverage(dictionary, variants, options.cacheDir)
  const jobs: Job[] = []
  const plannedPaths = new Set<string>()
  let skippedByLimit = 0

  for (const word of selectedWords) {
    if (unsupportedByWord.has(word)) continue

    const missingForWord: Job[] = []
    for (const variant of variants) {
      const target = resolveWordAudioTarget(word, variant.accent, variant.gender)
      if (!target) continue
      const name = path.basename(target.filePath)
      const exists = !options.force && before.names.has(name)
      if (exists || plannedPaths.has(target.filePath)) continue
      missingForWord.push({ word, variant, target })
    }
    if (!missingForWord.length) continue

    if (options.limit !== undefined && run.plannedWords >= options.limit) {
      skippedByLimit += missingForWord.length
      continue
    }

    for (const job of missingForWord) plannedPaths.add(job.target.filePath)
    jobs.push(...missingForWord)
    run.plannedWords += 1
  }
  run.plannedFiles = jobs.length

  console.log(
    [
      `词典：${dictionary.length} 词（有效 ${validWords}）`,
      `变体：${variants.map(item => `${item.label}(${item.voice})`).join(', ')}`,
      `引擎：local ${backend} @ ${serviceUrl()}`,
      `缓存：${options.cacheDir}`,
      options.dryRun ? '模式：dry-run（不生成）' : `本次：${run.plannedWords} 词 / ${run.plannedFiles} 个文件`
    ].join(' | ')
  )

  if (allUnsupported.length) {
    const sample = allUnsupported
      .slice(0, 10)
      .map(item => `${item.word}（${item.reason}）`)
      .join('、')
    console.log(
      `跳过 ${allUnsupported.length} 个无法正确发音的词：${sample}${
        allUnsupported.length > 10 ? ' 等' : ''
      }`
    )
  }

  const missingByVariant = variants.map(variant => {
    const present = before.presentByVariant.get(variant.label) || 0
    return { variant, present, missing: Math.max(0, validWords - present) }
  })
  for (const item of missingByVariant) {
    console.log(`  ${item.variant.label}: 已有 ${item.present}，缺失 ${item.missing}`)
  }

  if (options.limit !== undefined && skippedByLimit) {
    console.log(
      `本次 --limit ${options.limit} 已达到，另有 ${skippedByLimit} 个文件留待下次。`
    )
  }

  const { limit: plannedLimit } = cacheLimit()
  const projectedFiles = before.names.size + run.plannedFiles
  if (!options.dryRun && projectedFiles > plannedLimit) {
    console.warn(
      `\n警告：本次生成后缓存约 ${projectedFiles} 个文件，超过 TTS_CACHE_MAX_FILES=` +
        `${plannedLimit}。API 进程后续写入会按 mtime 清理最旧文件。\n` +
        `建议先调大 server/.env 的 TTS_CACHE_MAX_FILES 并重启 API，再开始批量生成。`
    )
  }

  if (options.dryRun) {
    const totalMissing = missingByVariant.reduce((sum, item) => sum + item.missing, 0)
    if (backend === 'kokoro' && totalMissing) {
      console.log(
        `粗略估计：Kokoro CPU 串行约 ${formatSeconds(
          totalMissing * KOKORO_SECONDS_PER_FILE
        )}（每词 ~${KOKORO_SECONDS_PER_FILE}s，仅供参考）。`
      )
    }
    run.finishedAt = new Date().toISOString()
    console.log('dry-run 完成：未调用生成引擎，也未写 manifest。')
    reportEnvironmentHints(before.names.size, originalProvider)
    return
  }

  if (!jobs.length) {
    const selectedAllUnsupported =
      options.words &&
      options.words.length > 0 &&
      options.words.every(word => unsupportedByWord.has(word))
    console.log(
      selectedAllUnsupported
        ? '选中的词都无法正确发音，已跳过。'
        : options.words
          ? '选中的词都已有音频，无需生成。'
          : '所有音频已存在，无需生成。'
    )
  } else {
    const sidecar = await inspectSidecar()
    console.log(
      `sidecar：backend=${sidecar.backend || backend}${
        sidecar.loaded ? '，模型已加载' : '，模型未加载（首个请求会先加载模型）'
      }`
    )
    const missingVoices = variants.filter(
      variant => sidecar.voices.length && !sidecar.voices.includes(variant.voice)
    )
    if (missingVoices.length) {
      throw new Error(
        `以下音色不在 sidecar 当前后端（${sidecar.backend || backend}）中：` +
          `${missingVoices.map(item => `${item.voice}(${item.label})`).join(', ')}\n` +
          `可用音色：${sidecar.voices.join(', ')}`
      )
    }

    const started = Date.now()
    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index]
      const tmpPath = `${job.target.filePath}.tmp-${process.pid}`
      let lastError = ''
      let attempts = 0
      let ok = false

      for (let attempt = 0; attempt <= options.retry; attempt += 1) {
        attempts = attempt + 1
        try {
          const buffer = await synthesizeLocalAudio(job.target.text, job.variant.voice)
          if (!looksLikeMp3(buffer)) throw new Error('返回内容不是有效 MP3')
          fs.mkdirSync(path.dirname(job.target.filePath), { recursive: true })
          await fs.promises.writeFile(tmpPath, buffer)
          await fs.promises.rename(tmpPath, job.target.filePath)
          ok = true
          break
        } catch (error) {
          lastError = (error as Error).message
          await fs.promises.unlink(tmpPath).catch(() => undefined)
          if (attempt < options.retry) await sleep(1000)
        }
      }

      if (ok) {
        run.generated += 1
        if (options.verbose) {
          console.log(
            `[${index + 1}/${jobs.length}] ${job.word} (${job.variant.label}) 已生成`
          )
        } else if (run.generated % 25 === 0 || index + 1 === jobs.length) {
          const elapsed = (Date.now() - started) / 1000
          const average = elapsed / (index + 1)
          const remaining = (jobs.length - index - 1) * average
          console.log(
            `[${index + 1}/${jobs.length}] 已生成 ${run.generated}，失败 ${run.failed}，` +
              `用时 ${formatSeconds(elapsed)}，剩余约 ${formatSeconds(remaining)}`
          )
        }
      } else {
        run.failed += 1
        run.failures.push({
          word: job.word,
          variant: job.variant.label,
          error: lastError || 'TTS_SYNTHESIS_FAILED',
          attempts
        })
        console.error(
          `[${index + 1}/${jobs.length}] 失败 ${job.word} (${job.variant.label})：${lastError}`
        )
      }
    }

    const elapsed = (Date.now() - started) / 1000
    console.log(
      `生成完成：成功 ${run.generated}，失败 ${run.failed}，用时 ${formatSeconds(elapsed)}。`
    )
  }
  run.finishedAt = new Date().toISOString()

  const after = scanCoverage(dictionary, variants, options.cacheDir)
  const { limit: maxFiles, configured: limitConfigured } = cacheLimit()

  const manifest = {
    version: MANIFEST_VERSION,
    note: '目录扫描是权威来源；本文件每次运行后重建。',
    updatedAt: new Date().toISOString(),
    source: sensesDirPath(),
    cacheDir: options.cacheDir,
    provider: 'local',
    backend,
    cacheTag: process.env.TTS_LOCAL_CACHE_TAG?.trim() || '',
    totalWords: dictionary.length,
    validWords,
    unsupported: allUnsupported,
    variants: variants.map(variant => {
      const present = after.presentByVariant.get(variant.label) || 0
      return {
        accent: variant.accent,
        gender: variant.gender,
        label: variant.label,
        voice: variant.voice,
        suffix: variant.suffix,
        present,
        missing: Math.max(0, validWords - present)
      }
    }),
    coverage: after.coverage,
    orphans: {
      count: after.orphans.length,
      samples: after.orphans.slice(0, 20)
    },
    cache: {
      files: after.names.size,
      maxFiles,
      maxFilesConfigured: limitConfigured,
      safe: after.names.size <= maxFiles
    },
    lastRun: run
  }

  if (options.writeManifest) {
    writeJsonAtomic(options.manifestPath, manifest)
    console.log(`manifest：${options.manifestPath}`)
  }

  if (after.orphans.length) {
    console.log(
      `提示：缓存中有 ${after.orphans.length} 个当前词典用不到的音频文件（不会删除）。` +
        (options.verbose ? ` 例如 ${after.orphans.slice(0, 5).join(', ')}` : '')
    )
  }

  reportEnvironmentHints(after.names.size, originalProvider)

  if (run.failed > 0) process.exitCode = 1
}

main().catch(error => {
  console.error('[tts:dict-audio]', (error as Error).message)
  process.exitCode = 1
})
