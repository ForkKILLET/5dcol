import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { configureTimedAnalysis, exploreLine } from './fixtures/analysis'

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
  await configureTimedAnalysis(panel)
  return panel
}

async function savedStudy(page: Page) {
  return page.evaluate(() => {
    const study = JSON.parse(localStorage.getItem('5dcol.localStudies')!).studies[0]
    return { study, cursor: JSON.parse(localStorage.getItem('5dcol.studyWorkspaces')!).workspaces[study.id].recordCursor }
  })
}

test('completes a turn in the draft, preserving move order and individual undo', async ({ page }, testInfo) => {
  const source = readFileSync(join(__dirname, '../test/fixtures/records/engine-multi-board.5dpgn'), 'utf8')
  const panel = await createStudy(page, source)
  await panel.getByRole('radiogroup', { name: 'Search limit' }).getByText('Depth', { exact: true }).click()
  await panel.locator('.engine-settings input[type=number]').fill('2')
  await panel.getByRole('button', { name: 'Analysis settings', exact: true }).click()
  const before = await savedStudy(page)
  const canvas = page.locator('.game > canvas')
  const submit = page.getByRole('button', { name: 'Submit Moves', exact: true })
  const undo = page.getByRole('button', { name: 'Undo Move', exact: true })
  // Play (2T1)Ka2 before the move on 0L.
  await canvas.click({ position: { x: 602, y: 773 } })
  await canvas.click({ position: { x: 602, y: 723 } })
  const search = panel.getByRole('button', { name: 'Find remaining moves' })
  await expect(search).toBeVisible({ timeout: 3000 })
  await search.click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const move = panel.locator('.engine-pv-action').first()
  await expect(move).toContainText('(0T1)')
  await expect(move).not.toContainText('(2T1)')
  await expect(panel.getByRole('button', { name: 'Save full line as a branch' })).toHaveCount(0)
  await move.click()
  await expect(panel.locator('.engine-preview-bar')).toBeVisible()
  await expect(submit).toBeDisabled()
  await page.screenshot({ path: testInfo.outputPath('draft-preview.png') })
  const add = panel.getByRole('button', { name: 'Add moves' }).first()
  await add.click()
  await expect(submit).toBeEnabled()
  await expect(panel.locator('.engine-preview-bar')).toHaveCount(0)
  await expect(search).toHaveCount(0)
  expect(await savedStudy(page)).toMatchObject({
    cursor: before.cursor,
    study: { actions: [], annotations: [], branches: before.study.branches },
  })
  await undo.click()
  await expect(undo).toBeEnabled()
  await expect(submit).toBeDisabled()
  await search.click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await exploreLine(panel)
  await add.click()
  await submit.click()
  await expect.poll(async () => (await savedStudy(page)).study.actions.length).toBe(1)
  const { study } = await savedStudy(page)
  expect(study.actions[0].action.moves).toMatchObject([
    { from: { l: 2, x: 0, y: 3 }, to: { l: 2, x: 0, y: 2 } },
    { from: { l: 0 } },
  ])
})

