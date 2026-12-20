import { defineConfig } from '@playwright/test'

// APPX 的 Web 冒烟测试：需要本机 HBuilderX（uni-app x 编译器）和运行中的 API。
export default defineConfig({
  testDir: './appx/e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:8088',
    channel: process.platform === 'win32' ? 'msedge' : undefined,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure'
  },
  webServer: {
    command: 'node scripts/dev/appx-hx.mjs launch web --project appx',
    url: 'http://127.0.0.1:8088',
    reuseExistingServer: true,
    timeout: 180_000
  }
})
