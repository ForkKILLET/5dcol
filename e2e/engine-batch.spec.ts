import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { configureTimedAnalysis } from './fixtures/analysis'

test.setTimeout(90_000)

async function enter(page: Page) {
  const loading = page.locator('.loading-backdrop')
  await loading.or(page.locator('.main-menu')).or(page.locator('.toolbar-secondary')).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
}

async function openEngine(page: Page) {
  await page.getByRole('button', { name: 'Add panel', exact: true }).first().click()
  await page.locator('.game-panel-picker-item').filter({ hasText: 'Engine' }).getByRole('button', { name: 'Left', exact: true }).click()
  const minimap = page.locator('.game-side-panel-group').filter({ has: page.locator('[data-panel-tab-id=minimap]') })
  if (await minimap.count()) await minimap.getByRole('button', { name: 'Close panel', exact: true }).click()
  const panel = page.locator('.engine-panel')
  await expect(panel).toBeVisible()
  await configureTimedAnalysis(panel, '0.25')
  return panel
}

async function createStudy(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('batch-seeded')) return
    sessionStorage.setItem('batch-seeded', '1')
    localStorage.setItem('5dcol.settings', JSON.stringify({ autoEnterLastRoom: true }))
  })
  await page.goto('/')
  await enter(page)
  await page.locator('.main-menu').getByRole('button', { name: 'Study', exact: true }).click()
  const studies = page.locator('.study-page')
  await studies.getByRole('button', { name: 'Local', exact: true }).click()
  await studies.getByRole('button', { name: 'Create', exact: true }).click()
  const create = page.locator('.study-create-panel')
  await create.locator('input').first().fill('Batch analysis regression')
  await create.getByText('Import PGN/FEN', { exact: true }).click()
  await create.locator('textarea').fill(readFileSync(join(__dirname, '../test/fixtures/records/analysis-branch.5dpgn'), 'utf8'))
  await create.getByRole('button', { name: 'Create', exact: true }).click()
  const panel = await openEngine(page)
  await panel.locator('.engine-settings input[type=number]').fill('0.25')
  return panel
}

async function state(page: Page) {
  return page.evaluate(() => {
    const study = JSON.parse(localStorage.getItem('5dcol.localStudies')!).studies[0]
    const cursor = JSON.parse(localStorage.getItem('5dcol.studyWorkspaces')!).workspaces[study.id].recordCursor
    return { actions: study.actions, annotations: study.annotations, recordLines: study.recordLines, cursor }
  })
}

test('analyses a branch without editing it, navigates the curve and restores cached results after reload', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  let downloads = 0
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) downloads++ })
  let panel = await createStudy(page)
  const before = await state(page)
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  expect(downloads).toBe(1)
  await panel.locator('.engine-batch > summary').click()
  await expect(panel.locator('.engine-curve-point')).toHaveCount(5)
  await expect(panel.locator('.engine-batch-status')).toContainText('1 cached')
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect(panel.locator('.engine-batch-status')).toContainText('Complete: 5/5', { timeout: 45_000 })
  expect(downloads).toBe(2)
  expect(await state(page)).toEqual(before)
  await expect(panel.locator('.engine-curve-line')).not.toHaveAttribute('d', '')
  await page.screenshot({ path: testInfo.outputPath('branch-analysis-desktop.png') })

  const points = panel.locator('.engine-curve-point')
  await points.nth(1).click()
  await expect.poll(async () => (await state(page)).cursor.recordActionIndex).toBe(1)
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await points.nth(1).focus()
  await page.keyboard.press('ArrowRight')
  await expect(points.nth(2)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await state(page)).cursor.recordActionIndex).toBe(2)
  expect(downloads).toBe(2)
  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  await expect(points).toHaveCount(5)
  await expect(panel.locator('.engine-batch-status')).toContainText('Complete: 5/5')

  await page.reload()
  await enter(page)
  panel = page.locator('.engine-panel')
  await expect(panel).toBeVisible()
  await panel.locator('.engine-batch > summary').click()
  await expect(panel.locator('.engine-batch-status')).toContainText('5 cached')
  expect(downloads).toBe(2)
  expect((await state(page)).actions).toEqual(before.actions)
  expect((await state(page)).annotations).toEqual(before.annotations)
  await page.locator('.game-side-panel-stack--right').getByRole('button', { name: 'Close panel', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const size = await panel.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth, right: element.getBoundingClientRect().right }))
  expect(size.scrollWidth).toBeLessThanOrEqual(size.width)
  expect(size.right).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('branch-analysis-mobile.png') })
  expect(errors).toEqual([])
})

