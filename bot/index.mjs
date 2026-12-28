import { main } from './src/main.mjs'

main().catch(error => {
  console.error('[bot] 致命错误：', error)
  process.exit(1)
})
