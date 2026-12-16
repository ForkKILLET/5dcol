import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

test.setTimeout(60_000)

async function enter(page: Page) {
  const loading = page.locator('.loading-backdrop')
  await loading.or(page.locator('.main-menu')).or(page.locator('.toolbar-secondary')).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
}

async function createGame(page: Page, human: 'White' | 'Black', source?: string, screenshot?: string, fixed = false) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('engine-versus-seeded')) return
    sessionStorage.setItem('engine-versus-seeded', '1')
    localStorage.setItem('5dcol.settings', JSON.stringify({ autoEnterLastRoom: true }))
  })
  await page.goto('/')
  await enter(page)
  await page.locator('.main-menu').getByRole('button', { name: 'Versus', exact: true }).click()
  await page.locator('.versus-page').getByRole('button', { name: 'Create', exact: true }).click()
  const create = page.locator('.versus-create-panel')
  await create.locator('input').first().fill('Engine versus regression')
  const settings = create.locator('.local-opponent-settings')
  await settings.getByText('Engine', { exact: true }).first().click()
  await expect(settings.getByText('Engine', { exact: true })).toHaveCount(2)
  await settings.getByText(human, { exact: true }).click()
  const skill = settings.getByRole('slider', { name: 'Skill level' })
  await skill.press('Home')
  await skill.press('ArrowRight')
  await expect(skill).toHaveAttribute('aria-valuenow', '2')
  await expect(settings.locator('input[type=number]')).toHaveCount(0)
  if (fixed) {
    await settings.locator('.opponent-advanced > summary').click()
    await settings.getByRole('radiogroup', { name: 'Time management' }).getByText('Fixed per action').click()
    await settings.locator('input[type=number]').fill('0.25')
    await settings.getByTitle('Opening book', { exact: true }).click()
    await expect(settings.getByRole('checkbox', { name: 'Opening book' })).not.toBeChecked()
  }
  if (source) {
    await create.getByText('Import PGN/FEN', { exact: true }).click()
    await create.locator('textarea').fill(source)
  }
  if (screenshot) {
    await create.locator('.versus-create-panel__body').evaluate(element => { element.scrollTop = 0 })
    await page.screenshot({ path: screenshot })
  }
  await create.getByRole('button', { name: 'Create', exact: true }).click()
  const panel = page.locator('.engine-opponent-panel')
  await expect(panel).toBeVisible()
  return panel
}

async function boardPixels(page: Page) {
  const screenshot = await page.locator('.game > canvas').screenshot()
  return page.evaluate(async data => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 150 && pixels[i + 1] > 90 && pixels[i] > pixels[i + 1] * 1.1 && pixels[i + 2] < pixels[i] * 0.85) count++
    }
    return count
  }, screenshot.toString('base64'))
}

async function savedGame(page: Page) {
  return page.evaluate(() => {
    const game = JSON.parse(localStorage.getItem('5dcol.localVersusGames')!).games[0]
    const state = JSON.parse(localStorage.getItem(game.storageKey) ?? 'null')
    return { opponent: game.opponent, actions: state?.actions ?? [], pendingMoves: state?.pendingMoves ?? [], player: state?.player }
  })
}

test('keeps fixed thinking time and opening book controls in advanced settings', async ({ page }, testInfo) => {
  const panel = await createGame(page, 'White', undefined, testInfo.outputPath('engine-versus-advanced.png'), true)
  await expect(panel.getByRole('status')).toHaveText('Your turn')
  expect((await savedGame(page)).opponent).toMatchObject({ skillLevel: 2, timeMode: 'fixed', movetime: 250, book: false })
})

test('updates a pinned opponent only on request and preserves the paused game', async ({ page }, testInfo) => {
  const panel = await createGame(page, 'Black')
  await expect(panel.getByRole('status')).toHaveText('Your turn', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Pause engine' }).click()
  const before = await savedGame(page)
  expect(before.actions).toHaveLength(1)
  expect(before.opponent.paused).toBe(true)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded-old-build')) return
    sessionStorage.setItem('seeded-old-build', '1')
    const key = '5dcol.localVersusGames'
    const saved = JSON.parse(localStorage.getItem(key)!)
    saved.games[0].opponent.build = 'previous-build'
    localStorage.setItem(key, JSON.stringify(saved))
  })
  await page.reload()
  await enter(page)
  await expect(panel.getByRole('alert')).toHaveText('The saved engine version is unavailable.')
  expect((await savedGame(page)).opponent.build).toBe('previous-build')
  const upgrade = panel.getByRole('button', { name: /^Use Kairos / })
  await expect(upgrade).toBeVisible()
  await panel.screenshot({ path: testInfo.outputPath('upgrade-opponent.png') })
  await upgrade.click()
  await expect(panel.getByRole('status')).toHaveText('Engine paused')
  await expect(upgrade).toHaveCount(0)
  expect(await savedGame(page)).toEqual(before)
  await page.reload()
  await enter(page)
  await expect(panel.getByRole('status')).toHaveText('Engine paused')
  await expect(upgrade).toHaveCount(0)
  expect(await savedGame(page)).toEqual(before)
})