test('compares compact candidates and routes action keys exclusively to the active cursor', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('5dcol.settings', JSON.stringify({
    renderer: 'canvas', keybindings: { candidateNext: [{ code: 'KeyN' }], candidatePrevious: [{ code: 'KeyB' }] },
  })))
  const panel = await createStudy(page, '[Board "Standard"]\n1w. e4\n*')
  await expect(panel.getByText('Expand candidates by default')).toHaveCount(0)
  await panel.getByRole('radiogroup', { name: 'Lines' }).getByText('3', { exact: true }).click()
  await panel.getByRole('radiogroup', { name: 'Search limit' }).getByText('Depth', { exact: true }).click()
  await panel.locator('input[type=number]').fill('4')
  await panel.getByRole('button', { name: 'Analysis settings' }).click()
  const all = panel.locator('.engine-all')
  await all.click()
  await panel.getByRole('button', { name: 'Start analysis' }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const rows = panel.locator('.engine-candidate')
  await expect(panel.locator('.engine-compact')).toHaveCount(3)
  await expect(panel.locator('.engine-arrow[aria-pressed=true]')).toHaveCount(3)
  expect(await rows.evaluateAll(items => items.every(row => row.clientHeight < 45))).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('comparison.png') })
  const group = page.locator('.game-side-panel-group').filter({ has: panel })
  const handle = (await group.locator('.game-side-panel-group-resize-handle--after').boundingBox())!
  await page.mouse.move(handle.x + 30, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 30, handle.y - 240)
  await page.mouse.up()
  await expect.poll(async () => Math.round((await group.boundingBox())!.height)).toBe(200)
  const dot = rows.first().locator('.engine-arrow')
  const dotStyle = () => dot.evaluate(button => {
    const style = getComputedStyle(button, '::before')
    return { fill: style.backgroundColor, border: style.borderColor, transform: style.transform }
  })
  const enabled = await dotStyle()
  await dot.click()
  await expect(all).toHaveAttribute('aria-pressed', 'mixed')
  await expect(rows.first()).toHaveClass(/engine-hover/)
  await expect(rows.first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const hover = await dotStyle()
  expect(hover).toMatchObject({ border: enabled.border, transform: 'none' })
  expect(hover.fill).not.toBe(enabled.fill)
  expect(hover.fill).not.toBe('rgba(0, 0, 0, 0)')

  const strip = rows.first().locator('.engine-moves')
  await strip.hover()
  await page.mouse.wheel(0, 120)
  await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  await expect.poll(() => panel.locator('.engine-results').evaluate(el => el.scrollTop)).toBe(0)
  await page.mouse.wheel(0, -120)
  await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBe(0)
  await page.mouse.move(1, 1)
  expect((await dotStyle()).fill).toBe('rgba(0, 0, 0, 0)')
  const before = await savedStudy(page)
  await rows.first().locator('.engine-move button').first().click()
  const previewBar = panel.locator('.engine-preview-bar')
  await expect(page.locator('.engine-preview-notice')).toHaveCount(0)
  await expect(previewBar).toContainText('Preview 1/')
  await page.keyboard.press('[')
  await expect(previewBar).toContainText('Preview 0/')
  await page.keyboard.press('[')
  await expect(previewBar).toContainText('Preview 0/')
  await page.keyboard.press(']')
  await expect(previewBar).toContainText('Preview 1/')
  await expect(panel.locator('.engine-compact')).toHaveCount(2)
  await expect(rows.first().locator('.engine-explore')).toHaveCount(0)
  await exploreLine(panel, 1)
  await expect(rows.first()).toHaveClass(/engine-compact/)
  await expect(rows.nth(1).locator('.engine-cursor').nth(1)).toHaveAttribute('aria-current', 'step')
  await page.keyboard.press('b')
  await expect(rows.first().locator('.engine-cursor--current')).toHaveCount(1)
  await page.keyboard.press('n')
  await expect(rows.nth(1).locator('.engine-pv-action--current')).toHaveCount(1)
  await page.keyboard.press('b')
  await expect(rows.first().locator('.engine-pv-action--current')).toHaveCount(1)
  await expect(panel.locator('.engine-compact')).toHaveCount(2)
  await rows.first().locator('.engine-cursor').nth(2).click()
  await expect(previewBar).toContainText('Preview 2/')
  await expect(rows.first().locator('.engine-cursor--current')).toBeInViewport()
  expect(await panel.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('minimum-height.png') })
  expect(await savedStudy(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(previewBar).toHaveCount(0)
  await expect(panel.locator('.engine-compact')).toHaveCount(3)
  await expect(panel.locator('.engine-cursor')).toHaveCount(0)
  await expect(panel.locator('.engine-arrow[aria-pressed=true]')).toHaveCount(2)
  await page.keyboard.press('[')
  await expect.poll(async () => (await savedStudy(page)).cursor).not.toEqual(before.cursor)
  await page.locator('.record-navigation button').last().click()
  await expect.poll(async () => (await savedStudy(page)).cursor).toEqual(before.cursor)
})

