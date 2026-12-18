#!/usr/bin/env node
/**
 * 打包/发布预渲染音频资产库（assets/audio）。
 *
 * 默认只做本地发布包：tar.gz + sha256 + release.json，不改服务器。
 * 可选 --docker <container> 复制到容器的 /app/data/audio（compose 的 audio_assets 卷），
 * 或 --rsync <dest> 同步到宿主目录/远程目录。
 *
 * 目录是权威来源；发布前会对照 manifest.json 校验文件存在和字节数。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_ASSET_DIR = path.join(REPO_ROOT, 'assets', 'audio')
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'server', 'data', 'artifacts', 'english', 'audio-releases')
const REMOTE_DEST = /^[A-Za-z]:[\\/]/
/**
 * Git Bash's GNU tar treats "C:\..." as a remote host. Use Windows' bundled
 * bsdtar explicitly on win32; Unix uses the normal tar.
 */
const TAR_COMMAND = (() => {
  if (process.platform !== 'win32') return 'tar'
  const systemTar = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'tar.exe'
  )
  return fs.existsSync(systemTar) ? systemTar : 'tar'
})()

const USAGE = `
预渲染音频资产发布（assets/audio → 发布包 / 容器 / 目录）

用法：
  npm run publish:audio -- [options]

选项：
  --profile <id[,id]>   只发布指定音色包；默认发布 asset-dir 下所有带 manifest 的包
  --asset-dir <dir>     资产根目录，默认 assets/audio
  --out-dir <dir>       发布包输出目录，默认 server/data/artifacts/english/audio-releases
  --dry-run             只校验并打印计划，不写包、不复制
  --no-pack             不生成 tar.gz（配合 --docker/--rsync）
  --docker <container>  用 docker cp 复制到容器的 /app/data/audio
  --rsync <dest>        同步到本地目录或 user@host:/path
  --checksums           额外生成每个文件的 sha256 清单（大库较慢）
  --allow-orphans       目录里有 manifest 未收录的 mp3 时仍然打包（默认拒绝）
  --help                显示帮助

说明：
  - 发布前会对照 manifest.json 检查每个条目文件存在、字节数一致。
  - 目录里出现 manifest 未收录的 mp3（通常是生成任务未结束、manifest 过期）默认拒绝发布。
  - 允许部分发布（manifest 里 missing > 0），但会提示。
  - docker cp / rsync 都不会删除目标端已有文件；换音色包时注意旧文件残留。
`

function die(message) {
  console.error(`[publish:audio] ${message}`)
  process.exit(1)
}

function optionValue(argv, index, name) {
  const arg = argv[index]
  const eq = arg.indexOf('=')
  if (eq >= 0) return { value: arg.slice(eq + 1), next: index }
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) die(`缺少参数值：${name}`)
  return { value, next: index + 1 }
}

function parseArgs(argv) {
  const options = {
    profileIds: [],
    assetDir: DEFAULT_ASSET_DIR,
    outDir: DEFAULT_OUT_DIR,
    dryRun: false,
    noPack: false,
    checksums: false,
    allowOrphans: false,
    docker: '',
    rsync: ''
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
    if (arg === '--no-pack') {
      options.noPack = true
      continue
    }
    if (arg === '--checksums') {
      options.checksums = true
      continue
    }
    if (arg === '--allow-orphans') {
      options.allowOrphans = true
      continue
    }
    const name = arg.split('=')[0]
    if (name === '--profile') {
      const { value, next } = optionValue(argv, index, name)
      index = next
      options.profileIds.push(
        ...value
          .split(',')
          .map(item => item.trim())
          .filter(Boolean)
      )
    } else if (name === '--asset-dir') {
      const { value, next } = optionValue(argv, index, name)
      index = next
      options.assetDir = path.resolve(value)
    } else if (name === '--out-dir') {
      const { value, next } = optionValue(argv, index, name)
      index = next
      options.outDir = path.resolve(value)
    } else if (name === '--docker') {
      const { value, next } = optionValue(argv, index, name)
      index = next
      options.docker = value.trim()
    } else if (name === '--rsync') {
      const { value, next } = optionValue(argv, index, name)
      index = next
      options.rsync = value.trim()
    } else {
      die(`未知参数：${arg}`)
    }
  }

  if (options.noPack && !options.docker && !options.rsync) {
    die('--no-pack 需要配合 --docker 或 --rsync')
  }
  return options
}

function pad(value) {
  return String(value).padStart(2, '0')
}

