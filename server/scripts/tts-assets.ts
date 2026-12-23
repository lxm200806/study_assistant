import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_BUILD } from '../src/data/paths'
import { loadSensesFromDirectory } from '../src/data/vocabulary/senses'
import { loadHeteronyms } from '../src/data/vocabulary/heteronyms'
import {
  ASSET_EXAMPLE_MAX_CHARS,
  audioAssetRoot,
  audioProfileDir,
  buildExampleAssetRelativePath,
  buildWordAssetRelativePath,
  defaultAudioProfile,
  getAudioProfile,
  listAudioProfiles,
  prepareAssetText,
  wordSynthesisOverride,
  type AudioProfile
} from '../src/services/audio-assets'
import { synthesizeLocalAudio } from '../src/services/tts-local'

const SERVER_ROOT = path.join(__dirname, '..')
const DEFAULT_SENSES_DIR = path.join(ENGLISH_BUILD, 'senses_export')
const DEFAULT_RETRY = 2
const FIRST_REQUEST_TIMEOUT_MS = 180_000
const MANIFEST_VERSION = 1
/** Rough Kokoro CPU estimates for dry-run only. */
const KOKORO_SECONDS_PER_WORD = 0.65
const KOKORO_SECONDS_PER_EXAMPLE = 1.1

const USAGE = `
词典音频资产生成（senses 单词 + 例句 → assets/audio/<profile>）

用法：
  npm run tts:assets -- [options]

选项：
  --kind words|examples|all    生成内容，默认 all
  --profile <id>               音色档案，默认 profiles.json 里的第一个
  --limit <n>                  每种内容本次最多生成 n 条（默认全部缺失）
  --word <a,b,c>               只处理这些源词（单词及其例句）
  --dry-run                    只扫描统计，不调用引擎、不写文件
  --manifest-only              只扫描目录并重建 manifest，不生成音频
  --force                      已有音频也重新生成
  --retry <n>                  单条失败重试次数，默认 ${DEFAULT_RETRY}
  --senses-dir <dir>           词典目录，默认 build/english/senses_export
  --asset-dir <dir>            资产根目录，默认 TTS_ASSET_DIR 或 assets/audio
  --verbose                    每条都打印进度
  --help                       显示帮助

目录：
  assets/audio/<profile>/words/<首字母>/<slug>.mp3
  assets/audio/<profile>/examples/<hash前两位>/<hash>.mp3
  assets/audio/<profile>/manifest.json     每次运行后重建的清单/报告
  assets/audio/<profile>/word-index.json   客户端单词直连索引
  assets/audio/<profile>/examples-index/   客户端例句直连索引（按哈希分桶）
  assets/audio/profiles.json               音色档案快照

说明：
  - 直接调用 tts-service sidecar（默认 http://127.0.0.1:8020）。
  - /api/tts 只读取本资产库；没有命中直接 404，不再实时合成。
  - 例句按清洗后的文本哈希命名，最长 ${ASSET_EXAMPLE_MAX_CHARS} 字符（与 /api/tts 查询上限一致）。
  - 目录是“有没有音频”的权威来源；manifest 只是清单和审计。
  - H5 女声短词仍直接走有道，资产库主要服务 App/小程序、男声和 native 路径。
`

type Kind = 'words' | 'examples'
type KindFilter = Kind | 'all'

interface Options {
  kinds: KindFilter
  profileId?: string
  limit?: number
  words?: string[]
  dryRun: boolean
  manifestOnly: boolean
  force: boolean
  retry: number
  sensesDir: string
  assetDir: string
  verbose: boolean
}

interface WordItem {
  word: string
  text: string
  key: string
  relative: string
}

interface ExampleItem {
  text: string
  key: string
  relative: string
  sources: string[]
}

interface PlanJob {
  kind: Kind
  text: string
  relative: string
  label: string
}

interface Failure {
  kind: Kind
  label: string
  relative: string
  error: string
  attempts: number
}

interface RunStats {
  startedAt: string
  finishedAt: string
  dryRun: boolean
  profile: string
  kinds: KindFilter
  limit: number | null
  selectedWords: string[] | null
  plannedWords: number
  plannedExamples: number
  generated: number
  failed: number
  failures: Failure[]
}

