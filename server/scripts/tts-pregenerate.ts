import 'dotenv/config'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../src/prisma/client'
import { listBuiltinArticles } from '../src/data/practice-articles'
import { getWordAudioPath } from '../src/services/tts.service'
import {
  getLocalBackend,
  getTtsProvider,
  localVoiceForAccent,
  synthesizeLocalAudio
} from '../src/services/tts-local'
import type { TtsAccent, TtsGender } from '../src/services/tts-accent'

type Source = 'words' | 'examples' | 'articles' | 'all'

interface Options {
  source: Source
  bookCode?: string
  accents: TtsAccent[]
  genders: TtsGender[]
  outDir: string
  limit?: number
  dryRun: boolean
  force: boolean
}

const USAGE = `
本地 TTS 批量生成（需要 TTS_PROVIDER=local 且 sidecar 已启动）

用法：
  npm run tts:pregenerate -- [options]

选项：
  --source words|examples|articles|all  默认 all
  --book <code>                        只处理指定词书（例句/短文也按词书过滤内置内容）
  --accent us|uk|both                  默认 us
  --gender female|male|both            默认 female
  --out <dir>                          例句/短文导出目录，默认 server/data/tts-export
  --limit <n>                          最多处理 n 条（所有来源合计，便于试跑）
  --dry-run                            只统计，不调用 sidecar、不写文件
  --force                              覆盖已存在的缓存/导出文件
  --help                               显示帮助

说明：
  - words 直接预热现有 /api/tts 缓存（server/data/tts-cache）。
  - examples/articles 导出 MP3 到 --out，并写 manifest.jsonl。
`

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
    source: 'all',
    accents: ['us'],
    genders: ['female'],
    outDir: path.join(__dirname, '..', 'data', 'tts-export'),
    dryRun: false,
    force: false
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

    const name = arg.split('=')[0]
    if (name === '--source') {
      const { value, next } = optionValue(argv, index)
      index = next
      if (!['words', 'examples', 'articles', 'all'].includes(value)) {
        throw new Error(`未知 --source：${value}`)
      }
      options.source = value as Source
    } else if (name === '--book') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.bookCode = value.trim()
    } else if (name === '--accent') {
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
    } else if (name === '--out') {
      const { value, next } = optionValue(argv, index)
      index = next
      options.outDir = path.resolve(value)
    } else if (name === '--limit') {
      const { value, next } = optionValue(argv, index)
      index = next
      const limit = Number(value)
      if (!Number.isInteger(limit) || limit <= 0) throw new Error(`非法 --limit：${value}`)
      options.limit = limit
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  return options
}