test('keeps the analysis header stable and styles candidate actions like the record', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const panel = await createStudy(page, '[Board "Standard"]\n1w. e4\n*')
  await panel.getByRole('radiogroup', { name: 'Search limit' }).getByText('Depth', { exact: true }).click()
  await panel.locator('.engine-settings input[type=number]').fill('4')
  await panel.getByRole('button', { name: 'Analysis settings', exact: true }).click()
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const candidate = panel.locator('.engine-candidate').first()
  const actions = candidate.locator('.engine-pv-action')
  await expect(actions.first()).toHaveText(/^1b\./)
  await expect(actions.nth(1)).toHaveText(/^2w\./)
  const white = page.locator('.record-row--white').first()
  const palette = await white.evaluate(element => {
    const sample = document.createElement('span')
    sample.style.background = 'var(--record-black-bg)'
    sample.style.color = 'var(--record-black-text)'
    element.appendChild(sample)
    const colors = {
      black: { background: getComputedStyle(sample).backgroundColor, text: getComputedStyle(sample).color },
      white: { background: getComputedStyle(element).backgroundColor, text: getComputedStyle(element).color },
    }
    sample.remove()
    return colors
  })
  await expect(actions.first()).toHaveCSS('background-color', palette.black.background)
  await expect(actions.first()).toHaveCSS('color', palette.black.text)
  await expect(actions.nth(1)).toHaveCSS('background-color', palette.white.background)
  await expect(actions.nth(1)).toHaveCSS('color', palette.white.text)

  const group = page.locator('.game-side-panel-group').filter({ has: panel })
  for (const width of [400, 320, 300]) {
    const handle = group.locator('.game-side-panel-group-width-resize-handle')
    const box = (await handle.boundingBox())!
    const current = (await group.boundingBox())!.width
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + width - current, box.y + box.height / 2)
    await page.mouse.up()
    await expect.poll(async () => Math.round((await group.boundingBox())!.width)).toBe(width)
    const layout = await panel.evaluate(element => {
      const toolbar = element.querySelector<HTMLElement>('.engine-toolbar')!
      const score = element.querySelector<HTMLElement>('.engine-main-score')!
      const stats = element.querySelector<HTMLElement>('.engine-stats')!
      const name = element.querySelector<HTMLElement>('.engine-name')!
      const samples = [
        ['cp 0', 'Depth 1/10'],
        ['cp -52', 'Depth 5/10 · 3.6万 n/s'],
        ['cp +12345', 'Depth 10/10 · 999.9M n/s'],
        ['>= cp -123456', 'Depth 64/64 · 999.9M n/s'],
      ]
      const original = [score.textContent, stats.textContent]
      const measurements = samples.map(([value, progress]) => {
        score.textContent = value!
        stats.textContent = progress!
        const buttons = [...toolbar.querySelectorAll<HTMLElement>('.game-button')].map(button => button.getBoundingClientRect())
        return {
          toolbarHeight: toolbar.getBoundingClientRect().height,
          statsHeight: stats.getBoundingClientRect().height,
          statsWidth: stats.clientWidth,
          statsScrollWidth: stats.scrollWidth,
          statsTop: stats.getBoundingClientRect().top,
          nameLeft: name.getBoundingClientRect().left,
          buttons: buttons.map(button => [button.x, button.y]),
          separateStats: stats.getBoundingClientRect().top >= Math.max(...buttons.map(button => button.bottom), score.getBoundingClientRect().bottom),
          fits: element.scrollWidth <= element.clientWidth,
        }
      })
      score.textContent = original[0]!
      stats.textContent = original[1]!
      return measurements
    })
    expect(layout.every(sample => sample.separateStats && sample.fits && sample.statsScrollWidth <= sample.statsWidth)).toBe(true)
    expect(new Set(layout.map(sample => JSON.stringify([sample.toolbarHeight, sample.statsHeight, sample.statsTop, sample.nameLeft, sample.buttons]))).size).toBe(1)
    await page.screenshot({ path: testInfo.outputPath(`engine-header-${width}.png`) })
  }

  await actions.first().click()
  await expect(actions.first()).toHaveClass(/engine-pv-action--current/)
  await expect(panel.locator('.engine-preview-bar')).toContainText('Preview 1/')
  await expect(actions.first()).toHaveCSS('background-color', palette.black.background)
  await page.locator('.game-side-panel-group').filter({ has: page.locator('.record-panel') }).getByRole('button', { name: 'Close panel', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(panel).toBeVisible()
  await actions.first().click()
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('engine-blocks-mobile.png') })
  expect(errors).toEqual([])
})

