import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

test.setTimeout(60_000)

async function createStudy(page: Page, source?: string) {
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
  if (source) {
    await create.getByText('Import PGN/FEN', { exact: true }).click()
    await create.locator('textarea').fill(source)
  }
  await create.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.locator('.toolbar-secondary')).toBeVisible()
  await page.getByRole('button', { name: 'Add panel', exact: true }).first().click()
  const item = page.locator('.game-panel-picker-item').filter({ hasText: 'Engine' })
  await item.getByRole('button', { name: 'Left', exact: true }).click()
  const panel = page.locator('.engine-panel')
  await expect(panel).toBeVisible()
  return panel
}

async function savedStudy(page: Page) {
  return page.evaluate(() => {
    const study = JSON.parse(localStorage.getItem('5dcol.localStudies')!).studies[0]
    return { study, cursor: JSON.parse(localStorage.getItem('5dcol.studyWorkspaces')!).workspaces[study.id].recordCursor }
  })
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

test('analyses a local study, previews moves and restores results after undoing pending moves', async ({ page }, testInfo) => {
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
  const preview = candidate.getByRole('button', { name: 'Preview action', exact: true })
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await expect(preview.locator('.game-button-pressed-indicator')).toBeVisible()
  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await purplePixels(page, await page.screenshot({ clip }))).toBeGreaterThan(before + 30)
  await page.screenshot({ path: testInfo.outputPath('analysis-desktop.png') })

  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await purplePixels(page, await page.screenshot({ clip }))).toBeLessThanOrEqual(before + 30)
  await preview.press('Enter')
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  const otherPreview = panel.locator('.engine-candidate').nth(1).getByRole('button', { name: 'Preview action', exact: true })
  await otherPreview.click()
  await expect(otherPreview).toHaveAttribute('aria-pressed', 'true')
  await expect(preview).toHaveAttribute('aria-pressed', 'false')

  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: center.x + 16, y: center.y + 80 } })
  await canvas.click({ position: { x: center.x + 16, y: center.y + 16 } })
  await expect(panel.getByRole('status')).toHaveText('Paused: unsubmitted moves')
  await expect(panel.locator('.engine-candidate')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo Move', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await expect(otherPreview).toHaveAttribute('aria-pressed', 'true')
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

test('keeps preview enabled for consecutive engine actions and falls back when fewer candidates are available', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const panel = await createStudy(page)
  await panel.locator('input[type=number]').fill('0.5')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const candidate = panel.locator('.engine-candidate').first()
  const preview = candidate.getByRole('button', { name: 'Preview action', exact: true })
  await preview.click()
  for (const count of [1, 2]) {
    await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
    await expect.poll(async () => (await savedStudy(page)).study.actions.length).toBe(count)
    await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
    await expect(preview).toHaveAttribute('aria-pressed', 'true')
    expect((await savedStudy(page)).study.branches).toHaveLength(1)
  }
  await page.screenshot({ path: testInfo.outputPath('analysis-continuous-preview.png') })

  await panel.locator('select').selectOption('2')
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const otherPreview = panel.locator('.engine-candidate').nth(1).getByRole('button', { name: 'Preview action', exact: true })
  await otherPreview.click()
  await expect(otherPreview).toHaveAttribute('aria-pressed', 'true')
  await panel.locator('select').selectOption('1')
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await expect(preview).toHaveAttribute('aria-pressed', 'true')

  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
  await expect.poll(async () => (await savedStudy(page)).study.actions.length).toBe(3)
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.engineAnalysisOptions')!).previewRank)).toBeNull()
  expect(errors).toEqual([])
})

