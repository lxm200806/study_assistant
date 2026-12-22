import fs from 'fs'
import path from 'path'
import {
  ENGLISH_BUILD,
  ENGLISH_RUNTIME,
  ENGLISH_SENSES_BUILD,
  ENGLISH_SENSES_RUNTIME
} from '../../src/data/paths'
import { bookTestUnitsSourcePath, listBookSourceFiles } from '../../src/data/vocabulary/book-layout'
import {
  clearSensesCache,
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
完整词典源在 \`server/data/build/english/senses/\`。

- 只包含词书维护源与 heteronyms 实际引用的词条。
- 生成时使用紧凑 JSON，\`kind\` 在读取时由拼写规则计算。
- 服务端通过 \`loadGlobalSenses()\` / \`lookupSense()\` / \`loadSenseHeads()\` 读取本目录。
- 修改源词典、词书源或引用关系后，运行 \`npm run english:build\` 重建。
`

function writeRuntimeSensesReadme(): void {
  fs.writeFileSync(path.join(ENGLISH_SENSES_RUNTIME, 'README.md'), RUNTIME_SENSES_README)
}

function dirStats(dir: string): { files: number; bytes: number } {
  if (!fs.existsSync(dir)) return { files: 0, bytes: 0 }
  let files = 0
  let bytes = 0
  for (const name of fs.readdirSync(dir).filter(item => /^[a-z_]\.json$/i.test(item))) {
    files += 1
    bytes += fs.statSync(path.join(dir, name)).size
  }
  return { files, bytes }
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
}

main()