function optionValue(argv: string[], index: number): { value: string; next: number } {
  const arg = argv[index]
  const eq = arg.indexOf('=')
  if (eq >= 0) return { value: arg.slice(eq + 1), next: index }
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${arg}`)
  return { value, next: index + 1 }
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    kinds: 'all',
    dryRun: false,
    manifestOnly: false,
    force: false,
    retry: DEFAULT_RETRY,
    sensesDir: DEFAULT_SENSES_DIR,
    assetDir: audioAssetRoot(),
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
    if (arg === '--manifest-only') {
      options.manifestOnly = true
      continue
    }
    if (arg === '--force') {
      options.force = true
      continue
    }
    if (arg === '--verbose') {
      options.verbose = true
      continue
    }

    const name = arg.split('=')[0]
    if (name === '--kind') {
      const { value, next } = optionValue(argv, index)
      index = next
      if (value !== 'words' && value !== 'examples' && value !== 'all') {
        throw new Error(`未知 --kind：${value}`)
      }
      options.kinds = value
    } else if (name === '--profile') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.profileId = value.trim()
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
    } else if (name === '--senses-dir') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.sensesDir = path.resolve(value)
    } else if (name === '--asset-dir') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.assetDir = path.resolve(value)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  if (options.manifestOnly && options.dryRun) {
    throw new Error('--manifest-only 和 --dry-run 不能同时使用')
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

function hasNonAsciiLetter(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code > 0x7f && /\p{L}/u.test(char)) return true
  }
  return false
}

function unsupportedReason(text: string): string {
  if (hasNonAsciiLetter(text)) return '包含非 ASCII 字母，清洗后会改变发音'
  return '清洗后不足 2 个英文字母'
}

function absoluteAssetPath(profileDir: string, relative: string): string {
  return path.join(profileDir, relative)
}

function fileBytes(filePath: string): number {
  try {
    return fs.statSync(filePath).size
  } catch {
    return 0
  }
}

function writeFileAtomic(filePath: string, buffer: Buffer): Promise<void> {
  return (async () => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.tmp-${process.pid}`
    await fs.promises.writeFile(tmp, buffer)
    await fs.promises.rename(tmp, filePath)
  })()
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  fs.renameSync(tmp, filePath)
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

