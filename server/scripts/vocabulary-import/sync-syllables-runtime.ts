import fs from 'fs'
import path from 'path'
import { ENGLISH_SYLLABLES_BUILD, ENGLISH_SYLLABLES_RUNTIME } from '../../src/data/paths'
import {
  clearSyllableCache,
  loadSourceSyllables,
  syllableShardKey
} from '../../src/data/vocabulary/syllables'

/**
 * 只同步音节运行时数据——与 build-cidian-pack.ts 的 syncRuntimeSyllables 步骤等价。
 * 人工维护 build/english/syllables/{words,phrases}/ 之后，无需跑整次词典构建
 * （cidian:build 还会重建 senses/phonics/companions）即可再生 runtime/english/syllables/。
 *
 * 用法：node ./node_modules/ts-node/dist/bin.js --transpile-only scripts/vocabulary-import/sync-syllables-runtime.ts
 */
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

const stats = syncRuntimeSyllables()
console.log(`音节运行时同步完成: ${stats.words} 词 / ${stats.phrases} 词组 / ${stats.files} 片`)