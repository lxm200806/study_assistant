import fs from 'node:fs'
import path from 'node:path'
import prisma from '../prisma/client'
import { ENGLISH_BOOKS_RUNTIME, ENGLISH_RUNTIME } from '../data/paths'
import {
  audioAssetRoot,
  audioAssetsEnabled,
  audioProfileDir,
  audioV1Root,
  listAudioProfiles
} from './audio-assets'

function statFile(file: string) {
  try {
    const stat = fs.statSync(file)
    return {
      exists: true,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString()
    }
  } catch {
    return { exists: false, sizeBytes: 0, updatedAt: null as string | null }
  }
}

function statDir(dir: string) {
  try {
    const stat = fs.statSync(dir)
    if (!stat.isDirectory()) return { exists: false, fileCount: 0, updatedAt: null as string | null }
    return {
      exists: true,
      fileCount: fs.readdirSync(dir).length,
      updatedAt: stat.mtime.toISOString()
    }
  } catch {
    return { exists: false, fileCount: 0, updatedAt: null as string | null }
  }
}

export function getAudioAssetsStatus() {
  const profiles = listAudioProfiles().map(profile => {
    const dir = audioProfileDir(profile)
    return {
      id: profile.id,
      label: profile.label,
      backend: profile.backend,
      accent: profile.accent,
      gender: profile.gender,
      voice: profile.voice,
      directory: dir,
      wordIndex: statFile(path.join(dir, 'word-index.json')),
      examplesDir: statDir(path.join(dir, 'examples-index'))
    }
  })
  return {
    enabled: audioAssetsEnabled(),
    assetDir: audioAssetRoot(),
    assetDirExists: statDir(audioAssetRoot()).exists,
    v1Dir: audioV1Root(),
    v1DirExists: statDir(audioV1Root()).exists,
    profiles
  }
}

export async function listContentBooks() {
  const rows = await prisma.book.findMany({
    orderBy: { code: 'asc' },
    include: { _count: { select: { vocabulary: true } } }
  })
  const manifest = statFile(path.join(ENGLISH_BOOKS_RUNTIME, 'manifest.json'))
  const sensesDir = statDir(path.join(ENGLISH_RUNTIME, 'senses'))
  return {
    runtime: {
      booksManifest: manifest,
      sensesShards: sensesDir
    },
    items: rows.map(row => ({
      id: row.id,
      code: row.code,
      name: row.name,
      level: row.level,
      isFree: row.isFree,
      wordCount: row.wordCount,
      syncedWordCount: row._count.vocabulary,
      vocabularyMismatch: row._count.vocabulary !== row.wordCount,
      contentHash: row.contentHash || '',
      createdAt: row.createdAt
    }))
  }
}

export async function getContentOverview() {
  const [bookRows, chineseGroups, resourceCount, publishedActiveCount] = await Promise.all([
    prisma.book.findMany({
      select: { id: true, wordCount: true, _count: { select: { vocabulary: true } } }
    }),
    prisma.chinesePublished.groupBy({
      by: ['status', 'kind'],
      _count: { _all: true }
    }),
    prisma.chineseResource.count(),
    prisma.chinesePublished.count({ where: { status: 'published', isActive: true } })
  ])
  const chineseStatus: Record<string, number> = {}
  const chineseByKind: Record<string, number> = {}
  for (const group of chineseGroups) {
    chineseStatus[group.status] = (chineseStatus[group.status] || 0) + group._count._all
    if (group.status === 'published') {
      chineseByKind[group.kind] = (chineseByKind[group.kind] || 0) + group._count._all
    }
  }
  const mismatchBooks = bookRows.filter(row => row._count.vocabulary !== row.wordCount).length
  return {
    generatedAt: new Date().toISOString(),
    books: {
      total: bookRows.length,
      vocabularyMismatch: mismatchBooks,
      runtimeManifest: statFile(path.join(ENGLISH_BOOKS_RUNTIME, 'manifest.json')),
      sensesShards: statDir(path.join(ENGLISH_RUNTIME, 'senses'))
    },
    chinese: {
      published: chineseStatus.published || 0,
      publishedActive: publishedActiveCount,
      drafts: chineseStatus.draft || 0,
      discarded: chineseStatus.discarded || 0,
      byKind: chineseByKind,
      resources: resourceCount
    },
    audio: getAudioAssetsStatus()
  }
}
