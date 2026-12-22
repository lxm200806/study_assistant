import path from 'node:path'

/**
 * server/data 的唯一路径入口。
 *
 * 记住四条生命周期：
 *   runtime   —— 服务端运行时读取，提交并进镜像
 *   build     —— 内容构建输入，提交但不进镜像
 *   downloads —— 下载/本地私有原始文件，gitignore 且不进镜像
 *   artifacts —— 工具输出/运行时生成物，gitignore 且不进镜像
 */
export const DATA_ROOT = path.resolve(__dirname, '../../data')
export const RUNTIME_ROOT = path.join(DATA_ROOT, 'runtime')
export const BUILD_ROOT = path.join(DATA_ROOT, 'build')
export const DOWNLOADS_ROOT = path.join(DATA_ROOT, 'downloads')
export const ARTIFACTS_ROOT = path.join(DATA_ROOT, 'artifacts')

export const ENGLISH_RUNTIME = path.join(RUNTIME_ROOT, 'english')
export const ENGLISH_BUILD = path.join(BUILD_ROOT, 'english')
export const ENGLISH_DOWNLOADS = path.join(DOWNLOADS_ROOT, 'english')
export const ENGLISH_ARTIFACTS = path.join(ARTIFACTS_ROOT, 'english')

/** 英文词典源分片（build 层，供维护脚本读写）与运行时发布包（runtime 层） */
export const ENGLISH_SENSES_BUILD = path.join(ENGLISH_BUILD, 'senses')
export const ENGLISH_SENSES_RUNTIME = path.join(ENGLISH_RUNTIME, 'senses')
/** 英文词书维护源与自动生成的运行时成品 */
export const ENGLISH_BOOKS_BUILD = path.join(ENGLISH_BUILD, 'books')
export const ENGLISH_BOOKS_RUNTIME = path.join(ENGLISH_RUNTIME, 'books')
/** 人工维护的音节拆分 TSV 与自动生成的运行时音节覆盖 */
export const ENGLISH_SYLLABLES_BUILD = path.join(ENGLISH_BUILD, 'syllables')
export const ENGLISH_SYLLABLES_RUNTIME = path.join(ENGLISH_RUNTIME, 'syllables')

export const CHINESE_RUNTIME = path.join(RUNTIME_ROOT, 'chinese')
export const CHINESE_BUILD = path.join(BUILD_ROOT, 'chinese')
export const CHINESE_DOWNLOADS = path.join(DOWNLOADS_ROOT, 'chinese')
export const CHINESE_ARTIFACTS = path.join(ARTIFACTS_ROOT, 'chinese')

/** 把绝对路径转成相对 DATA_ROOT 的 posix 路径（存 DB/配置用）。 */
export function dataRelative(absolutePath: string): string {
  return path.relative(DATA_ROOT, absolutePath).split(path.sep).join('/')
}
