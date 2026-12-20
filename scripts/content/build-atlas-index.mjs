#!/usr/bin/env node
/**
 * 词光图鉴索引生成器。
 *
 * 扫描 assets/atlas/<size>/*.webp，生成 word-to-id.json：
 * - 文件名即 id（下划线形式，如 a_box_of）
 * - 为每个 id 生成连字符键（a-box-of）与紧凑键（aboxof），
 *   与 src/utils/wordAtlas.ts 的 normalizeAtlasKey 对齐
 * - 精确 id 优先：先写连字符键，再补紧凑键，冲突时保留先写入的值
 *
 * 用法：node scripts/content/build-atlas-index.mjs [--size 512]
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const atlasRoot = path.join(repoRoot, 'assets', 'atlas')
const SIZES = [64, 128, 256, 512]
const INDEX_NAME = 'word-to-id.json'

function parseArgs(argv) {
  const options = { canonicalSize: 512 }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--size' && argv[i + 1] != null) {
      const size = Number(argv[i + 1])
      if (SIZES.includes(size)) options.canonicalSize = size
      i += 1
    }
  }
  return options
}

function listIds(size) {
  const dir = path.join(atlasRoot, String(size))
  if (!fs.existsSync(dir)) return null
  return new Set(
    fs
      .readdirSync(dir)
      .filter(name => name.toLowerCase().endsWith('.webp'))
      .map(name => name.slice(0, -'.webp'.length))
  )
}

function main() {
  const { canonicalSize } = parseArgs(process.argv.slice(2))
  const canonical = listIds(canonicalSize)
  if (canonical == null) {
    console.error(`[atlas-index] 缺少 ${canonicalSize} 档目录：${path.join(atlasRoot, String(canonicalSize))}`)
    process.exit(1)
  }
  if (canonical.size === 0) {
    console.error(`[atlas-index] ${canonicalSize} 档目录为空`)
    process.exit(1)
  }

  let failed = false
  for (const size of SIZES) {
    if (size === canonicalSize) continue
    const set = listIds(size)
    if (set == null) {
      console.warn(`[atlas-index] 跳过缺失的 ${size} 档`)
      continue
    }
    const missing = [...canonical].filter(id => !set.has(id))
    const extra = [...set].filter(id => !canonical.has(id))
    if (missing.length > 0 || extra.length > 0) {
      failed = true
      console.warn(
        `[atlas-index] ${size} 档与 ${canonicalSize} 档不一致：缺 ${missing.length}，多 ${extra.length}` +
          (missing.length > 0 ? `，例如 ${missing.slice(0, 5).join(', ')}` : '') +
          (extra.length > 0 ? `，例如 ${extra.slice(0, 5).join(', ')}` : '')
      )
    }
  }
  if (failed) {
    console.error('[atlas-index] 各档文件集合不一致，请先补齐后再生成索引')
    process.exit(1)
  }

  const ids = [...canonical].sort()
  const map = new Map()

  // 第一轮：连字符键（规范化后的单词形态）
  for (const id of ids) {
    const key = id.replace(/_/g, '-').toLowerCase()
    if (key.length > 0 && !map.has(key)) map.set(key, id)
  }
  // 第二轮：紧凑键（去掉所有分隔符），已有键不覆盖
  for (const id of ids) {
    const key = id.replace(/_/g, '').toLowerCase()
    if (key.length > 0 && !map.has(key)) map.set(key, id)
  }

  // 第三轮：强异义项的专属图片别名（word#senseKey → atlas id）。
  // 客户端先查 alias，再回退拼写图；来源是 heteronyms.json 的 atlasId。
  const registryPath = path.join(repoRoot, 'server', 'data', 'vocabulary', 'heteronyms.json')
  let senseAliasCount = 0
  if (fs.existsSync(registryPath)) {
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
    for (const sense of Object.values(registry)) {
      const word = typeof sense?.word === 'string' ? sense.word.trim().toLowerCase() : ''
      const senseKey = typeof sense?.senseKey === 'string' ? sense.senseKey.trim().toLowerCase() : ''
      const atlasId = typeof sense?.atlasId === 'string' ? sense.atlasId.trim() : ''
      if (!word || !senseKey || !atlasId) continue
      if (!canonical.has(atlasId)) {
        console.warn(`[atlas-index] 义项图片不存在：${word}#${senseKey} → ${atlasId}`)
        continue
      }
      const key = `${word}#${senseKey}`
      if (!map.has(key)) {
        map.set(key, atlasId)
        senseAliasCount += 1
      }
    }
  }

  const sorted = {}
  for (const key of [...map.keys()].sort()) sorted[key] = map.get(key)

  const target = path.join(atlasRoot, INDEX_NAME)
  fs.writeFileSync(target, `${JSON.stringify(sorted)}\n`, 'utf8')
  console.log(
    `[atlas-index] ${ids.length} 张图 → ${Object.keys(sorted).length} 个键（义项别名 ${senseAliasCount}），已写入 ${path.relative(repoRoot, target)}`
  )
  console.log(`[atlas-index] 尺寸档：${SIZES.join(' / ')}（基准 ${canonicalSize}）`)
}

main()
