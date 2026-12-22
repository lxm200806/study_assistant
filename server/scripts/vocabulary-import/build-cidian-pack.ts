import fs from 'fs'
import path from 'path'
import {
  ENGLISH_BUILD,
  ENGLISH_RUNTIME,
  ENGLISH_SENSES_BUILD,
  ENGLISH_SENSES_RUNTIME,
  ENGLISH_SYLLABLES_BUILD,
  ENGLISH_SYLLABLES_RUNTIME
} from '../../src/data/paths'
import { bookTestUnitsSourcePath, listBookSourceFiles } from '../../src/data/vocabulary/book-layout'
import {
  clearSyllableCache,
  loadSourceSyllables,
  syllableShardKey
} from '../../src/data/vocabulary/syllables'
import {
  clearSensesCache,
  listShardFiles,
  loadSourceSenses,
  saveRuntimeShards,
  senseShardKey,
  type GlobalSense
} from '../../src/data/vocabulary/senses'

/**
 * 从 build/english 的完整词典、词书源和注册表生成运行时英文数据。
 *
 * 运行时词典只保留词书和强异义项注册表实际引用的词条；heteronyms、proper-nouns、
 * ATTRIBUTION 也从 build 同步到 runtime。runtime 下不应手工修改。
 */
function collectReferencedWords(): Set<string> {
  const words = new Set<string>()

  const addRef = (raw: unknown): void => {
    const word = String(raw || '').split('#')[0].trim().toLowerCase()
    if (word) words.add(word)
  }

  for (const source of listBookSourceFiles()) {
    const book = JSON.parse(fs.readFileSync(source.filePath, 'utf-8')) as {
      units?: Array<{ words?: unknown[] }>
    }
    for (const unit of book.units || []) {
      for (const word of unit.words || []) addRef(word)
    }
  }

  const testFile = bookTestUnitsSourcePath('zhiyu-a1')
  if (fs.existsSync(testFile)) {
    const raw = JSON.parse(fs.readFileSync(testFile, 'utf-8')) as { units?: Array<{ words?: unknown[] }> }
    for (const unit of raw.units || []) {
      for (const word of unit.words || []) addRef(word)
    }
  }

  const heteronymsPath = path.join(ENGLISH_BUILD, 'heteronyms.json')
  if (fs.existsSync(heteronymsPath)) {
    const raw = JSON.parse(fs.readFileSync(heteronymsPath, 'utf-8')) as Record<string, unknown>
    for (const key of Object.keys(raw)) addRef(key)
  }

  return words
}

function syncRuntimeCompanions(): void {
  for (const name of ['heteronyms.json', 'proper-nouns.json', 'ATTRIBUTION.md']) {
    const source = path.join(ENGLISH_BUILD, name)
    const target = path.join(ENGLISH_RUNTIME, name)
    if (!fs.existsSync(source)) throw new Error('缺少英文源文件: ' + source)
    fs.copyFileSync(source, target)
  }
}

const RUNTIME_SENSES_README = `# 英文运行时词典发布包

本目录由 \`cd server && npm run cidian:build\` 自动生成，禁止手工修改。
完整词典源在 \`server/data/build/english/senses/\`，按 words / phrases / letters 分类维护。

- 只包含词书维护源与 heteronyms 实际引用的词条。
- 运行时保持按首字母的扁平分片，词义读取仍是 O(1) 查表。
- 词性写法归一，\`kind\` 在读取时由拼写规则计算，不存盘。
- 服务端通过 \`loadGlobalSenses()\` / \`lookupSense()\` / \`loadSenseHeads()\` 读取本目录。
- 修改源词典、词书源或引用关系后，运行 \`npm run english:build\` 重建。
`

function writeRuntimeSensesReadme(): void {
  fs.writeFileSync(path.join(ENGLISH_SENSES_RUNTIME, 'README.md'), RUNTIME_SENSES_README)
}

function syncRuntimePhonics(): void {
  const sourceDir = path.join(ENGLISH_SENSES_BUILD, 'phonics')
  const targetDir = path.join(ENGLISH_RUNTIME, 'phonics')
  const phonemesFile = path.join(sourceDir, 'phonemes.json')
  const combinationsFile = path.join(sourceDir, 'letter-combinations.json')
  if (!fs.existsSync(phonemesFile) || !fs.existsSync(combinationsFile)) {
    throw new Error('缺少自然拼读源文件: ' + sourceDir)
  }
  const phonemes = JSON.parse(fs.readFileSync(phonemesFile, 'utf-8')) as Record<string, unknown>
  const combinations = JSON.parse(fs.readFileSync(combinationsFile, 'utf-8')) as Record<string, unknown>
  fs.rmSync(targetDir, { recursive: true, force: true })
  fs.mkdirSync(targetDir, { recursive: true })
  for (const name of ['phonemes.json', 'letter-combinations.json']) {
    fs.copyFileSync(path.join(sourceDir, name), path.join(targetDir, name))
  }
  fs.writeFileSync(
    path.join(targetDir, 'README.md'),
    '# 英文自然拼读运行时数据\n\n' +
      '本目录由 `cd server && npm run cidian:build` 自动生成，禁止手工修改。\n' +
      '源文件在 `server/data/build/english/senses/phonics/`。\n\n' +
      '- `phonemes.json`：全部音素/发音单元及音频路径、字母组合、示例词。\n' +
      '- `letter-combinations.json`：全部字母组合及对应音素、音频路径、示例词。\n' +
      '- `manifest.json`：条目数量和生成信息。\n'
  )
  fs.writeFileSync(
    path.join(targetDir, 'manifest.json'),
    `${JSON.stringify(
      {
        schema: 1,
        generatedBy: 'npm run cidian:build',
        phonemeCount: Object.keys(phonemes).length,
        letterCombinationCount: Object.keys(combinations).length,
        files: ['phonemes.json', 'letter-combinations.json']
      },
      null,
      2
    )}\n`
  )
}