test('pauses loading, persists the pause, then restores the correct human turn without replaying it', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  let release: (() => void) | undefined
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), async route => {
    await new Promise<void>(resolve => { release = resolve })
    await route.abort().catch(error => { if (!String(error).includes('already handled')) throw error })
  })
  const panel = await createGame(page, 'Black')
  await expect.poll(() => Boolean(release)).toBe(true)
  await expect(page.getByRole('button', { name: 'Submit Moves', exact: true })).toBeDisabled()
  await panel.getByRole('button', { name: 'Pause engine', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Engine paused')
  expect((await savedGame(page)).opponent.paused).toBe(true)
  release?.()
  await page.unrouteAll({ behavior: 'wait' })
  await page.reload()
  await enter(page)
  await expect(panel.getByRole('status')).toHaveText('Engine paused')
  expect((await savedGame(page)).actions).toHaveLength(0)
  await panel.getByRole('button', { name: 'Resume engine', exact: true }).click()
  await expect.poll(async () => (await savedGame(page)).actions.length).toBe(1)
  await expect(panel.getByRole('status')).toHaveText('Your turn')
  const state = await savedGame(page)
  expect(state.player).toBe(1)
  expect(state.pendingMoves).toEqual([])
  expect(state.opponent).toMatchObject({ type: 'engine', provider: 'kairos-wasm', player: 0, skillLevel: 2, timeMode: 'automatic', book: true, paused: false })
  await page.screenshot({ path: testInfo.outputPath('engine-versus-desktop.png') })
  expect(await boardPixels(page)).toBeGreaterThan(1000)

  let downloads = 0
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) downloads++ })
  await page.reload()
  await enter(page)
  await expect(panel.getByRole('status')).toHaveText('Your turn')
  expect((await savedGame(page)).actions).toHaveLength(1)
  expect(downloads).toBe(0)
  expect(errors).toEqual([])
})

test('replies after a human submission even when the engine panel is closed', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const panel = await createGame(page, 'White')
  await expect(panel.getByRole('status')).toHaveText('Your turn')
  await page.locator('.game-side-panel-group').filter({ has: panel }).getByRole('button', { name: 'Close panel', exact: true }).click()
  const center = await page.evaluate(() => ({
    x: (document.querySelector('.game-side-panel-stack--left')!.getBoundingClientRect().right + document.querySelector('.record-panel')!.getBoundingClientRect().left) / 2,
    y: innerHeight / 2,
  }))
  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: center.x + 16, y: center.y + 80 } })
  await canvas.click({ position: { x: center.x + 16, y: center.y + 16 } })
  const submit = page.getByRole('button', { name: 'Submit Moves', exact: true })
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect.poll(async () => (await savedGame(page)).actions.length).toBe(2)
  expect((await savedGame(page)).player).toBe(0)
  expect(errors).toEqual([])
})

test('offers retry and manual takeover after an engine download failure', async ({ page }) => {
  await page.route(url => url.pathname.endsWith('/assets/engines/kairos/kairos.wasm'), route => route.abort())
  const panel = await createGame(page, 'Black')
  await expect(panel.getByRole('status')).toHaveText('Engine turn failed')
  await expect(panel.getByRole('alert')).toContainText('Could not load the engine.')
  await panel.getByRole('button', { name: 'Retry engine turn', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Engine turn failed')
  await panel.getByRole('button', { name: 'Play both sides', exact: true }).click()
  await expect(panel).toHaveCount(0)
  expect((await savedGame(page)).opponent).toEqual({ type: 'human' })
  expect((await savedGame(page)).actions).toEqual([])
})

test('plays one complete multi-board action and fits on mobile', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // Pause in the first playback DOM update, before a fast browser can finish the action.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const panel = document.querySelector('.engine-opponent-panel')
      if (panel?.querySelector('[role=status]')?.textContent !== 'Playing moves...') return
      observer.disconnect()
      panel.querySelector<HTMLButtonElement>('button[aria-label="Pause engine"]')!.click()
    })
    observer.observe(document, { childList: true, characterData: true, subtree: true })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  const source = readFileSync(join(__dirname, '../test/fixtures/records/engine-multi-board.5dpgn'), 'utf8')
  const panel = await createGame(page, 'Black', source, testInfo.outputPath('engine-versus-create-mobile.png'))
  // The independent right-hand stack otherwise covers the left-hand controls on a narrow viewport.
  await page.locator('.game-side-panel-stack--right').getByRole('button', { name: 'Close panel', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Engine paused', { timeout: 30_000 })
  expect((await savedGame(page)).actions).toHaveLength(0)
  expect((await savedGame(page)).pendingMoves).toEqual([])
  await panel.getByRole('button', { name: 'Resume engine', exact: true }).click()
  await expect.poll(async () => (await savedGame(page)).actions.length).toBe(1)
  const state = await savedGame(page)
  expect(state.actions[0].moves.length).toBeGreaterThanOrEqual(2)
  expect(state.pendingMoves).toEqual([])
  const size = await panel.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth, right: element.getBoundingClientRect().right }))
  expect(size.scrollWidth).toBeLessThanOrEqual(size.width)
  expect(size.right).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('engine-versus-mobile.png') })
  expect(await boardPixels(page)).toBeGreaterThan(1000)
  expect(errors).toEqual([])
})