test('browses candidates without changing the saved tree or cursor, then deepens using the same runtime', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  let downloads = 0
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) downloads++ })
  const panel = await createStudy(page)
  await panel.getByRole('radiogroup', { name: 'Search limit' }).getByText('Depth', { exact: true }).click()
  await panel.locator('.engine-settings input[type=number]').fill('4')
  await panel.getByRole('button', { name: 'Analysis settings', exact: true }).click()
  await expect(panel.locator('.engine-settings')).toHaveCount(0)
  const before = await savedStudy(page)
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const candidate = panel.locator('.engine-candidate').first()
  await expect(candidate.locator('.engine-pv-action').first()).not.toContainText('g1f3')
  const book = panel.locator('.engine-book')
  await book.locator('summary').click()
  const score = await panel.locator('.engine-main-score').textContent()
  await expect(book.locator('.engine-book-move')).toHaveCount(3)
  await expect(book.locator('.engine-book-move').first()).toContainText('Nf3')
  await book.locator('.engine-book-move').first().click()
  await expect(panel.locator('.engine-preview-bar')).toContainText('Preview 1/1')
  await expect(panel.locator('.engine-main-score')).toHaveText(score!)
  expect(await savedStudy(page)).toEqual(before)
  await page.screenshot({ path: testInfo.outputPath('engine-opening.png') })
  await book.locator('.engine-book-move').first().click()
  await expect(panel.locator('.engine-preview-bar')).toHaveCount(0)
  await book.locator('summary').click()
  await expect(candidate).toHaveClass(/engine-compact/)
  const canvasBefore = await page.locator('.game > canvas').screenshot()
  await exploreLine(panel)
  await expect(panel.locator('.engine-preview-bar')).toContainText('Preview 1/')
  await expect(page.getByRole('button', { name: 'Submit Moves', exact: true })).toBeDisabled()
  await panel.getByRole('button', { name: 'Next preview action', exact: true }).click()
  await expect(panel.locator('.engine-preview-bar')).toContainText('Preview 2/')
  expect(await savedStudy(page)).toEqual(before)
  expect(await page.locator('.game > canvas').screenshot()).not.toEqual(canvasBefore)
  expect(downloads).toBe(1)
  await page.waitForTimeout(400)
  await page.screenshot({ path: testInfo.outputPath('engine-candidate-preview.png') })
  await panel.getByRole('button', { name: 'Exit candidate preview', exact: true }).click()
  await expect(candidate).toHaveClass(/engine-compact/)
  await expect(panel.locator('.engine-preview-bar')).toHaveCount(0)
  expect(await savedStudy(page)).toEqual(before)
  await panel.getByRole('button', { name: 'Go deeper', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 35_000 })
  await expect(panel.locator('.engine-stats')).toContainText('/6')
  expect(downloads).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('engine-compact-desktop.png') })
  await page.locator('.record-panel').getByRole('button', { name: 'Analyse this branch', exact: true }).click()
  await expect(panel.locator('.engine-batch')).toHaveAttribute('open', '')
  await expect(panel.locator('.engine-curve-point')).toHaveCount(1)
  expect(await savedStudy(page)).toEqual(before)
  expect(errors).toEqual([])
})

