import { expect, test } from '@playwright/test'

test('login → role selection → student home', async ({ page }) => {
  const consoleErrors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', error => consoleErrors.push(String(error)))

  await page.goto('/#/pages/login/login')
  await expect(page.getByText('注册账号', { exact: true })).toBeVisible()

  const inputs = page.locator('input')
  await inputs.nth(0).fill('mptest_20261205')
  await inputs.nth(1).fill('test123456')
  await page.getByText('登录', { exact: true }).last().click()

  await page.waitForURL(/pages\/family\/students/, { timeout: 20_000 })
  await expect(page.getByText('小明', { exact: true }).first()).toBeVisible()

  await page.getByText('小明', { exact: true }).first().click()
  await page.waitForURL(/pages\/home\/home/, { timeout: 20_000 })
  await expect(page.getByText('你好，小明', { exact: false })).toBeVisible()
  await expect(page.getByText('学生', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('今日进度', { exact: true })).toBeVisible()
  await expect(page.getByText('MSE KET', { exact: true }).first()).toBeVisible()

  await page.getByText('词汇书', { exact: true }).first().click()
  await page.waitForURL(/pages\/books\/books/, { timeout: 20_000 })
  await expect(page.getByText('剑桥 MSE', { exact: true }).first()).toBeVisible()

  await page.getByText('MSE PET', { exact: true }).first().click()
  await expect(page.getByText('词书未解锁', { exact: true })).toBeVisible()
  await page.getByText('知道了', { exact: true }).last().click()

  expect(consoleErrors).toEqual([])
})
