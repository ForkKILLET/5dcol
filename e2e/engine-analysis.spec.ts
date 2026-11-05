import { expect, test, type Page } from '@playwright/test'

test.setTimeout(60_000)

async function createStudy(page: Page) {
  await page.goto('/')
  const loading = page.locator('.loading-backdrop')
  const menu = page.locator('.main-menu')
  await loading.or(menu).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
  await menu.getByRole('button', { name: 'Study', exact: true }).click()
  const studies = page.locator('.study-page')
  await studies.getByRole('button', { name: 'Local', exact: true }).click()
  await studies.getByRole('button', { name: 'Create', exact: true }).click()
  const create = page.locator('.study-create-panel')
  await create.locator('input').first().fill('Engine E2E')
  await create.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.locator('.toolbar-secondary')).toBeVisible()
  await page.getByRole('button', { name: 'Add panel', exact: true }).first().click()
  const item = page.locator('.game-panel-picker-item').filter({ hasText: 'Engine' })
  await item.getByRole('button', { name: 'Left', exact: true }).click()
  const panel = page.locator('.engine-panel')
  await expect(panel).toBeVisible()
  return panel
}

async function purplePixels(page: Page, png: Buffer) {
  return page.evaluate(async base64 => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 2] > pixels[i] + 10 && pixels[i + 2] > pixels[i + 1] + 20) count++
    }
    return count
  }, png.toString('base64'))
}

test('analyses a local study, previews and saves a branch without moving its cursor', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  let engineDownloads = 0
  page.on('request', request => { if (request.url().endsWith('/kairos.wasm')) engineDownloads++ })
  const panel = await createStudy(page)
  expect(engineDownloads).toBe(0)
  await panel.locator('input[type=number]').fill('0.5')
  await panel.locator('select').selectOption('2')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await expect(panel.locator('.engine-candidate').first()).toBeVisible()
  expect(engineDownloads).toBe(1)
  const candidate = panel.locator('.engine-candidate').first()
  const center = await page.evaluate(() => ({
    x: (document.querySelector('.engine-panel')!.getBoundingClientRect().right + document.querySelector('.record-panel')!.getBoundingClientRect().left) / 2,
    y: innerHeight / 2,
  }))
  const clip = { x: Math.round(center.x - 130), y: Math.round(center.y - 130), width: 260, height: 260 }
  const before = await purplePixels(page, await page.screenshot({ clip }))
  await candidate.getByRole('button', { name: 'Preview action', exact: true }).click()
  await expect(candidate.getByRole('button', { name: 'Preview action', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await purplePixels(page, await page.screenshot({ clip }))).toBeGreaterThan(before + 30)
  await page.screenshot({ path: testInfo.outputPath('analysis-desktop.png') })

  const cursor = await page.evaluate(() => localStorage.getItem('5dcol.studyWorkspaces'))
  await candidate.getByRole('button', { name: 'Save line as a branch', exact: true }).click()
  await expect(candidate.getByText('Saved', { exact: true })).toBeVisible()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.localStudies')!))
  const study = saved.studies.find((value: { title: string }) => value.title === 'Engine E2E')
  expect(study.branches).toHaveLength(2)
  expect(study.branches.find((value: { id: string }) => value.id === study.rootBranchId).actionIds).toEqual([])
  expect(study.actions.length).toBeGreaterThan(0)
  expect(await page.evaluate(() => localStorage.getItem('5dcol.studyWorkspaces'))).toBe(cursor)

  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: center.x + 16, y: center.y + 80 } })
  await canvas.click({ position: { x: center.x + 16, y: center.y + 16 } })
  await expect(panel.getByRole('status')).toHaveText('Paused: unsubmitted moves')
  await expect(panel.locator('.engine-candidate')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo Move', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  expect(engineDownloads).toBe(1)

  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  await page.waitForTimeout(300)
  expect(engineDownloads).toBe(1)
  await page.locator('.game-side-panel-stack--right').getByRole('button', { name: 'Close panel', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(panel).toBeVisible()
  const size = await panel.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth, right: element.getBoundingClientRect().right }))
  expect(size.scrollWidth).toBeLessThanOrEqual(size.width)
  expect(size.right).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('analysis-mobile.png') })

  const group = page.locator('.game-side-panel-group').filter({ has: panel })
  await group.getByRole('button', { name: 'Close panel', exact: true }).click()
  await expect(panel).toHaveCount(0)
  expect(errors).toEqual([])
})

test('can cancel during engine loading and start a new search', async ({ page }) => {
  const panel = await createStudy(page)
  let release: (() => void) | undefined
  await page.route('**/assets/engines/kairos/kairos.wasm', async route => {
    await new Promise<void>(resolve => { release = resolve })
    await route.abort().catch(error => { if (!String(error).includes('already handled')) throw error })
  })
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect.poll(() => Boolean(release)).toBe(true)
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Stopped')
  release?.()
  await page.unrouteAll({ behavior: 'wait' })
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
})

test('recovers from a failed engine download without a page reload', async ({ page }) => {
  const panel = await createStudy(page)
  await page.route('**/assets/engines/kairos/kairos.wasm', route => route.abort())
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis failed')
  await expect(panel.getByRole('alert')).toContainText('Could not load the engine.')
  await page.unrouteAll({ behavior: 'wait' })
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
})