test('can stop loading, resume completed positions and enforce the range budget', async ({ page }) => {
  let release: (() => void) | undefined
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), async route => {
    await new Promise<void>(resolve => { release = resolve })
    await route.abort().catch(() => {})
  })
  const panel = await createStudy(page)
  await panel.locator('.engine-batch > summary').click()
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect.poll(() => Boolean(release)).toBe(true)
  await panel.getByRole('button', { name: 'Stop branch analysis', exact: true }).click()
  await expect(panel.locator('.engine-batch-status')).toContainText('Stopped: 0/5')
  release!()
  await page.unrouteAll({ behavior: 'wait' })
  await expect.poll(() => page.workers().length).toBe(0)
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect(panel.locator('.engine-batch-status')).toContainText('Complete: 5/5', { timeout: 45_000 })
  await panel.locator('.engine-batch-settings input').nth(1).fill('100')
  await expect(panel.getByRole('button', { name: 'Analyse branch range', exact: true })).toBeDisabled()
  await expect(panel.locator('.engine-batch')).toContainText('Choose at most 64 positions')
  await panel.locator('.engine-batch-settings input').nth(1).fill('4')
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect(panel.locator('.engine-batch-status')).toContainText('Complete: 5/5')
  await expect(panel.locator('.engine-batch-status')).toContainText('5 cached')
})

test('pending moves stop a branch task and undo does not silently resume it', async ({ page }) => {
  let release: (() => void) | undefined
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), async route => {
    await new Promise<void>(resolve => { release = resolve })
    await route.abort().catch(() => {})
  })
  const panel = await createStudy(page)
  await panel.locator('.engine-batch > summary').click()
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect.poll(() => Boolean(release)).toBe(true)
  const center = await page.evaluate(() => ({
    x: (document.querySelector('.engine-panel')!.getBoundingClientRect().right + document.querySelector('.record-panel')!.getBoundingClientRect().left) / 2,
    y: innerHeight / 2,
  }))
  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: center.x - 112, y: center.y + 80 } })
  await canvas.click({ position: { x: center.x - 112, y: center.y + 48 } })
  await expect(panel.getByRole('status')).toHaveText('Paused: unsubmitted moves')
  await expect(panel.locator('.engine-batch-status')).toContainText('Stopped: 0/5')
  await expect(panel.getByRole('button', { name: 'Analyse branch range', exact: true })).toBeDisabled()
  await expect(panel.locator('.engine-curve-point').first()).toBeDisabled()
  release!()
  await page.unrouteAll({ behavior: 'wait' })
  await page.getByRole('button', { name: 'Undo Move', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Analyse branch range', exact: true })).toBeEnabled()
  await expect(panel.locator('.engine-batch-status')).toContainText('Stopped: 0/5')
  await expect.poll(() => page.workers().length).toBe(0)
})

test('closing the panel cancels a pending branch search and does not restart it on reopening', async ({ page }) => {
  let release: (() => void) | undefined
  let downloads = 0
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), async route => {
    downloads++
    await new Promise<void>(resolve => { release = resolve })
    await route.abort().catch(() => {})
  })
  const panel = await createStudy(page)
  await panel.locator('.engine-batch > summary').click()
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect.poll(() => Boolean(release)).toBe(true)
  await page.locator('.game-side-panel-group').filter({ has: panel }).getByRole('button', { name: 'Close panel', exact: true }).click()
  release!()
  await page.unrouteAll({ behavior: 'wait' })
  await expect.poll(() => page.workers().length).toBe(0)
  const reopened = await openEngine(page)
  await reopened.locator('.engine-batch > summary').click()
  await expect(reopened.locator('.engine-batch-status')).toContainText('Ready')
  expect(downloads).toBe(1)
})