test('requests analysis of a side branch without moving the record cursor and can reopen the record independently', async ({ page }, testInfo) => {
  const panel = await createStudy(page, '[Board "Standard"]\n1w. e4\n(1b. e6\n2w. Nf3)\n1b. e5\n*')
  const before = await savedStudy(page)
  const side = before.study.branches.find((branch: { id: string }) => branch.id !== before.study.rootBranchId)
  const block = page.locator('.record-panel [data-record-branch-line-id]').first()
  await block.locator('.record-branch-rail').first().click()
  await block.locator('.record-branch-toolbar').first().getByRole('button', { name: 'Analyse this branch', exact: true }).click()
  await expect(panel.locator('.engine-batch')).toHaveAttribute('open', '')
  await expect(panel.locator('.engine-curve-point')).toHaveCount(side.actionIds.length + 1)
  expect(await savedStudy(page)).toEqual(before)
  await page.screenshot({ path: testInfo.outputPath('engine-requested-branch.png') })
  await panel.locator('.engine-curve-point').nth(1).click()
  await expect.poll(async () => (await savedStudy(page)).cursor.recordLineId).not.toBe(before.cursor.recordLineId)
  const selected = await savedStudy(page)
  expect(selected.study.actions).toEqual(before.study.actions)
  await page.locator('.game-side-panel-group').filter({ has: page.locator('.record-panel') }).getByRole('button', { name: 'Close panel', exact: true }).click()
  await expect(panel).toBeVisible()
  await panel.getByTitle('Locate in record', { exact: true }).click()
  await expect(page.locator('.record-panel')).toBeVisible()
  expect((await savedStudy(page)).cursor).toEqual(selected.cursor)
})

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
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) engineDownloads++ })
  const panel = await createStudy(page)
  expect(engineDownloads).toBe(0)
  await panel.locator('input[type=number]').fill('0.5')
  await panel.getByRole('radiogroup', { name: 'Lines' }).getByText('2', { exact: true }).click()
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
  await expect(preview).toHaveClass('engine-arrow')
  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await purplePixels(page, await page.screenshot({ clip }))).toBeGreaterThan(before + 30)
  await page.screenshot({ path: testInfo.outputPath('analysis-desktop.png') })

  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await page.mouse.move(1, 1)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(await purplePixels(page, await page.screenshot({ clip }))).toBeLessThanOrEqual(before + 30)
  await preview.press('Enter')
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  const otherPreview = panel.locator('.engine-candidate').nth(1).getByRole('button', { name: 'Preview action', exact: true })
  await otherPreview.click()
  await expect(otherPreview).toHaveAttribute('aria-pressed', 'true')
  await expect(preview).toHaveAttribute('aria-pressed', 'true')

  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: center.x + 16, y: center.y + 80 } })
  await canvas.click({ position: { x: center.x + 16, y: center.y + 16 } })
  await expect(panel.getByRole('status')).toHaveText('Paused: unsubmitted moves')
  await expect(panel.locator('.engine-candidate')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo Move', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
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
    await exploreLine(panel)
    await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
    await expect.poll(async () => (await savedStudy(page)).study.actions.length).toBe(count)
    await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
    await expect(preview).toHaveAttribute('aria-pressed', 'true')
    expect((await savedStudy(page)).study.branches).toHaveLength(1)
  }
  await page.screenshot({ path: testInfo.outputPath('analysis-continuous-preview.png') })

  await panel.getByRole('radiogroup', { name: 'Lines' }).getByText('2', { exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const otherPreview = panel.locator('.engine-candidate').nth(1).getByRole('button', { name: 'Preview action', exact: true })
  await otherPreview.click()
  await expect(otherPreview).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('radiogroup', { name: 'Lines' }).getByText('1', { exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await expect(preview).toHaveAttribute('aria-pressed', 'true')

  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await exploreLine(panel)
  await candidate.getByRole('button', { name: 'Insert next action only', exact: true }).click()
  await expect.poll(async () => (await savedStudy(page)).study.actions.length).toBe(3)
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.engineAnalysisOptions')!).arrows)).not.toContain(1)
  expect(errors).toEqual([])
})

test('saves and jumps to the first action, then reuses an identical branch', async ({ page }, testInfo) => {
  let engineDownloads = 0
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) engineDownloads++ })
  const panel = await createStudy(page)
  const number = panel.locator('input[type=number]')
  await expect(number).toHaveCSS('appearance', 'textfield')
  await number.fill('0.25')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  await exploreLine(panel)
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
  await exploreLine(panel)
  await panel.locator('.engine-candidate').first().getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
  const reused = await savedStudy(page)
  expect(reused.study.branches).toHaveLength(2)
  expect(reused.study.actions).toEqual(saved.study.actions)
  expect(reused.study.annotations).toEqual(saved.study.annotations)
  expect(reused.cursor).toEqual(saved.cursor)

  await page.getByRole('button', { name: 'Flip view', exact: true }).click()
  await page.keyboard.press('BracketLeft')
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await exploreLine(panel)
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
    await exploreLine(panel)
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
    await exploreLine(panel)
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
      await exploreLine(panel)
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
  await exploreLine(panel)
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
  await exploreLine(panel)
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
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) engineDownloads++ })
  const panel = await createStudy(page)
  await panel.locator('input[type=number]').fill('0.25')
  await panel.getByRole('radiogroup', { name: 'Lines' }).getByText('2', { exact: true }).click()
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
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.engineAnalysisOptions')!).arrows)).toEqual([2])
  await page.screenshot({ path: testInfo.outputPath('analysis-preview-restored.png') })
  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  await page.reload()
  await loading.or(panel).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(preview).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.engineAnalysisOptions')!).arrows)).not.toContain(1)
  expect(engineDownloads).toBe(1)
})

test('can cancel during engine loading and start a new search', async ({ page }) => {
  const panel = await createStudy(page)
  let release: (() => void) | undefined
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), async route => {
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
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), route => route.abort())
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis failed')
  await expect(panel.getByRole('alert')).toContainText('Could not load the engine.')
  await page.unrouteAll({ behavior: 'wait' })
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
})
