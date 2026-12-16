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

test('London: persists markers, glyphs and comments without replaying the record', async ({ page }) => {
  await importLondon(page)
  const metrics = await page.evaluate(async () => {
    const canvas = document.querySelector('.game > canvas')!
    const pointer = (type: string, x: number) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerType: 'mouse', pointerId: 1, button: 2, clientX: x, clientY: 465,
    }))
    const annotations = () => JSON.parse(localStorage.getItem('5dcol.localStudies')!).studies[0].annotations
    const initial = annotations()
    const results: { name: string, syncMs: number, frameMs: number, count: number }[] = []
    async function measure(name: string, run: () => void) {
      const start = performance.now()
      run()
      const syncMs = Math.round(performance.now() - start)
      await new Promise(resolve => requestAnimationFrame(resolve))
      results.push({ name, syncMs, frameMs: Math.round(performance.now() - start), count: annotations().length - initial.length })
    }
    for (const x of [735, 735, 780, 780]) {
      pointer('pointerdown', 735)
      await measure(x === 735 ? 'square' : 'arrow', () => pointer('pointerup', x))
    }
    const row = document.querySelector<HTMLElement>('.record-row--white')!
    const edit = row.querySelector<HTMLElement>('.record-annotation-actions--move button')!
    await measure('open', () => edit.click())
    const glyph = row.querySelector<HTMLElement>('.record-glyph-template')!
    await measure('add', () => glyph.click())
    const added = row.querySelector('.record-glyph')?.textContent?.trim()
    await measure('remove', () => glyph.click())
    await measure('close', () => edit.click())
    return { results, added, expected: glyph.textContent?.trim(), restored: JSON.stringify(annotations()) === JSON.stringify(initial) }
  })
  console.log('London annotations:', metrics.results)
  expect(metrics.added).toBe(metrics.expected)
  expect(metrics.results.map(result => result.count)).toEqual([1, 0, 1, 0, 0, 1, 0, 0])
  expect(metrics.restored).toBe(true)
  const row = page.locator('.record-row--white').first()
  await expect(row.locator('.record-glyph')).toHaveCount(0)
  await row.locator('.record-annotation-actions--action button').click()
  const comment = row.getByRole('textbox')
  await comment.fill('London annotation')
  await comment.press('Escape')
  const saved = row.locator('.record-comment-button').filter({ hasText: 'London annotation' })
  await expect(saved).toBeVisible()
  await saved.click()
  await comment.fill('')
  await comment.press('Escape')
  await expect(saved).toHaveCount(0)
  await expect(page.locator('.menu-backdrop')).toHaveCount(0)
})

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
