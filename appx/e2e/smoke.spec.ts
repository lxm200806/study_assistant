import { expect, test, type Page } from '@playwright/test'

function navItem(page: Page, label: string) {
  return page.locator('.student-nav .nav-label').filter({ hasText: new RegExp(`^${label}$`) })
}

test('login → role selection → home → practice hub → books → nav', async ({ page }) => {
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
  await expect(page.getByText('今日进度', { exact: true })).toBeVisible()
  await expect(navItem(page, '词汇练习')).toBeVisible()
  await expect(navItem(page, '词书')).toBeVisible()
  const navLabelSize = await navItem(page, '词汇练习').evaluate(el => getComputedStyle(el).fontSize)
  expect(navLabelSize).toBe('13px')

  await page.getByText('查看统计 →', { exact: true }).click()
  await page.waitForURL(/pages\/vocabulary\/vocabulary/, { timeout: 20_000 })
  await expect(page.getByText('词汇掌握', { exact: true }).last()).toBeVisible()
  await page.goBack()
  await page.waitForURL(/pages\/home\/home/, { timeout: 20_000 })

  await navItem(page, '词汇练习').click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })
  await expect(page.getByText('第一次使用，先选一本词汇书', { exact: true })).toBeVisible()

  await page.getByText('选择词汇书', { exact: true }).click()
  await page.waitForURL(/pages\/books\/books/, { timeout: 20_000 })
  await expect(page.getByText('剑桥 MSE', { exact: true }).first()).toBeVisible()

  await page.getByText('MSE PET', { exact: true }).first().click()
  await expect(page.getByText('词书未解锁', { exact: true })).toBeVisible()
  await page.getByText('取消', { exact: true }).last().click()

  await page.getByText('单元', { exact: true }).first().click()
  await page.waitForURL(/pages\/books\/book-units/, { timeout: 20_000 })
  await expect(page.getByText('使用这本词书', { exact: true })).toBeVisible()
  await page.goBack()
  await page.waitForURL(/pages\/books\/books/, { timeout: 20_000 })

  await page.getByText('人教 PEP 三上', { exact: true }).first().click()
  await expect(page.getByText('切换词汇练习词书？', { exact: true })).toBeVisible()
  await page.getByText('确认', { exact: true }).last().click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })
  await expect(page.getByText('人教 PEP 三上', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('认读练习', { exact: true })).toBeVisible()

  await navItem(page, '词汇').click()
  await page.waitForURL(/pages\/vocabulary-map\/vocabulary-map/, { timeout: 20_000 })
  await expect(page.locator('.student-nav .nav-item.is-on .nav-label')).toHaveText('词汇')
  await expect(page.getByText('词汇地图', { exact: true }).last()).toBeVisible()
  await page.locator('.search-input input').fill('friend')
  await expect(page.getByText('friend', { exact: true }).first()).toBeVisible()
  await page.locator('.search-input input').fill('')

  await navItem(page, '文章练习').click()
  await page.waitForURL(/pages\/primary\/index/, { timeout: 20_000 })
  await expect(page.locator('.student-nav .nav-item.is-on .nav-label')).toHaveText('文章练习')
  await expect(page.getByText('选择文章课本', { exact: true })).toBeVisible()
  await page.getByText('人教 PEP 三上', { exact: true }).first().click()
  await page.waitForURL(/pages\/primary\/book/, { timeout: 20_000 })
  await expect(page.getByText('课文来源', { exact: true })).toBeVisible()
  await page.getByText('查看内容', { exact: true }).first().click()
  await page.waitForURL(/pages\/primary\/unit/, { timeout: 20_000 })
  await expect(page.getByText('单词', { exact: true }).last()).toBeVisible()

  await page.getByText('课文练习', { exact: true }).click()
  await page.waitForURL(/pages\/typing\/typing/, { timeout: 20_000 })
  await expect(page.locator('.article-sentence')).toBeVisible({ timeout: 20_000 })
  for (let i = 0; i < 10; i++) {
    const sentence = page.locator('.article-sentence')
    if ((await sentence.count()) === 0) break
    const text = (await sentence.innerText()).trim()
    await page.locator('.type-input input').fill(text)
    await page.getByText('检查', { exact: true }).click()
    await page.waitForTimeout(250)
    const next = page.getByText('下一句', { exact: true })
    if ((await next.count()) > 0) {
      await next.click()
    } else {
      await page.getByText('完成训练', { exact: true }).click()
      break
    }
  }
  await expect(page.getByText('文章练习 · 完成', { exact: false })).toBeVisible({ timeout: 20_000 })
  await page.getByText('返回词汇练习', { exact: true }).click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })

  await navItem(page, '词书').click()
  await page.waitForURL(/pages\/books\/books/, { timeout: 20_000 })
  await expect(page.locator('.student-nav .nav-item.is-on .nav-label')).toHaveText('词书')

  await navItem(page, '词汇练习').click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })
  await page.getByText('认读练习', { exact: true }).click()
  await page.waitForURL(/pages\/recognition\/recognition/, { timeout: 20_000 })

  await page.locator('.chip').filter({ hasText: /^5$/ }).first().click()
  await page.getByText('开始', { exact: true }).last().click()
  await expect(page.getByText('熟悉', { exact: true })).toBeVisible({ timeout: 20_000 })

  for (let i = 0; i < 10; i++) {
    const know = page.getByText('熟悉', { exact: true })
    if ((await know.count()) === 0) break
    await know.last().click()
    await page.waitForTimeout(200)
  }
  await expect(page.locator('.option').first()).toBeVisible()

  for (let i = 0; i < 5; i++) {
    const advanceLabel = i < 4 ? '下一题' : '完成训练'
    for (let attempt = 0; attempt < 4; attempt++) {
      const choice = page.locator('.option').nth(attempt)
      if ((await choice.count()) === 0) break
      await choice.click()
      await page.waitForTimeout(200)
      if ((await page.getByText(advanceLabel, { exact: true }).count()) > 0) break
    }
    if (i < 4) {
      await page.getByText('下一题', { exact: true }).last().click()
      await expect(page.locator('.option.correct, .option.wrong')).toHaveCount(0)
    } else {
      await page.getByText('完成训练', { exact: true }).last().click()
    }
  }
  await expect(page.getByText('返回词汇练习', { exact: true })).toBeVisible({ timeout: 20_000 })

  await page.getByText('返回词汇练习', { exact: true }).click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })

  // 换一本未刷完的免费词书，避免拼读智能队列被历史测试数据耗尽。
  await navItem(page, '词书').click()
  await page.waitForURL(/pages\/books\/books/, { timeout: 20_000 })
  await page.getByText('知语主题词汇 A1', { exact: true }).first().click()
  await expect(page.getByText('切换词汇练习词书？', { exact: true })).toBeVisible()
  await page.getByText('确认', { exact: true }).last().click()
  await page.waitForTimeout(800)
  await page.goto('/#/pages/vocabulary-practice/index')
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })
  await expect(page.getByText('知语主题词汇 A1', { exact: true }).first()).toBeVisible()

  await page.getByText('拼读练习', { exact: true }).first().click()
  await page.waitForURL(/pages\/typing\/typing/, { timeout: 20_000 })
  await page.locator('.chip').filter({ hasText: /^5$/ }).first().click()
  await page.getByText('开始', { exact: true }).last().click()
  await expect(page.locator('.target-word')).toBeVisible({ timeout: 20_000 })

  for (let i = 0; i < 5; i++) {
    const target = (await page.locator('.target-word').innerText()).trim()
    await page.locator('.type-input input').fill(target)
    await page.getByText('检查', { exact: true }).click()
    await page.waitForTimeout(250)
    if (i < 4) {
      await page.getByText('下一词', { exact: true }).click()
    } else {
      await page.getByText('完成训练', { exact: true }).click()
    }
  }
  await expect(page.getByText('跟写 · 完成', { exact: false })).toBeVisible({ timeout: 20_000 })

  await page.getByText('返回词汇练习', { exact: true }).click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })
  await page.locator('.student-nav .nav-label').filter({ hasText: /^更多$/ }).click()
  await page.getByText('阶段小测', { exact: true }).click()
  await page.waitForURL(/pages\/quiz\/quiz/, { timeout: 20_000 })
  await page.getByText('开始测验', { exact: true }).click()
  await expect(page.locator('.option').first()).toBeVisible({ timeout: 20_000 })
  await page.locator('.option').first().click()
  await page.getByText('结束', { exact: true }).click()
  await expect(page.getByText('测验完成', { exact: true })).toBeVisible({ timeout: 20_000 })

  await page.getByText('返回首页', { exact: true }).click()
  await page.waitForURL(/pages\/home\/home/, { timeout: 20_000 })
  await page.locator('.student-nav .nav-label').filter({ hasText: /^更多$/ }).click()
  await page.getByText('切换到语文', { exact: true }).click()
  await page.waitForURL(/pages\/home\/home/, { timeout: 20_000 })
  await expect(page.getByText('默认课程', { exact: true })).toBeVisible({ timeout: 20_000 })

  await navItem(page, '掌握').click()
  await page.waitForURL(/pages\/vocabulary\/vocabulary/, { timeout: 20_000 })
  await expect(page.getByText('语文掌握', { exact: true }).last()).toBeVisible()
  await navItem(page, '今日').click()
  await page.waitForURL(/pages\/home\/home/, { timeout: 20_000 })

  await page.getByText('默认课程', { exact: true }).click()
  await page.waitForURL(/pages\/chinese\/drill/, { timeout: 20_000 })
  await expect(page.locator('.prompt')).toBeVisible({ timeout: 20_000 })
  const choice = page.locator('.choice-btn').first()
  if ((await choice.count()) > 0) {
    await choice.click()
  } else {
    await page.getByText('不会，看答案', { exact: true }).click()
  }
  await expect(page.getByText('标准答案：', { exact: false })).toBeVisible({ timeout: 20_000 })

  await page.goto('/#/pages/home/home')
  await page.waitForTimeout(1500)
  await page.locator('.student-nav .nav-label').filter({ hasText: /^更多$/ }).click()
  await page.getByText('切换到英语', { exact: true }).click()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(800)
  await expect(page.locator('.student-nav.is-wide')).toBeVisible()
  await expect(navItem(page, '词书')).toBeVisible()
  const railBox = await page.locator('.student-nav.is-wide').boundingBox()
  expect(railBox?.width).toBe(200)
  const hubTitleBox = await page.locator('.hub .title').boundingBox()
  expect(hubTitleBox?.x ?? 0).toBeGreaterThanOrEqual(200)

  await page.locator('.student-nav .nav-label').filter({ hasText: /^更多$/ }).click()
  await page.getByText('口语', { exact: true }).click()
  await page.waitForURL(/pages\/speaking\/speaking/, { timeout: 20_000 })
  await expect(page.getByText('口语训练', { exact: false })).toBeVisible()
  await page.goBack()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })

  await page.locator('.student-nav .nav-label').filter({ hasText: /^更多$/ }).click()
  await page.getByText('主题', { exact: true }).click()
  await page.waitForURL(/pages\/theme\/theme/, { timeout: 20_000 })
  await page.getByText('夜间 · 墨灰', { exact: true }).click()
  const nightBg = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--appx-main-bg').trim()
  )
  expect(nightBg).toBe('#2c323a')
  await page.getByText('日间 · 米色', { exact: true }).click()
  const dayBg = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--appx-main-bg').trim()
  )
  expect(dayBg).toBe('#f4f1ea')
  await page.goBack()
  await page.waitForURL(/pages\/vocabulary-practice\/index/, { timeout: 20_000 })

  await page.locator('.student-nav .nav-label').filter({ hasText: /^更多$/ }).click()
  await page.getByText('账号', { exact: true }).click()
  await page.waitForURL(/pages\/mine\/mine/, { timeout: 20_000 })
  await expect(page.getByText('AI 点数', { exact: true })).toBeVisible()

  expect(consoleErrors).toEqual([])
})