function wants(options: Options, source: 'words' | 'examples' | 'articles'): boolean {
  return options.source === 'all' || options.source === source
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  if (getTtsProvider() !== 'local') {
    throw new Error('需要 TTS_PROVIDER=local；批量生成不会走 edge/有道/HaiCi')
  }
  const backend = getLocalBackend()

  const book = options.bookCode
    ? await prisma.book.findUnique({ where: { code: options.bookCode }, select: { code: true } })
    : null
  if (options.bookCode && !book) {
    throw new Error(`词书不存在：${options.bookCode}`)
  }

  const needsWords = wants(options, 'words') || wants(options, 'examples')
  const rows = needsWords
    ? await prisma.bookVocabulary.findMany({
        where: options.bookCode ? { book: { code: options.bookCode } } : undefined,
        select: {
          exampleSentences: true,
          word: { select: { word: true, exampleSentence: true } }
        }
      })
    : []

  const words = new Map<string, string>()
  for (const row of rows) {
    const word = row.word?.word?.trim()
    if (word) words.set(word.toLowerCase(), word)
  }

  const examples = new Map<string, string>()
  for (const row of rows) {
    for (const sentence of row.exampleSentences || []) {
      const text = sentence?.trim()
      if (text) examples.set(text.toLowerCase(), text)
    }
    const sentence = row.word?.exampleSentence?.trim()
    if (sentence) examples.set(sentence.toLowerCase(), sentence)
  }

  let articles: { source: string; text: string }[] = []
  if (wants(options, 'articles')) {
    const builtin = listBuiltinArticles(
      options.bookCode ? { bookCode: options.bookCode } : undefined
    )
      .filter(article => article.body?.trim())
      .map(article => ({
        source: `builtin:${article.key}`,
        text: article.body.trim()
      }))

    const dbArticles = options.bookCode
      ? []
      : (
          await prisma.practiceArticle.findMany({
            select: { id: true, title: true, body: true }
          })
        )
          .filter(article => article.body?.trim())
          .map(article => ({
            source: `article:${article.id}:${article.title || ''}`,
            text: article.body.trim()
          }))

    const cards = options.bookCode
      ? []
      : (
          await prisma.articleSentenceCard.findMany({
            select: { articleKey: true, sentenceIndex: true, text: true }
          })
        )
          .filter(card => card.text?.trim())
          .map(card => ({
            source: `card:${card.articleKey}:${card.sentenceIndex}`,
            text: card.text.trim()
          }))

    const seen = new Set<string>()
    articles = [...builtin, ...dbArticles, ...cards].filter(item => {
      const key = item.text.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  const plannedWords = words.size * options.accents.length * options.genders.length
  console.log(
    [
      `provider=local backend=${backend}`,
      `accent=${options.accents.join(',')} gender=${options.genders.join(',')}`,
      `words=${words.size} (${plannedWords} variants)`,
      `examples=${examples.size}`,
      `articles=${articles.length}`,
      options.dryRun ? 'mode=dry-run' : `out=${options.outDir}`
    ].join(' | ')
  )

  let processed = 0
  let written = 0
  let skipped = 0
  let failed = 0

  const underLimit = () =>
    options.limit === undefined || processed < options.limit

  const exportDir = options.outDir
  const manifestPath = path.join(exportDir, 'manifest.jsonl')
  if (!options.dryRun) {
    await fs.promises.mkdir(exportDir, { recursive: true })
    if (options.force) {
      await fs.promises.rm(manifestPath, { force: true })
    }
  }
  const manifest = options.dryRun
    ? null
    : fs.createWriteStream(manifestPath, { flags: 'a' })

  async function exportVariant(
    source: string,
    text: string,
    accent: TtsAccent,
    gender: TtsGender
  ): Promise<void> {
    if (!underLimit()) return
    processed += 1
    const voice = localVoiceForAccent(accent, gender)
    const digest = sha256(`${voice}\n${text}`)
    const filename = `${digest.slice(0, 16)}.mp3`
    const filePath = path.join(exportDir, filename)

    if (options.dryRun) {
      written += 1
      if (processed % 100 === 0) console.log(`[dry-run] ${processed} items`)
      return
    }

    try {
      if (fs.existsSync(filePath) && !options.force) {
        skipped += 1
      } else {
        const buffer = await synthesizeLocalAudio(text, voice)
        await fs.promises.writeFile(filePath, buffer)
        written += 1
      }
      manifest?.write(
        `${JSON.stringify({
          source,
          text,
          voice,
          accent,
          gender,
          backend,
          file: filename,
          sha256: digest
        })}\n`
      )
      if (processed % 20 === 0) {
        console.log(`[export] ${processed} processed, written=${written}`)
      }
    } catch (error) {
      failed += 1
      console.error(`[export] failed ${source} (${accent}/${gender}): ${(error as Error).message}`)
    }
  }

  async function exportText(source: string, text: string): Promise<void> {
    for (const accent of options.accents) {
      for (const gender of options.genders) {
        await exportVariant(source, text, accent, gender)
        if (!underLimit()) return
      }
    }
  }

  if (wants(options, 'words')) {
    outer: for (const accent of options.accents) {
      for (const gender of options.genders) {
        for (const word of words.values()) {
          if (!underLimit()) break outer
          processed += 1
          if (options.dryRun) {
            written += 1
            continue
          }
          try {
            await getWordAudioPath(word, accent, gender, { force: options.force })
            written += 1
          } catch (error) {
            failed += 1
            console.error(
              `[words] failed ${word} (${accent}/${gender}): ${(error as Error).message}`
            )
          }
          if (processed % 50 === 0) {
            console.log(`[words] ${processed} processed, written=${written}`)
          }
        }
      }
    }
  }

  if (wants(options, 'examples')) {
    for (const text of examples.values()) {
      await exportText('example', text)
      if (!underLimit()) break
    }
  }

  if (wants(options, 'articles')) {
    for (const article of articles) {
      await exportText(article.source, article.text)
      if (!underLimit()) break
    }
  }

  await new Promise<void>((resolve, reject) => {
    if (!manifest) return resolve()
    manifest.end((error?: Error | null) => (error ? reject(error) : resolve()))
  })

  console.log(
    `完成：processed=${processed} written=${written} skipped=${skipped} failed=${failed}` +
      (options.dryRun ? ' (dry-run，未生成文件)' : ` manifest=${manifestPath}`)
  )
  if (failed > 0) process.exitCode = 1
}

main()
  .catch(error => {
    console.error('[tts:pregenerate]', (error as Error).message)
    console.error(USAGE.trim())
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
