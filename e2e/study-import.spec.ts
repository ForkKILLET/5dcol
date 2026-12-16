import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { configureTimedAnalysis } from './fixtures/analysis'

async function importLondon(page: Page) {
  const input = readFileSync(join(__dirname, '../test/fixtures/records/london.5dpgn'), 'utf8')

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
  await create.locator('input').first().fill('London import regression')
  await create.getByText('Import PGN/FEN', { exact: true }).click()
  await create.locator('textarea').fill(input)
  await expect(create.locator('.game-source-picker__message--error')).toHaveCount(0)
  await expect(create.getByRole('button', { name: 'Create', exact: true })).toBeEnabled()
  await create.getByRole('button', { name: 'Create', exact: true }).click()

  await expect(page.locator('.toolbar-secondary')).toBeVisible()
  const record = page.locator('.record-panel')
  await expect(record).toBeVisible()
  await expect(record).toContainText('神奇小妙招')
  await expect(record).toContainText('18w.')
}

test('imports the London recovery export as a usable local study', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await importLondon(page)
  await page.screenshot({ path: testInfo.outputPath('london-import-desktop.png') })
  expect(errors).toEqual([])
})

test('London: navigation interrupts analysis and closing the panel releases its workers', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await importLondon(page)
  const cdp = await page.context().newCDPSession(page)
  async function heapMiB() {
    await cdp.send('HeapProfiler.collectGarbage')
    return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576)
  }
  const before = await heapMiB()
  const workers = () => page.workers().filter(worker => worker.url().includes('kairos')).length
  await page.getByRole('button', { name: 'Add panel', exact: true }).first().click()
  await page.locator('.game-panel-picker-item').filter({ hasText: 'Engine' }).getByRole('button', { name: 'Left', exact: true }).click()
  const panel = page.locator('.engine-panel')
  await configureTimedAnalysis(panel, '2')
  await panel.getByRole('button', { name: 'Analysis settings', exact: true }).click()
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect.poll(workers).toBe(1)
  const timings = await page.evaluate(async () => {
    const cursor = () => document.querySelector('[data-current-record-cursor=true]')?.getAttribute('data-record-row-key')
    const cursorSyncMs: number[] = []
    const cursorFrameMs: number[] = []
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    for (let i = 0; i < 12; i++) {
      const previous = cursor()
      const start = performance.now()
      const left = i % 2 === 0
      window.dispatchEvent(new KeyboardEvent('keydown', { key: left ? '[' : ']', code: left ? 'BracketLeft' : 'BracketRight' }))
      const sync = performance.now() - start
      await new Promise(resolve => requestAnimationFrame(resolve))
      if (cursor() && cursor() !== previous) {
        cursorSyncMs.push(Math.round(sync))
        cursorFrameMs.push(Math.round(performance.now() - start))
      }
    }
    return { cursorSyncMs, cursorFrameMs }
  })
  expect(timings.cursorFrameMs.length).toBeGreaterThanOrEqual(10)
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  await panel.locator('.engine-batch > summary').click()
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect.poll(workers).toBeGreaterThan(0)
  const stop = panel.getByRole('button', { name: 'Stop branch analysis', exact: true })
  await expect(stop).toBeEnabled()
  const cancelSyncMs = await stop.evaluate(element => {
    const start = performance.now()
    if (element instanceof HTMLButtonElement) element.click()
    return Math.round(performance.now() - start)
  })
  await expect(panel.locator('.engine-batch-status')).toContainText('Stopped')
  await page.locator('.game-side-panel-group').filter({ has: panel }).getByRole('button', { name: 'Close panel', exact: true }).click()
  await expect.poll(workers).toBe(0)
  const report = { ...timings, cancelSyncMs, heapBeforeMiB: before, heapAfterMiB: await heapMiB(), workers: workers() }
  console.log('London:', report)
  await testInfo.attach('london-metrics', { body: JSON.stringify(report), contentType: 'application/json' })
  expect(errors).toEqual([])
})
