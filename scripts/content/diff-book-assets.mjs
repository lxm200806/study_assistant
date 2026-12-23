#!/usr/bin/env node
/**
 * 比较 runtime 词书词表与 assets 资源，生成可执行的缺失队列。
 *
 * 输入（默认）：
 * - server/data/build/english/exports/runtime-{words,phrases}.txt
 * - ../assets/audio/us-female/word-index.json
 * - ../assets/atlas/word-to-id.json 与 64/128/256/512 WebP
 * - ../all_words/manifest.jsonl.gz（优先 us_alysa，回退 us_aria 的原始美音）
 * - ../cidian/superwords/superwords.sqlite（可下载音频来源）
 *
 * 输出默认写入 server/data/build/english/exports/asset-diff/，不改动 assets。
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const projectRoot = path.resolve(repoRoot, '..')
const exportsDir = path.join(repoRoot, 'server', 'data', 'build', 'english', 'exports')
const outDir = path.join(exportsDir, 'asset-diff')
const assetsRoot = path.join(projectRoot, 'assets')
const rawAudioRoot = path.join(projectRoot, 'all_words')
const rawManifestPath = path.join(rawAudioRoot, 'manifest.jsonl.gz')
const superwordsPath = path.join(projectRoot, 'cidian', 'superwords', 'superwords.sqlite')
const atlasRoot = path.join(assetsRoot, 'atlas')
const atlasIndexPath = path.join(atlasRoot, 'word-to-id.json')
const audioIndexPath = path.join(assetsRoot, 'audio', 'us-female', 'word-index.json')
const ATLAS_SIZES = [64, 128, 256, 512]

function readLines(file) {
  if (!fs.existsSync(file)) throw new Error(`缺少文件：${file}`)
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

function writeLines(file, values) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, [...new Set(values)].sort().join('\n') + (values.length ? '\n' : ''))
}

function normalizeAudioKey(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function normalizeAtlasKey(word) {
  return String(word ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function resolveAtlasId(word, map) {
  const lower = String(word).toLowerCase()
  const key = normalizeAtlasKey(word)
  const compact = key.replace(/-/g, '')
  return map[lower] || map[key] || map[compact] || null
}

function fileNonEmpty(file) {
  try {
    return fs.statSync(file).size > 0
  } catch {
    return false
  }
}

function loadRawAudioWords() {
  const ready = new Map()
  if (!fs.existsSync(rawManifestPath)) return ready
  const priority = { us_alysa: 2, us_aria: 1 }
  const text = gunzipSync(fs.readFileSync(rawManifestPath)).toString('utf8')
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const row = JSON.parse(line)
    const word = normalizeAudioKey(row.word)
    if (!word) continue
    const audio = row.word_audio || {}
    for (const voice of ['us_alysa', 'us_aria']) {
      const relative = audio[voice]
      if (!relative || !fileNonEmpty(path.join(rawAudioRoot, relative))) continue
      const previous = ready.get(word)
      if (!previous || priority[voice] > priority[previous.voice]) {
        ready.set(word, { voice, file: relative })
      }
      break
    }
  }
  return ready
}

function loadSuperwordsAudioWords() {
  const available = new Set()
  if (!fs.existsSync(superwordsPath)) return available
  const db = new DatabaseSync(superwordsPath, { readOnly: true })
  try {
    const rows = db.prepare(
      "SELECT word, audio_file_name FROM words WHERE audio_file_name IS NOT NULL AND TRIM(audio_file_name) != ''"
    ).all()
    for (const row of rows) {
      const raw = String(row.audio_file_name || '').trim()
      if (!raw || raw === 'null' || raw === '{}') continue
      const word = normalizeAudioKey(row.word)
      if (word) available.add(word)
    }
  } finally {
    db.close()
  }
  return available
}

function main() {
  for (const required of [audioIndexPath, atlasIndexPath]) {
    if (!fs.existsSync(required)) throw new Error(`缺少资源索引：${required}`)
  }

  const words = readLines(path.join(exportsDir, 'runtime-words.txt'))
  const phrases = readLines(path.join(exportsDir, 'runtime-phrases.txt'))
  const audioIndex = JSON.parse(fs.readFileSync(audioIndexPath, 'utf8'))
  const audioWords = audioIndex.words || {}
  const rawAudioWords = loadRawAudioWords()
  const downloadableAudioWords = loadSuperwordsAudioWords()

  const audioMissingWords = []
  const audioMissingPhrases = []
  const voiceConvertQueue = []
  const downloadQueue = []
  const ttsQueue = []
  for (const [kind, list] of [['word', words], ['phrase', phrases]]) {
    for (const raw of list) {
      const term = normalizeAudioKey(raw)
      const relative = audioWords[term] || audioWords[raw]
      if (relative && fileNonEmpty(path.join(assetsRoot, 'audio', 'us-female', relative))) continue
      if (kind === 'word') audioMissingWords.push(term)
      else audioMissingPhrases.push(term)
      if (rawAudioWords.has(term)) voiceConvertQueue.push(term)
      else if (downloadableAudioWords.has(term)) downloadQueue.push(term)
      else ttsQueue.push(term)
    }
  }

  const atlasMap = JSON.parse(fs.readFileSync(atlasIndexPath, 'utf8'))
  const atlasExists = id => ATLAS_SIZES.every(size => fileNonEmpty(path.join(atlasRoot, String(size), `${id}.webp`)))
  const imageMissingWords = []
  const imageMissingPhrases = []
  let imagePresentWords = 0
  let imagePresentPhrases = 0
  for (const [kind, list] of [['word', words], ['phrase', phrases]]) {
    for (const term of list) {
      const id = resolveAtlasId(term, atlasMap)
      const present = Boolean(id && atlasExists(id))
      if (kind === 'word') {
        if (present) imagePresentWords += 1
        else imageMissingWords.push(term)
      } else {
        if (present) imagePresentPhrases += 1
        else imageMissingPhrases.push(term)
      }
    }
  }

  fs.mkdirSync(outDir, { recursive: true })
  writeLines(path.join(outDir, 'audio-missing-words.txt'), audioMissingWords)
  writeLines(path.join(outDir, 'audio-missing-phrases.txt'), audioMissingPhrases)
  writeLines(path.join(outDir, 'audio-voice-convert.txt'), voiceConvertQueue)
  writeLines(path.join(outDir, 'audio-download.txt'), downloadQueue)
  writeLines(path.join(outDir, 'audio-tts.txt'), ttsQueue)
  writeLines(path.join(outDir, 'image-missing-words.txt'), imageMissingWords)
  writeLines(path.join(outDir, 'image-missing-phrases.txt'), imageMissingPhrases)
  writeLines(path.join(outDir, 'image-missing-all.txt'), [...imageMissingWords, ...imageMissingPhrases])
  const voiceSourceRows = [...new Set(voiceConvertQueue)].sort().map(term => ({
    term,
    ...rawAudioWords.get(term)
  }))
  fs.writeFileSync(
    path.join(outDir, 'audio-voice-convert-sources.jsonl'),
    voiceSourceRows.map(row => JSON.stringify(row)).join('\n') + (voiceSourceRows.length ? '\n' : '')
  )

  const summary = {
    generatedAt: new Date().toISOString(),
    inputs: {
      exportsDir,
      assetsRoot,
      audioIndex: audioIndexPath,
      rawAudioManifest: rawManifestPath,
      atlasIndex: atlasIndexPath
    },
    audio: {
      target: { words: words.length, phrases: phrases.length, total: words.length + phrases.length },
      present: {
        words: words.length - audioMissingWords.length,
        phrases: phrases.length - audioMissingPhrases.length
      },
      missing: {
        words: audioMissingWords.length,
        phrases: audioMissingPhrases.length,
        total: audioMissingWords.length + audioMissingPhrases.length
      },
      queues: {
        voiceConvert: voiceConvertQueue.length,
        download: downloadQueue.length,
        tts: ttsQueue.length
      }
    },
    image: {
      target: { words: words.length, phrases: phrases.length, total: words.length + phrases.length },
      present: { words: imagePresentWords, phrases: imagePresentPhrases },
      missing: {
        words: imageMissingWords.length,
        phrases: imageMissingPhrases.length,
        total: imageMissingWords.length + imageMissingPhrases.length
      }
    },
    video: {
      supported: false,
      note: '当前 assets 只有 audio 与 atlas，没有视频资源目录或发布契约。'
    }
  }
  fs.writeFileSync(path.join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`)

  console.log(JSON.stringify(summary, null, 2))
  console.log(`\n差异输出：${outDir}`)
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