function syncRuntimeSyllables(): { words: number; phrases: number; files: number } {
  const sourceDir = ENGLISH_SYLLABLES_BUILD
  if (!fs.existsSync(sourceDir)) throw new Error('缺少音节维护源: ' + sourceDir)
  const entries = loadSourceSyllables(sourceDir)
  const groups = new Map<string, Map<string, { syllables: string; phonetic: string }>>()
  let wordCount = 0
  let phraseCount = 0
  for (const entry of entries.values()) {
    if (/\s/.test(entry.word)) phraseCount += 1
    else wordCount += 1
    const shard = syllableShardKey(entry.word)
    let group = groups.get(shard)
    if (!group) {
      group = new Map()
      groups.set(shard, group)
    }
    group.set(entry.word, { syllables: entry.syllables, phonetic: entry.phonetic })
  }
  const targetDir = ENGLISH_SYLLABLES_RUNTIME
  fs.rmSync(targetDir, { recursive: true, force: true })
  fs.mkdirSync(targetDir, { recursive: true })
  for (const shard of [...groups.keys()].sort()) {
    const rows = [...groups.get(shard)!.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    fs.writeFileSync(
      path.join(targetDir, `${shard}.json`),
      `${JSON.stringify(Object.fromEntries(rows))}\n`
    )
  }
  fs.writeFileSync(
    path.join(targetDir, 'manifest.json'),
    `${JSON.stringify(
      {
        schema: 1,
        generatedBy: 'npm run cidian:build',
        wordCount,
        phraseCount,
        shardCount: groups.size
      },
      null,
      2
    )}\n`
  )
  fs.writeFileSync(
    path.join(targetDir, 'README.md'),
    '# 英语音节运行时数据\n\n' +
      '本目录由 `cd server && npm run cidian:build` 自动生成，禁止手工修改。\n' +
      '人工维护源在 `server/data/build/english/syllables/{words,phrases}/`，每行：词条<TAB>音节拆分<TAB>音标。\n' +
      '服务端的 `lookupWordEnrichment()` 会优先读取这里覆盖音节。\n'
  )
  clearSyllableCache()
  return { words: wordCount, phrases: phraseCount, files: groups.size }
}

function dirStats(dir: string): { files: number; bytes: number } {
  if (!fs.existsSync(dir)) return { files: 0, bytes: 0 }
  const shardFiles = listShardFiles(dir)
  let bytes = 0
  for (const file of shardFiles) bytes += fs.statSync(file).size
  return { files: shardFiles.length, bytes }
}

function main(): void {
  const wanted = collectReferencedWords()
  const source = loadSourceSenses()
  const sourceCount = Object.keys(source).length
  console.log('引用词:', wanted.size, '源词典:', sourceCount)
  if (!sourceCount) throw new Error('源词典为空或不存在: ' + ENGLISH_SENSES_BUILD)

  const missing: string[] = []
  const buckets: Record<string, Record<string, GlobalSense>> = {}
  let kept = 0
  for (const [word, entry] of Object.entries(source)) {
    if (!wanted.has(word)) continue
    const shard = senseShardKey(word)
    if (!buckets[shard]) buckets[shard] = {}
    buckets[shard][word] = entry
    kept += 1
  }
  for (const word of wanted) {
    if (!source[word]) missing.push(word)
  }

  if (missing.length) {
    console.error('发布失败：缺少引用词', missing.length, '个')
    for (const word of missing.slice(0, 20)) console.error('  ', word)
    process.exitCode = 1
    return
  }

  const staleShards = fs.existsSync(ENGLISH_SENSES_RUNTIME)
    ? fs.readdirSync(ENGLISH_SENSES_RUNTIME).filter(name => /^[a-z_]\.json$/i.test(name))
    : []
  saveRuntimeShards(buckets)
  const produced = new Set(Object.keys(buckets))
  for (const file of staleShards) {
    if (!produced.has(file.replace(/\.json$/i, ''))) {
      fs.rmSync(path.join(ENGLISH_SENSES_RUNTIME, file))
    }
  }
  clearSensesCache()
  syncRuntimeCompanions()
  writeRuntimeSensesReadme()
  syncRuntimePhonics()
  const syllableStats = syncRuntimeSyllables()

  const src = dirStats(ENGLISH_SENSES_BUILD)
  const out = dirStats(ENGLISH_SENSES_RUNTIME)
  console.log(
    '源词典:',
    src.files + ' 片 / ' + (src.bytes / 1048576).toFixed(1) + 'MB',
    ENGLISH_SENSES_BUILD
  )
  console.log(
    '发布包:',
    out.files + ' 片 / ' + (out.bytes / 1048576).toFixed(1) + 'MB',
    ENGLISH_SENSES_RUNTIME
  )
  console.log('发布完成:', kept, '/', sourceCount, '条')
  console.log(
    '音节拆分:',
    syllableStats.words + ' 词 /',
    syllableStats.phrases + ' 词组 /',
    syllableStats.files + ' 片'
  )
}

main()
