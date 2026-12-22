#!/usr/bin/env ts-node
/**
 * 兼容旧入口：词书源已统一到 data/build/english/books，运行时由 build-books.ts 自动生成。
 * 请优先使用 npm run cishu:build。
 */
import { buildRuntimeBooks } from './build-books'

function main(): void {
  console.warn('cishu:bianpai 已归一为 cishu:build；请直接修改 build/english/books 后重建。')
  const result = buildRuntimeBooks()
  console.log('已生成:', result.books, '本 /', result.words, '词 →', result.manifestPath)
}

main()