test('saves and jumps to the first action, then reuses an identical branch', async ({ page }, testInfo) => {
  let engineDownloads = 0
  page.on('request', request => { if (request.url().endsWith('/kairos.wasm')) engineDownloads++ })
  const panel = await createStudy(page)
  const number = panel.locator('input[type=number]')
  await expect(number).toHaveCSS('appearance', 'textfield')
  await number.fill('0.25')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  await expect(panel.locator('.engine-candidate').first().locator('.engine-pv')).toBeVisible()
  await panel.locator('.engine-candidate').first().getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
  const saved = await savedStudy(page)
  expect(saved.study.branches).toHaveLength(2)
  expect(saved.study.branches.find((branch: { id: string }) => branch.id === saved.study.rootBranchId).actionIds).toEqual([])
  expect(saved.study.actions.length).toBeGreaterThan(1)
  expect(saved.study.annotations).toEqual([
    expect.objectContaining({ type: 'comment', text: expect.stringMatching(/^Kairos [a-f0-9]+, Depth \d+, /), target: { type: 'action', actionId: saved.study.actions[0].id, position: 'after' } }),
  ])
  expect(saved.cursor.recordLineId).not.toBe(0)
  expect(saved.cursor.recordActionIndex).toBe(1)
  await expect(page.locator('[data-current-record-cursor="true"]')).toHaveAttribute('data-record-row-key', `${saved.cursor.recordLineId}:cursor:1`)
  await expect(page.locator('.record-panel .record-comment').filter({ hasText: /^Kairos / })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('analysis-saved-cursor.png') })

  // Leave focus outside the engine panel before using the normal record navigation shortcut.
  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  await page.keyboard.press('BracketLeft')
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await panel.locator('.engine-candidate').first().getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
  const reused = await savedStudy(page)
  expect(reused.study.branches).toHaveLength(2)
  expect(reused.study.actions).toEqual(saved.study.actions)
  expect(reused.study.annotations).toEqual(saved.study.annotations)
  expect(reused.cursor).toEqual(saved.cursor)

  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  await page.keyboard.press('BracketLeft')
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await panel.locator('.engine-candidate').first().getByRole('button', { name: 'Insert next action only', exact: true }).click()
  const inserted = await savedStudy(page)
  expect(inserted.study.branches).toEqual(saved.study.branches)
  expect(inserted.study.actions).toEqual(saved.study.actions)
  expect(inserted.study.annotations).toEqual(saved.study.annotations)
  expect(inserted.cursor).toEqual(saved.cursor)
  expect(engineDownloads).toBe(1)
})

for (const multiBoard of [false, true]) {
  test(`inserts only the next complete ${multiBoard ? 'multi-board' : 'single-board'} action into the current line`, async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const source = multiBoard ? readFileSync(join(__dirname, '../test/fixtures/records/engine-multi-board.5dpgn'), 'utf8') : undefined
    const panel = await createStudy(page, source)
    await panel.locator('input[type=number]').fill('0.5')
    await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
    await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
    await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
    const candidate = panel.locator('.engine-candidate').first()
    if (!multiBoard) await expect(candidate.locator('.engine-pv')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('analysis-save-modes.png') })
    await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
    const saved = await savedStudy(page)
    expect(saved.study.branches).toHaveLength(1)
    expect(saved.study.actions).toHaveLength(1)
    expect(saved.study.branches[0].id).toBe(saved.study.rootBranchId)
    expect(saved.study.branches[0].actionIds).toEqual([saved.study.actions[0].id])
    expect(saved.study.actions[0].action.moves.length).toBeGreaterThanOrEqual(multiBoard ? 2 : 1)
    expect(saved.study.annotations).toEqual([
      expect.objectContaining({ type: 'comment', text: expect.stringMatching(/^Kairos [a-f0-9]+, Depth \d+, /), target: { type: 'action', actionId: saved.study.actions[0].id, position: 'after' } }),
    ])
    expect(saved.cursor.recordLineId).toBe(0)
    expect(saved.cursor.recordActionIndex).toBe(1)
    await expect(page.locator('[data-current-record-cursor="true"]')).toHaveAttribute('data-record-row-key', `${saved.cursor.recordLineId}:cursor:1`)
    await expect(page.locator('.record-panel .record-comment').filter({ hasText: /^Kairos / })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('analysis-inserted-current-line.png') })

    await page.getByRole('button', { name: 'Flip view', exact: true }).click()
    await page.keyboard.press('BracketLeft')
    await expect(panel.getByRole('status')).toHaveText('Analysis complete')
    await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
    const reused = await savedStudy(page)
    expect(reused.study.branches).toEqual(saved.study.branches)
    expect(reused.study.actions).toEqual(saved.study.actions)
    expect(reused.study.annotations).toEqual(saved.study.annotations)
    expect(reused.cursor).toEqual(saved.cursor)

    if (!multiBoard) {
      // A full save after a one-action insertion must still retain the rest of the PV.
      await page.getByRole('button', { name: 'Flip view', exact: true }).click()
      await page.keyboard.press('BracketLeft')
      await expect(panel.getByRole('status')).toHaveText('Analysis complete')
      await candidate.getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
      const full = await savedStudy(page)
      expect(full.study.branches).toHaveLength(2)
      expect(full.study.actions.length).toBeGreaterThan(2)
      expect(full.study.annotations).toHaveLength(2)
      expect(full.study.annotations.every((annotation: { text: string }) => /^Kairos [a-f0-9]+, Depth \d+, /.test(annotation.text))).toBe(true)
      expect(full.cursor.recordLineId).not.toBe(saved.cursor.recordLineId)
      expect(full.cursor.recordActionIndex).toBe(1)
    }
    expect(errors).toEqual([])
  })
}