function buildSources(senses: ReturnType<typeof loadSensesFromDirectory>): {
  words: WordItem[]
  examples: ExampleItem[]
  unsupportedWords: Array<{ word: string; reason: string }>
  unsupportedExamples: Array<{ text: string; reason: string }>
} {
  const words: WordItem[] = []
  const unsupportedWords: Array<{ word: string; reason: string }> = []
  const exampleMap = new Map<string, ExampleItem>()
  const unsupportedExamples: Array<{ text: string; reason: string }> = []
  const unsupportedExampleKeys = new Set<string>()

  const addExample = (rawText: string, sourceWord: string) => {
    const raw = rawText.trim()
    if (!raw) return
    const example = prepareAssetText(raw, 'example')
    if (!example) {
      if (!unsupportedExampleKeys.has(raw.toLowerCase())) {
        unsupportedExampleKeys.add(raw.toLowerCase())
        unsupportedExamples.push({ text: raw, reason: unsupportedReason(raw) })
      }
      return
    }
    const existing = exampleMap.get(example.key)
    if (existing) {
      if (!existing.sources.includes(sourceWord)) existing.sources.push(sourceWord)
      return
    }
    exampleMap.set(example.key, {
      text: example.display,
      key: example.key,
      relative: buildExampleAssetRelativePath(example.key),
      sources: [sourceWord]
    })
  }

  for (const word of Object.keys(senses).sort()) {
    const prepared = prepareAssetText(word, 'word')
    if (!prepared) {
      unsupportedWords.push({ word, reason: unsupportedReason(word) })
    } else {
      words.push({
        word,
        text: prepared.display,
        key: prepared.key,
        relative: buildWordAssetRelativePath(prepared.key)
      })
    }

    const entry = senses[word]
    for (const meaning of entry.meanings || []) {
      for (const sentence of meaning.sentences || []) {
        addExample(sentence.en || '', word)
      }
    }
  }

  // 注册表中的强异义项例句（月份义、KEW 分义等）不一定在全局 senses 里，
  // 也必须进入音频资产库，否则月份卡的例句会静默无音。
  for (const sense of loadHeteronyms().values()) {
    const sourceWord = sense.word.trim().toLowerCase()
    for (const example of sense.examples || []) {
      addExample(example.en || '', sourceWord)
    }
  }

  return {
    words,
    examples: [...exampleMap.values()],
    unsupportedWords,
    unsupportedExamples
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  process.env.TTS_ASSET_DIR = options.assetDir
  if (!process.env.TTS_LOCAL_TIMEOUT_MS?.trim()) {
    process.env.TTS_LOCAL_TIMEOUT_MS = String(FIRST_REQUEST_TIMEOUT_MS)
  }

  const profile =
    (options.profileId ? getAudioProfile(options.profileId) : undefined) ||
    (options.profileId ? undefined : defaultAudioProfile())
  if (!profile) {
    throw new Error(
      `未知音色档案：${options.profileId}\n可用：` +
        listAudioProfiles()
          .map(item => item.id)
          .join(', ')
    )
  }

  if (!fs.existsSync(options.sensesDir)) {
    throw new Error(`词典目录不存在：${options.sensesDir}`)
  }
  const senses = loadSensesFromDirectory(options.sensesDir)
  const dictionary = Object.keys(senses)
    .map(word => word.trim().toLowerCase())
    .sort()
  if (!dictionary.length) throw new Error(`词典为空：${options.sensesDir}`)

  if (options.words) {
    const dictionarySet = new Set(dictionary)
    const unknown = options.words.filter(word => !dictionarySet.has(word))
    if (unknown.length) throw new Error(`以下词不在 senses 词典中：${unknown.join(', ')}`)
  }
  const selectedWordSet = options.words ? new Set(options.words) : null

  const profileDir = audioProfileDir(profile)
  fs.mkdirSync(profileDir, { recursive: true })

  const sources = buildSources(senses)
  const wantWords =
    !options.manifestOnly && (options.kinds === 'all' || options.kinds === 'words')
  const wantExamples =
    !options.manifestOnly && (options.kinds === 'all' || options.kinds === 'examples')

  const selectedWords = selectedWordSet
    ? sources.words.filter(item => selectedWordSet.has(item.word))
    : sources.words
  const selectedExamples = selectedWordSet
    ? sources.examples.filter(item => item.sources.some(word => selectedWordSet.has(word)))
    : sources.examples

  const presentWords = sources.words.filter(item =>
    fileBytes(absoluteAssetPath(profileDir, item.relative)) > 0
  )
  const presentExamples = sources.examples.filter(item =>
    fileBytes(absoluteAssetPath(profileDir, item.relative)) > 0
  )

  const jobs: PlanJob[] = []
  const plannedPaths = new Set<string>()
  let plannedWords = 0
  let skippedWords = 0
  let plannedExamples = 0
  let skippedExamples = 0

  if (wantWords) {
    for (const item of selectedWords) {
      if (plannedPaths.has(item.relative)) continue
      const exists = !options.force && fileBytes(absoluteAssetPath(profileDir, item.relative)) > 0
      if (exists) continue
      if (options.limit !== undefined && plannedWords >= options.limit) {
        skippedWords += 1
        continue
      }
      plannedPaths.add(item.relative)
      jobs.push({
        kind: 'words',
        text: wordSynthesisOverride(item.word) ?? item.text,
        relative: item.relative,
        label: item.word
      })
      plannedWords += 1
    }
  }

  if (wantExamples) {
    for (const item of selectedExamples) {
      if (plannedPaths.has(item.relative)) continue
      const exists = !options.force && fileBytes(absoluteAssetPath(profileDir, item.relative)) > 0
      if (exists) continue
      if (options.limit !== undefined && plannedExamples >= options.limit) {
        skippedExamples += 1
        continue
      }
      plannedPaths.add(item.relative)
      jobs.push({
        kind: 'examples',
        text: item.text,
        relative: item.relative,
        label: item.text
      })
      plannedExamples += 1
    }
  }

  const run: RunStats = {
    startedAt: new Date().toISOString(),
    finishedAt: '',
    dryRun: options.dryRun,
    profile: profile.id,
    kinds: options.kinds,
    limit: options.limit ?? null,
    selectedWords: options.words || null,
    plannedWords,
    plannedExamples,
    generated: 0,
    failed: 0,
    failures: []
  }

  console.log(
    [
      `音色：${profile.id}（${profile.label}，voice=${profile.voice}）`,
      `引擎：local @ ${serviceUrl()}`,
      `资产：${profileDir}`,
      `词表：${sources.words.length} 词 / ${sources.examples.length} 条例句`,
      options.dryRun
        ? '模式：dry-run（不生成）'
        : options.manifestOnly
          ? '模式：manifest-only（只重建清单）'
          : `本次：${plannedWords} 词 / ${plannedExamples} 例句`
    ].join(' | ')
  )

  if (sources.unsupportedWords.length) {
    const sample = sources.unsupportedWords
      .slice(0, 10)
      .map(item => `${item.word}（${item.reason}）`)
      .join('、')
    console.log(
      `跳过 ${sources.unsupportedWords.length} 个无法正确发音的词：${sample}${
        sources.unsupportedWords.length > 10 ? ' 等' : ''
      }`
    )
  }
  if (sources.unsupportedExamples.length) {
    console.log(
      `跳过 ${sources.unsupportedExamples.length} 条无法正确发音的例句（详见 manifest）。`
    )
  }

  console.log(
    `  words: 已有 ${presentWords.length}，缺失 ${Math.max(
      0,
      sources.words.length - presentWords.length
    )}`
  )
  console.log(
    `  examples: 已有 ${presentExamples.length}，缺失 ${Math.max(
      0,
      sources.examples.length - presentExamples.length
    )}`
  )

  if (options.limit !== undefined) {
    if (skippedWords) console.log(`  words 达到 --limit ${options.limit}，另有 ${skippedWords} 条留待下次。`)
    if (skippedExamples)
      console.log(`  examples 达到 --limit ${options.limit}，另有 ${skippedExamples} 条留待下次。`)
  }

  if (options.dryRun) {
    const wordMissing = Math.max(0, sources.words.length - presentWords.length)
    const exampleMissing = Math.max(0, sources.examples.length - presentExamples.length)
    if (profile.backend === 'kokoro') {
      console.log(
        `粗略估计：Kokoro CPU 串行约 ${formatSeconds(
          wordMissing * KOKORO_SECONDS_PER_WORD +
            exampleMissing * KOKORO_SECONDS_PER_EXAMPLE
        )}（含全部缺失项，仅供参考）。`
      )
    }
    run.finishedAt = new Date().toISOString()
    console.log('dry-run 完成：未调用生成引擎，也未写 manifest。')
    return
  }

  if (options.manifestOnly) {
    console.log('仅重建 manifest，未生成音频。')
  } else if (!jobs.length) {
    console.log('选中的内容都已有音频，无需生成。')
  } else {
    const sidecar = await inspectSidecar()
    console.log(
      `sidecar：backend=${sidecar.backend}${
        sidecar.loaded ? '，模型已加载' : '，模型未加载（首个请求会先加载模型）'
      }`
    )
    if (sidecar.backend && sidecar.backend !== profile.backend) {
      throw new Error(
        `音色档案 backend=${profile.backend}，但 sidecar 当前是 ${sidecar.backend}。` +
          `请用 TTS_BACKEND=${profile.backend} 启动 sidecar，或改用匹配的 profile。`
      )
    }
    if (sidecar.voices.length && !sidecar.voices.includes(profile.voice)) {
      throw new Error(
        `音色 ${profile.voice} 不在 sidecar 当前后端（${sidecar.backend}）中。\n` +
          `可用音色：${sidecar.voices.join(', ')}`
      )
    }

    const started = Date.now()
    const generatedByKind: Record<Kind, number> = { words: 0, examples: 0 }
    const failedByKind: Record<Kind, number> = { words: 0, examples: 0 }

    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index]
      const filePath = absoluteAssetPath(profileDir, job.relative)
      const tmpPath = `${filePath}.tmp-${process.pid}`
      let lastError = ''
      let attempts = 0
      let ok = false

      for (let attempt = 0; attempt <= options.retry; attempt += 1) {
        attempts = attempt + 1
        try {
          const buffer = await synthesizeLocalAudio(job.text, profile.voice)
          if (!looksLikeMp3(buffer)) throw new Error('返回内容不是有效 MP3')
          await writeFileAtomic(filePath, buffer)
          ok = true
          break
        } catch (error) {
          lastError = (error as Error).message
          await fs.promises.unlink(tmpPath).catch(() => undefined)
          if (attempt < options.retry) await sleep(1000)
        }
      }

      const kindIndex = index + 1
      if (ok) {
        run.generated += 1
        generatedByKind[job.kind] += 1
        if (options.verbose) {
          console.log(`[${kindIndex}/${jobs.length}] ${job.kind} ${job.label} 已生成`)
        } else if (kindIndex === 1 || kindIndex % 25 === 0 || kindIndex === jobs.length) {
          const elapsed = (Date.now() - started) / 1000
          const average = elapsed / kindIndex
          const remaining = (jobs.length - kindIndex) * average
          console.log(
            `[${kindIndex}/${jobs.length}] 已生成 ${run.generated}，失败 ${run.failed}，` +
              `用时 ${formatSeconds(elapsed)}，剩余约 ${formatSeconds(remaining)}`
          )
        }
      } else {
        run.failed += 1
        failedByKind[job.kind] += 1
        run.failures.push({
          kind: job.kind,
          label: job.label,
          relative: job.relative,
          error: lastError || 'TTS_SYNTHESIS_FAILED',
          attempts
        })
        console.error(`[${kindIndex}/${jobs.length}] 失败 ${job.kind} ${job.label}：${lastError}`)
      }
    }

    for (const kind of ['words', 'examples'] as Kind[]) {
      if (!wantWords && kind === 'words') continue
      if (!wantExamples && kind === 'examples') continue
      if (generatedByKind[kind] || failedByKind[kind]) {
        console.log(`${kind}：成功 ${generatedByKind[kind]}，失败 ${failedByKind[kind]}`)
      }
    }
    console.log(`生成完成，用时 ${formatSeconds((Date.now() - started) / 1000)}。`)
  }
  run.finishedAt = new Date().toISOString()

  const finalPresentWords = sources.words.filter(item =>
    fileBytes(absoluteAssetPath(profileDir, item.relative)) > 0
  )
  const finalPresentExamples = sources.examples.filter(item =>
    fileBytes(absoluteAssetPath(profileDir, item.relative)) > 0
  )

  const expectedWordFiles = new Set(
    sources.words.map(item => item.relative.replace(/^words\//, ''))
  )
  const expectedExampleFiles = new Set(
    sources.examples.map(item => item.relative.replace(/^examples\//, ''))
  )
  const actualWordFiles = listMp3Files(path.join(profileDir, 'words'))
  const actualExampleFiles = listMp3Files(path.join(profileDir, 'examples'))
  const orphanWords = actualWordFiles.filter(file => !expectedWordFiles.has(file))
  const orphanExamples = actualExampleFiles.filter(file => !expectedExampleFiles.has(file))

  const wordsManifest: Record<
    string,
    { file: string; bytes: number }
  > = {}
  for (const item of finalPresentWords) {
    wordsManifest[item.word] = {
      file: item.relative,
      bytes: fileBytes(absoluteAssetPath(profileDir, item.relative))
    }
  }

  const examplesManifest: Record<
    string,
    { text: string; file: string; bytes: number; sources: string[]; sourceCount: number }
  > = {}
  for (const item of finalPresentExamples) {
    const hash = path.basename(item.relative, '.mp3')
    examplesManifest[hash] = {
      text: item.text,
      file: item.relative,
      bytes: fileBytes(absoluteAssetPath(profileDir, item.relative)),
      sources: item.sources.slice(0, 20),
      sourceCount: item.sources.length
    }
  }

  const failedWordJobs = run.failures.filter(item => item.kind === 'words').length
  const failedExampleJobs = run.failures.filter(item => item.kind === 'examples').length
  const generatedWordJobs = Math.max(0, plannedWords - failedWordJobs)
  const generatedExampleJobs = Math.max(0, plannedExamples - failedExampleJobs)

  const manifest = {
    version: MANIFEST_VERSION,
    note: '目录是权威来源；本文件每次运行后重建。',
    updatedAt: new Date().toISOString(),
    profile,
    source: options.sensesDir,
    assetDir: options.assetDir,
    profileDir,
    counts: {
      words: {
        total: sources.words.length,
        present: finalPresentWords.length,
        missing: Math.max(0, sources.words.length - finalPresentWords.length),
        generatedLastRun: generatedWordJobs,
        failedLastRun: failedWordJobs,
        limit: options.limit ?? null
      },
      examples: {
        total: sources.examples.length,
        present: finalPresentExamples.length,
        missing: Math.max(0, sources.examples.length - finalPresentExamples.length),
        generatedLastRun: generatedExampleJobs,
        failedLastRun: failedExampleJobs,
        limit: options.limit ?? null
      }
    },
    unsupported: {
      words: sources.unsupportedWords,
      examples: {
        count: sources.unsupportedExamples.length,
        samples: sources.unsupportedExamples.slice(0, 50)
      }
    },
    orphans: {
      words: { count: orphanWords.length, samples: orphanWords.slice(0, 20) },
      examples: { count: orphanExamples.length, samples: orphanExamples.slice(0, 20) }
    },
    words: wordsManifest,
    examples: examplesManifest,
    lastRun: run
  }

  writeJsonAtomic(path.join(options.assetDir, 'profiles.json'), listAudioProfiles())
  writeJsonAtomic(path.join(profileDir, 'manifest.json'), manifest)

  // 客户端单词直连 NAS 的轻量索引：单词 → 相对路径。
  // 只收单词/短语，不包含例句；例句仍由 /api/tts 解析 hash。
  // 路径与 manifest 保持同一来源，重新生成后自动更新。
  const wordIndex: Record<string, string> = {}
  for (const item of finalPresentWords) {
    wordIndex[item.word] = item.relative
    const lower = item.word.trim().toLowerCase().replace(/\s+/g, ' ')
    if (lower.length > 0 && wordIndex[lower] == null) {
      wordIndex[lower] = item.relative
    }
  }
  writeJsonAtomic(path.join(profileDir, 'word-index.json'), {
    version: 1,
    profile: profile.id,
    words: wordIndex
  })
  console.log(`word-index：${path.join(profileDir, 'word-index.json')}`)

  // 客户端例句直连索引：按归一化文本做 FNV-1a 哈希分桶。
  // 按首字母/第二字母分片会被 "The ..." 这类高频句首拖垮（th 仍有 742KB raw），
  // 所以改成均匀哈希桶，首播一个句子只拉一个很小的桶。
  const EXAMPLE_INDEX_BUCKETS = 64
  function exampleBucket(key: string): number {
    let hash = 0x811c9dc5
    for (let i = 0; i < key.length; i += 1) {
      hash ^= key.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0) % EXAMPLE_INDEX_BUCKETS
  }
  const exampleIndexDir = path.join(profileDir, 'examples-index')
  fs.rmSync(exampleIndexDir, { recursive: true, force: true })
  const exampleBuckets = new Map<number, Record<string, string>>()
  for (const item of finalPresentExamples) {
    const bucket = exampleBucket(item.key)
    let entries = exampleBuckets.get(bucket)
    if (!entries) {
      entries = {}
      exampleBuckets.set(bucket, entries)
    }
    entries[item.key] = item.relative
  }
  for (let index = 0; index < EXAMPLE_INDEX_BUCKETS; index += 1) {
    const shard = `bucket-${String(index).padStart(2, '0')}`
    writeJsonAtomic(path.join(exampleIndexDir, `${shard}.json`), {
      version: 1,
      profile: profile.id,
      shard,
      entries: exampleBuckets.get(index) || {}
    })
  }
  console.log(`examples-index：${exampleIndexDir}（${EXAMPLE_INDEX_BUCKETS} 个哈希分桶）`)
  console.log(`manifest：${path.join(profileDir, 'manifest.json')}`)

  if (orphanWords.length || orphanExamples.length) {
    console.log(
      `提示：资产目录中有当前词典用不到的音频（words ${orphanWords.length}，examples ${orphanExamples.length}），不会删除。`
    )
  }

  if (run.failed > 0) process.exitCode = 1
}

main().catch(error => {
  console.error('[tts:assets]', (error as Error).message)
  process.exitCode = 1
})
