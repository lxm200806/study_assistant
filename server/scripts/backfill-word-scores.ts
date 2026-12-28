/**
 * 手工重跑单词分数回填（本地排查用）。线上不需要：服务启动时会自动跑一次。
 *
 *   cd server
 *   npm run backfill:word-scores            # 所有学习者
 *   npm run backfill:word-scores -- --learner <learnerId>
 */
import prisma from '../src/prisma/client'
import { backfillWordScores } from '../src/services/word-score-backfill'

const index = process.argv.indexOf('--learner')

backfillWordScores(index >= 0 ? process.argv[index + 1] : undefined)
  .then(result => {
    console.log(`回填完成：成功 ${result.words} 个词，失败 ${result.failed} 个`)
    if (result.failed) process.exitCode = 1
  })
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