function timestamp() {
  const d = new Date()
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  )
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`
}

function walkFiles(dir, prefix = '') {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...walkFiles(path.join(dir, entry.name), relative))
    } else if (entry.isFile()) {
      out.push(relative)
    }
  }
  return out
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

function run(command, args, { capture = false } = {}) {
  const result = spawnSync(command, args, {
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8'
  })
  if (result.error) {
    throw new Error(`执行失败：${command} ${args.join(' ')}（${result.error.message}）`)
  }
  if (result.status !== 0) {
    const detail = capture ? `\n${(result.stderr || '').trim()}` : ''
    throw new Error(`命令退出码 ${result.status}：${command} ${args.join(' ')}${detail}`)
  }
  return capture ? (result.stdout || '').trim() : ''
}

function resolveProfiles(assetDir, wantedIds) {
  if (!fs.existsSync(assetDir)) die(`资产目录不存在：${assetDir}`)

  const available = fs
    .readdirSync(assetDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(name => fs.existsSync(path.join(assetDir, name, 'manifest.json')))
    .sort()

  const ids = wantedIds.length ? wantedIds : available
  if (!ids.length) die(`没有找到带 manifest.json 的音色包：${assetDir}`)

  for (const id of ids) {
    if (!available.includes(id)) {
      die(`音色包不存在或缺少 manifest.json：${id}\n可用：${available.join(', ') || '(无)'}`)
    }
  }
  return ids
}

function validateProfile(assetDir, profileId, options) {
  const profileDir = path.join(assetDir, profileId)
  const manifestPath = path.join(profileDir, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    die(`读取 manifest 失败：${manifestPath}（${error.message}）`)
  }

  if (manifest.profile?.id && manifest.profile.id !== profileId) {
    die(`manifest profile=${manifest.profile.id} 与目录 ${profileId} 不一致`)
  }

  const expected = new Map()
  for (const [word, entry] of Object.entries(manifest.words || {})) {
    if (entry?.file) expected.set(entry.file, { bytes: entry.bytes, label: `word:${word}` })
  }
  for (const [hash, entry] of Object.entries(manifest.examples || {})) {
    if (entry?.file) expected.set(entry.file, { bytes: entry.bytes, label: `example:${hash}` })
  }

  const errors = []
  let totalBytes = 0
  for (const [relative, entry] of expected) {
    const filePath = path.join(profileDir, relative)
    let stat
    try {
      stat = fs.statSync(filePath)
    } catch {
      errors.push(`缺失：${relative}（${entry.label}）`)
      continue
    }
    if (!stat.isFile() || stat.size === 0) {
      errors.push(`空文件/非文件：${relative}`)
      continue
    }
    if (Number.isFinite(entry.bytes) && entry.bytes !== stat.size) {
      errors.push(`字节不一致：${relative} manifest=${entry.bytes} actual=${stat.size}`)
      continue
    }
    totalBytes += stat.size
  }

  const actualFiles = walkFiles(profileDir)
    .filter(file => file.toLowerCase().endsWith('.mp3'))
    .map(file => {
      let size = 0
      try {
        size = fs.statSync(path.join(profileDir, file)).size
      } catch {
        // A concurrent generator may have removed/replaced it; treat as zero.
      }
      return { file, size }
    })
  const orphans = actualFiles.filter(item => !expected.has(item.file))
  const actualBytes = actualFiles.reduce((sum, item) => sum + item.size, 0)

  if (errors.length) {
    console.error(`音色包 ${profileId} 校验失败：`)
    for (const item of errors.slice(0, 20)) console.error(`  - ${item}`)
    if (errors.length > 20) console.error(`  ... 还有 ${errors.length - 20} 条`)
    console.error('请等生成任务结束、manifest 完整后再发布。')
    process.exit(1)
  }

  if (orphans.length && !options.allowOrphans) {
    console.error(
      `音色包 ${profileId} 目录里有 ${orphans.length} 个 mp3 不在 manifest 中。\n` +
        '这通常是生成任务还没跑完（manifest 只在运行结束时重建）。\n' +
        '请等生成结束、manifest 更新后再发布；确需强制打包请加 --allow-orphans。'
    )
    for (const item of orphans.slice(0, 10)) console.error(`  - ${item.file}`)
    if (orphans.length > 10) console.error(`  ... 还有 ${orphans.length - 10} 个`)
    process.exit(1)
  }

  const words = manifest.counts?.words || {}
  const examples = manifest.counts?.examples || {}
  const partial =
    (Number(words.missing) || 0) > 0 || (Number(examples.missing) || 0) > 0

  return {
    profileId,
    profileDir,
    manifest,
    manifestFiles: expected.size,
    manifestBytes: totalBytes,
    fileCount: actualFiles.length,
    totalBytes: actualBytes,
    orphans,
    partial,
    words,
    examples
  }
}

function printSummary(result) {
  const {
    profileId,
    words,
    examples,
    fileCount,
    totalBytes,
    manifestFiles,
    orphans,
    partial
  } = result
  console.log(
    `  ${profileId}: words ${words.present ?? '?'}/${words.total ?? '?'}, ` +
      `examples ${examples.present ?? '?'}/${examples.total ?? '?'}, ` +
      `files ${fileCount} (manifest ${manifestFiles}), ${formatBytes(totalBytes)}`
  )
  if (partial) {
    console.log(
      `    提示：这是部分资产（words 缺 ${words.missing ?? '?'}，examples 缺 ${
        examples.missing ?? '?'
      }）。`
    )
  }
  if (orphans.length) {
    console.log(
      `    警告：有 ${orphans.length} 个 mp3 不在 manifest 中（--allow-orphans 已放行，会一起打包）。`
    )
  }
}

async function buildPack(options, results) {
  const stamp = timestamp()
  const single = results.length === 1 ? results[0].profileId : 'audio-assets'
  const tarName = `${single}-${stamp}.tar.gz`
  const tarPath = path.join(options.outDir, tarName)
  const profilesJson = path.join(options.assetDir, 'profiles.json')

  const tarArgs = [
    '-czf',
    tarPath,
    '-C',
    options.assetDir,
    ...(fs.existsSync(profilesJson) ? ['profiles.json'] : []),
    ...results.map(item => item.profileId)
  ]

  if (options.dryRun) {
    console.log(`\n[dry-run] 将生成：${tarPath}`)
    console.log(`[dry-run] ${TAR_COMMAND} ${tarArgs.join(' ')}`)
    return null
  }

  fs.mkdirSync(options.outDir, { recursive: true })
  console.log(`\n打包：${tarPath}`)
  run(TAR_COMMAND, tarArgs)

  const tarBytes = fs.statSync(tarPath).size
  const tarSha = await sha256File(tarPath)
  fs.writeFileSync(`${tarPath}.sha256`, `${tarSha}  ${tarName}\n`)

  const release = {
    version: 1,
    createdAt: new Date().toISOString(),
    tar: tarName,
    tarBytes,
    sha256: tarSha,
    profiles: results.map(item => ({
      id: item.profileId,
      words: item.words,
      examples: item.examples,
      manifestFiles: item.manifestFiles,
      files: item.fileCount,
      bytes: item.totalBytes,
      orphans: item.orphans.length,
      partial: item.partial
    }))
  }
  const releasePath = tarPath.replace(/\.tar\.gz$/, '.release.json')
  fs.writeFileSync(releasePath, `${JSON.stringify(release, null, 2)}\n`)

  console.log(`  大小：${formatBytes(tarBytes)}`)
  console.log(`  sha256：${tarSha}`)
  console.log(`  清单：${releasePath}`)

  if (options.checksums) {
    const checksumPath = tarPath.replace(/\.tar\.gz$/, '.files.sha256')
    console.log(`计算逐文件校验和：${checksumPath}`)
    const lines = []
    let done = 0
    for (const result of results) {
      const manifestPath = path.join(result.profileDir, 'manifest.json')
      lines.push(`${await sha256File(manifestPath)}  ${result.profileId}/manifest.json`)
      for (const relative of walkFiles(result.profileDir, result.profileId)) {
        if (!relative.toLowerCase().endsWith('.mp3')) continue
        lines.push(`${await sha256File(path.join(options.assetDir, relative))}  ${relative}`)
        done += 1
        if (done % 5000 === 0) console.log(`  … ${done} files`)
      }
    }
    fs.writeFileSync(checksumPath, `${lines.join('\n')}\n`)
    console.log(`  已写入 ${done + results.length} 条`)
  }

  return { tarPath, tarName, tarSha, tarBytes }
}

function publishDocker(options, results) {
  if (!options.docker) return
  console.log(`\nDocker 发布 → ${options.docker}:/app/data/audio`)
  if (options.dryRun) {
    console.log(`[dry-run] docker exec ${options.docker} mkdir -p /app/data/audio`)
    for (const result of results) {
      console.log(
        `[dry-run] docker cp ${result.profileDir} ${options.docker}:/app/data/audio/`
      )
    }
    console.log(
      `[dry-run] docker cp ${path.join(options.assetDir, 'profiles.json')} ` +
        `${options.docker}:/app/data/audio/profiles.json`
    )
    return
  }

  run('docker', ['exec', options.docker, 'mkdir', '-p', '/app/data/audio'])
  for (const result of results) {
    console.log(`  docker cp ${result.profileId}`)
    run('docker', [
      'cp',
      result.profileDir,
      `${options.docker}:/app/data/audio/`
    ])
  }
  const profilesJson = path.join(options.assetDir, 'profiles.json')
  if (fs.existsSync(profilesJson)) {
    run('docker', [
      'cp',
      profilesJson,
      `${options.docker}:/app/data/audio/profiles.json`
    ])
  }

  for (const result of results) {
    try {
      run(
        'docker',
        [
          'exec',
          options.docker,
          'sh',
          '-c',
          `test -f /app/data/audio/${result.profileId}/manifest.json`
        ],
        { capture: true }
      )
      const count = run(
        'docker',
        [
          'exec',
          options.docker,
          'sh',
          '-c',
          `find /app/data/audio/${result.profileId} -name '*.mp3' | wc -l`
        ],
        { capture: true }
      )
      const remoteCount = Number(count.trim())
      if (Number.isFinite(remoteCount) && remoteCount !== result.fileCount) {
        console.log(
          `  提示：容器内 ${result.profileId} 有 ${remoteCount} 个 mp3，` +
            `本次发布 ${result.fileCount} 个（可能有旧文件）。`
        )
      } else {
        console.log(`  校验通过：${result.profileId}（${result.fileCount} files）`)
      }
    } catch (error) {
      console.warn(`  警告：容器内校验未通过：${error.message}`)
    }
  }
}

function isRemoteDest(dest) {
  return !REMOTE_DEST.test(dest) && dest.includes(':')
}

function publishRsync(options, results) {
  if (!options.rsync) return
  const dest = options.rsync
  const remote = isRemoteDest(dest)
  console.log(`\n目录发布 → ${dest}${remote ? '（远程）' : '（本地）'}`)

  if (remote) {
    try {
      run('rsync', ['--version'], { capture: true })
    } catch {
      die('未找到 rsync，请安装 rsync，或改用 --docker / 只打包手动复制')
    }
  }

  if (options.dryRun) {
    for (const result of results) {
      console.log(
        remote
          ? `[dry-run] rsync -az ${result.profileDir} ${dest.replace(/\/+$/, '')}/`
          : `[dry-run] 复制 ${result.profileDir} -> ${path.join(dest, result.profileId)}`
      )
    }
    console.log(
      `[dry-run] 复制 ${path.join(options.assetDir, 'profiles.json')} -> ${dest}/profiles.json`
    )
    return
  }

  if (remote) {
    const base = dest.replace(/\/+$/, '')
    for (const result of results) {
      console.log(`  rsync ${result.profileId}`)
      run('rsync', ['-az', result.profileDir, `${base}/`])
    }
    const profilesJson = path.join(options.assetDir, 'profiles.json')
    if (fs.existsSync(profilesJson)) {
      run('rsync', ['-az', profilesJson, `${base}/profiles.json`])
    }
    console.log('  远程校验（在目标机执行）：')
    for (const result of results) {
      console.log(
        `    test -f ${base}/${result.profileId}/manifest.json && ` +
          `find ${base}/${result.profileId} -name '*.mp3' | wc -l`
      )
    }
  } else {
    const base = path.resolve(dest)
    fs.mkdirSync(base, { recursive: true })
    for (const result of results) {
      const target = path.join(base, result.profileId)
      fs.cpSync(result.profileDir, target, { recursive: true, force: true })
      const count = walkFiles(target).filter(file =>
        file.toLowerCase().endsWith('.mp3')
      ).length
      if (count < result.fileCount) {
        die(`本地复制校验失败：${target} 只有 ${count} 个 mp3，期望 ${result.fileCount}`)
      }
      console.log(`  校验通过：${target}（${count} files）`)
    }
    const profilesJson = path.join(options.assetDir, 'profiles.json')
    if (fs.existsSync(profilesJson)) {
      fs.copyFileSync(profilesJson, path.join(base, 'profiles.json'))
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const profileIds = resolveProfiles(options.assetDir, options.profileIds)

  console.log(
    `资产目录：${options.assetDir}\n发布音色：${profileIds.join(', ')}` +
      (options.dryRun ? '\n模式：dry-run' : '')
  )

  const results = profileIds.map(id => validateProfile(options.assetDir, id, options))
  console.log('校验通过：')
  for (const result of results) printSummary(result)

  const totalFiles = results.reduce((sum, item) => sum + item.fileCount, 0)
  const totalBytes = results.reduce((sum, item) => sum + item.totalBytes, 0)
  console.log(`合计：${results.length} 个音色包，${totalFiles} 个文件，${formatBytes(totalBytes)}`)

  if (!options.noPack) {
    await buildPack(options, results)
  } else {
    console.log('\n跳过打包（--no-pack）')
  }

  publishDocker(options, results)
  publishRsync(options, results)

  if (!options.docker && !options.rsync) {
    console.log(
      '\n下一步：把发布包解压到服务器的资产目录，或使用：\n' +
        '  npm run publish:audio -- --docker <container>\n' +
        '  npm run publish:audio -- --rsync user@host:/srv/study/audio\n' +
        '（--rsync 本地目录可用于宿主目录挂载部署）'
    )
  }
}

main().catch(error => die(error.message))
