import 'dotenv/config'
import './instrument'
import { createAdminApp } from './admin-app'
import { bootstrapAdmin } from './bootstrap'
import prisma from './prisma/client'

const PORT = Number(process.env.PORT) || 3000
const app = createAdminApp()

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Admin API running on http://0.0.0.0:${PORT}`)
  void bootstrapAdmin()
})

let shuttingDown = false

async function shutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[admin] received ${signal}, shutting down`)
  const forceExit = setTimeout(() => {
    console.error('[admin] graceful shutdown timed out')
    process.exit(1)
  }, 10_000)
  forceExit.unref()
  server.close(() => {
    void prisma
      .$disconnect()
      .catch(error => console.error('[admin] prisma disconnect failed:', error))
      .finally(() => process.exit(0))
  })
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
