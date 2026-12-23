#!/usr/bin/env node
/**
 * 把新式 tts profile 目录中的单词/词组音频合并到 assets/audio/us-female。
 *
 * 只补目标 word-index 中不存在的条目；已有条目默认跳过。
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

function argValue(name, fallback = '') {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback
}

const profileDir = argValue('--profile-dir')
const targetDir = argValue('--target-dir', 'D:\\zhiyu\\zhiyuguanji\\assets\\audio\\us-female')
const dryRun = process.argv.includes('--dry-run')
if (!profileDir) {
  console.error('用法: node scripts/content/publish-audio-profile.mjs --profile-dir <dir> [--target-dir <dir>] [--dry-run]')
  process.exit(1)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`, 'utf8')
}

function normalize(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function targetRelativeFor(term) {
  return `word/${term.replace(/[\\/:*?"<>|]/g, '_')}.mp3`
}

function main() {
  const sourceIndexPath = path.join(profileDir, 'word-index.json')
  const targetIndexPath = path.join(targetDir, 'word-index.json')
  const targetManifestPath = path.join(targetDir, 'manifest.json')
  for (const file of [sourceIndexPath, targetIndexPath, targetManifestPath]) {
    if (!fs.existsSync(file)) throw new Error(`缺少文件: ${file}`)
  }

  const sourceIndex = readJson(sourceIndexPath)
  const targetIndex = readJson(targetIndexPath)
  const targetManifest = readJson(targetManifestPath)
  targetIndex.words ||= {}
  targetManifest.files ||= []
  targetManifest.counts ||= { done: 0, fail: 0, word: 0, split: 0 }

  let copied = 0
  let existing = 0
  let missing = 0
  for (const [rawTerm, sourceRelative] of Object.entries(sourceIndex.words || {})) {
    const term = normalize(rawTerm)
    if (!term) continue
    const currentRelative = targetIndex.words[term]
    if (currentRelative && fs.existsSync(path.join(targetDir, currentRelative))) {
      existing += 1
      continue
    }
    const sourceFile = path.join(profileDir, String(sourceRelative))
    if (!fs.existsSync(sourceFile)) {
      missing += 1
      continue
    }
    const targetRelative = targetRelativeFor(term)
    console.log(`${dryRun ? '[dry-run] ' : ''}${term} -> ${targetRelative}`)
    if (dryRun) continue
    const targetFile = path.join(targetDir, targetRelative)
    fs.mkdirSync(path.dirname(targetFile), { recursive: true })
    fs.copyFileSync(sourceFile, targetFile)
    targetIndex.words[term] = targetRelative
    const existingFile = targetManifest.files.find(item => (
      normalize(item.word) === term && item.kind === 'word'
    ))
    if (!existingFile) {
      targetManifest.files.push({ ok: true, word: term, kind: 'word', file: targetRelative, source: 'kokoro-profile' })
      targetManifest.counts.done = Number(targetManifest.counts.done || 0) + 1
      targetManifest.counts.word = Number(targetManifest.counts.word || 0) + 1
    } else {
      existingFile.file = targetRelative
      existingFile.ok = true
    }
    copied += 1
  }

  if (!dryRun && copied > 0) {
    writeJson(targetIndexPath, targetIndex)
    writeJson(targetManifestPath, targetManifest)
  }
  console.log(`copied=${copied} existing=${existing} missing=${missing} target=${targetDir}`)
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