test('inserts a branch when the current continuation differs and preserves all existing actions', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const panel = await createStudy(page, '[Mode "5D"]\n1w. (0T1)h2h3\n1b. (0T1)h7h6\n*\n')
  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  while ((await savedStudy(page)).cursor.recordActionIndex > 0) {
    const before = (await savedStudy(page)).cursor.recordActionIndex
    await page.keyboard.press('BracketLeft')
    await expect.poll(async () => (await savedStudy(page)).cursor.recordActionIndex).toBeLessThan(before)
  }
  const original = await savedStudy(page)
  expect(original.study.actions).toHaveLength(2)
  await panel.locator('input[type=number]').fill('0.5')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  const candidate = panel.locator('.engine-candidate').first()
  await expect(candidate.locator('.engine-moves')).not.toContainText('h2h3')
  await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
  const inserted = await savedStudy(page)
  expect(inserted.study.branches).toHaveLength(2)
  expect(inserted.study.branches.find((branch: { id: string }) => branch.id === original.study.rootBranchId)).toEqual(original.study.branches[0])
  expect(inserted.study.actions).toHaveLength(3)
  expect(inserted.study.actions.slice(0, 2)).toEqual(original.study.actions)
  const branch = inserted.study.branches.find((branch: { id: string }) => branch.id !== original.study.rootBranchId)
  expect(branch.actionIds).toEqual([inserted.study.actions[2].id])
  expect(inserted.study.annotations).toHaveLength(1)
  expect(inserted.study.annotations[0].text).toMatch(/^Kairos [a-f0-9]+, Depth \d+, /)
  expect(inserted.cursor.recordLineId).not.toBe(0)
  expect(inserted.cursor.recordActionIndex).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('analysis-inserted-alternative.png') })

  // Return to the original fork, then reuse the matching alternative without duplicating it.
  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  await page.keyboard.press('BracketLeft')
  await page.keyboard.press('Backslash')
  await expect.poll(async () => (await savedStudy(page)).cursor).toEqual({ recordLineId: 0, recordActionIndex: 0 })
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
  const reused = await savedStudy(page)
  expect(reused.study.branches).toEqual(inserted.study.branches)
  expect(reused.study.actions).toEqual(inserted.study.actions)
  expect(reused.study.annotations).toEqual(inserted.study.annotations)
  expect(reused.cursor).toEqual(inserted.cursor)
  expect(errors).toEqual([])
})

test('restores cached analysis and preview preferences across panel tabs and page reloads without another engine download', async ({ page }, testInfo) => {
  let engineDownloads = 0
  page.on('request', request => { if (request.url().endsWith('/kairos.wasm')) engineDownloads++ })
  const panel = await createStudy(page)
  await panel.locator('input[type=number]').fill('0.25')
  await panel.locator('select').selectOption('2')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const result = await panel.locator('.engine-candidate').first().innerText()
  const stats = await panel.locator('.engine-stats').innerText()
  const preview = panel.locator('.engine-candidate').nth(1).getByRole('button', { name: 'Preview action', exact: true })
  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  const group = page.locator('.game-side-panel-group').filter({ has: page.locator('[data-panel-tab-id="engine"]') })
  await group.getByRole('button', { name: 'Add panel', exact: true }).click()
  await page.locator('.game-panel-picker-item').filter({ hasText: 'Axis view' }).getByRole('button', { name: 'Here', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await group.locator('[data-panel-tab-id="engine"]').click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(panel.locator('.engine-candidate').first()).toHaveText(result, { useInnerText: true })
  await expect(panel.locator('.engine-stats')).toHaveText(stats)
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  expect(engineDownloads).toBe(1)

  await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('5dcol.settings') ?? '{}')
    localStorage.setItem('5dcol.settings', JSON.stringify({ ...settings, autoEnterLastRoom: true }))
  })
  await page.reload()
  const loading = page.locator('.loading-backdrop')
  await loading.or(panel).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(panel.locator('.engine-candidate').first()).toHaveText(result, { useInnerText: true })
  await expect(panel.locator('.engine-stats')).toHaveText(stats)
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.engineAnalysisOptions')!).previewRank)).toBe(2)
  await page.screenshot({ path: testInfo.outputPath('analysis-preview-restored.png') })
  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await page.reload()
  await loading.or(panel).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.engineAnalysisOptions')!).previewRank)).toBeNull()
  expect(engineDownloads).toBe(1)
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
