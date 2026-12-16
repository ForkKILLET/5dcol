import type { APIRequestContext, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { importGameState } from '../packages/core/src/fiveDPGN'
import type { StudyRoomEvent } from '../packages/shared/src/protocol'
import { test, expect } from './fixtures/backend'
import { configureTimedAnalysis } from './fixtures/analysis'

test.setTimeout(90_000)

async function createRoom(request: APIRequestContext, backendURL: string) {
  const response = await request.post(`${backendURL}/studies`, { data: { name: 'Engine online E2E', private: false, nickname: 'Owner' } })
  expect(response.ok()).toBe(true)
  return response.json()
}

async function state(request: APIRequestContext, backendURL: string, id: string) {
  return (await request.get(`${backendURL}/studies/${id}/state`)).json()
}

async function openStudy(page: Page, serverAddress: string, roomId: string, userId: string) {
  await page.addInitScript(({ serverAddress, roomId, userId }) => {
    if (sessionStorage.getItem('online-engine-seeded')) return
    sessionStorage.setItem('online-engine-seeded', '1')
    localStorage.setItem('5dcol.settings', JSON.stringify({ autoEnterLastRoom: true }))
    localStorage.setItem('5dcol.matchUserId', userId)
    localStorage.setItem('5dcol.lastRoom', JSON.stringify({ kind: 'online-study', serverAddress, roomId, updatedAt: Date.now() }))
  }, { serverAddress, roomId, userId })
  await page.goto('/')
  const loading = page.locator('.loading-backdrop')
  await loading.or(page.locator('.toolbar-secondary')).first().waitFor({ state: 'visible' })
  if (await loading.isVisible()) await loading.getByRole('button').click({ timeout: 30_000 })
  await expect(page.locator('.toolbar-secondary')).toBeVisible()
  await expect(page.getByText('Online study - Saved', { exact: true })).toBeVisible()
}

async function openEngine(page: Page) {
  await page.getByRole('button', { name: 'Add panel', exact: true }).first().click()
  await page.locator('.game-panel-picker-item').filter({ hasText: 'Engine' }).getByRole('button', { name: 'Left', exact: true }).click()
  for (const id of ['chat', 'members', 'minimap']) {
    const group = page.locator('.game-side-panel-group').filter({ has: page.locator(`[data-panel-tab-id="${id}"]`) })
    if (await group.count()) await group.getByRole('button', { name: 'Close panel', exact: true }).click()
  }
  const panel = page.locator('.engine-panel')
  await expect(panel).toBeVisible()
  await configureTimedAnalysis(panel)
  return panel
}

async function cursor(page: Page) {
  return page.evaluate(() => {
    const values = JSON.parse(localStorage.getItem('5dcol.studyWorkspaces')!).workspaces
    return (Object.values(values)[0] as { recordCursor: { recordLineId: number, recordActionIndex: number } }).recordCursor
  })
}

test('keeps draft completion private until the whole turn is submitted', async ({ page, request, backendURL }, testInfo) => {
  const source = readFileSync(join(__dirname, '../test/fixtures/records/engine-multi-board.5dpgn'), 'utf8')
  const document = {
    id: 'draft', title: 'Draft', initialMultiverse: importGameState(source).initialMultiverse,
    rootBranchId: 'root', branches: [{ id: 'root', parent: null, actionIds: [], createdAt: 1 }],
    actions: [], annotations: [], createdAt: 1, updatedAt: 1,
  }
  const response = await request.post(`${backendURL}/studies`, { data: { name: 'Draft', nickname: 'Owner', private: false, document } })
  expect(response.ok()).toBe(true)
  const { room, user } = await response.json()
  await openStudy(page, backendURL, room.id, user.id)
  const panel = await openEngine(page)
  await panel.getByRole('button', { name: 'Analysis settings', exact: true }).click()
  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: 602, y: 773 } })
  await canvas.click({ position: { x: 602, y: 723 } })
  const search = panel.getByRole('button', { name: 'Find remaining moves' })
  await expect(search).toBeVisible({ timeout: 3000 })
  await search.click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await page.locator('.game-side-panel-group').filter({ has: page.locator('.record-panel') }).getByRole('button', { name: 'Close panel', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(panel).toBeVisible()
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('draft-mobile.png') })
  await panel.getByRole('button', { name: 'Add moves' }).first().click()
  const submit = page.getByRole('button', { name: 'Submit Moves', exact: true })
  await expect(submit).toBeEnabled()
  await expect(submit).toBeInViewport({ ratio: 1 })
  expect((await state(request, backendURL, room.id)).room.version).toBe(0)
  await submit.click()
  await expect.poll(async () => (await state(request, backendURL, room.id)).room.version).toBe(1)
  const saved = (await state(request, backendURL, room.id)).room.document
  expect(saved.actions).toHaveLength(1)
  expect(saved.actions[0].action.moves).toMatchObject([{ from: { l: 2 } }, { from: { l: 0 } }])
  expect(saved.annotations).toEqual([])
})

test('keeps analysis local and shares complete lines or single actions atomically with server authorship', async ({ page, browser, request, backendURL }, testInfo) => {
  let holdAck = false
  let releaseAck: (() => void) | null = null
  await page.routeWebSocket(url => url.pathname.includes('/studies/'), route => {
    const server = route.connectToServer()
    server.onMessage(message => {
      const event: StudyRoomEvent = JSON.parse(String(message))
      if (holdAck && event.type === 'analysis-saved') {
        holdAck = false
        releaseAck = () => route.send(message)
      }
      else route.send(message)
    })
  })
  const created = await createRoom(request, backendURL)
  const joined = await (await request.post(`${backendURL}/studies/${created.room.id}/join`, { data: { nickname: 'Observer' } })).json()
  const observerContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  const observer = await observerContext.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  observer.on('pageerror', error => errors.push(error.message))
  let observerDownloads = 0
  observer.on('request', request => { if (new URL(request.url()).pathname.endsWith('/kairos.wasm')) observerDownloads++ })
  try {
    await openStudy(page, backendURL, created.room.id, created.user.id)
    await openStudy(observer, backendURL, created.room.id, joined.user.id)
    const panel = await openEngine(page)
    await panel.locator('input[type=number]').fill('0.5')
    await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
    await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
    await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
    const candidate = panel.locator('.engine-candidate').first()
    await candidate.getByRole('button', { name: 'Preview action', exact: true }).click()
    expect((await state(request, backendURL, created.room.id)).room.version).toBe(0)
    expect(observerDownloads).toBe(0)
    await candidate.getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
    await expect.poll(async () => (await state(request, backendURL, created.room.id)).room.version).toBe(1)
    const saved = (await state(request, backendURL, created.room.id)).room
    expect(saved.document.branches).toHaveLength(2)
    expect(saved.document.actions.length).toBeGreaterThan(1)
    expect(saved.document.actions.every((node: { authorId: string }) => node.authorId === created.user.id)).toBe(true)
    expect(saved.document.annotations).toEqual([expect.objectContaining({ type: 'comment', authorId: created.user.id, text: expect.stringMatching(/^Kairos /) })])
    await expect(observer.locator('.record-panel')).toContainText('Kairos')
    await expect.poll(async () => (await cursor(page)).recordActionIndex).toBe(1)
    expect((await cursor(observer)).recordActionIndex).toBe(0)
    expect(observerDownloads).toBe(0)
    await page.screenshot({ path: testInfo.outputPath('online-analysis-saved.png') })

    await page.getByRole('button', { name: 'Flip view', exact: true }).click()
    await page.keyboard.press('BracketLeft')
    await expect(panel.getByRole('status')).toHaveText('Analysis complete')
    await candidate.getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
    await expect.poll(async () => (await cursor(page)).recordActionIndex).toBe(1)
    const reused = (await state(request, backendURL, created.room.id)).room
    expect(reused.version).toBe(1)
    expect(reused.document).toEqual(saved.document)

    await page.getByRole('button', { name: 'Flip view', exact: true }).click()
    await page.keyboard.press('BracketLeft')
    await expect(panel.getByRole('status')).toHaveText('Analysis complete')
    holdAck = true
    await candidate.getByRole('button', { name: 'Save full line as a branch', exact: true }).click()
    await expect.poll(() => releaseAck !== null).toBe(true)
    await expect(page.locator('.online-status')).toContainText('Saving')
    await page.getByRole('button', { name: 'Flip view', exact: true }).click()
    await page.keyboard.press('BracketRight')
    await page.keyboard.press('BracketRight')
    await expect.poll(async () => (await cursor(page)).recordActionIndex).toBe(2)
    releaseAck!()
    await expect(page.locator('.online-status')).toHaveText('Online study - Saved')
    expect((await cursor(page)).recordActionIndex).toBe(2)
    expect((await state(request, backendURL, created.room.id)).room.version).toBe(1)

    const observerPanel = await openEngine(observer)
    await observerPanel.locator('input[type=number]').fill('0.5')
    await observerPanel.getByRole('button', { name: 'Start analysis', exact: true }).click()
    await expect(observerPanel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
    await observerPanel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
    await observerPanel.locator('.engine-candidate').first().getByRole('button', { name: 'Insert next action only', exact: true }).click()
    await expect.poll(async () => (await state(request, backendURL, created.room.id)).room.version).toBe(2)
    const inserted = (await state(request, backendURL, created.room.id)).room
    expect(inserted.document.branches).toHaveLength(2)
    const root = inserted.document.branches.find((branch: { id: string }) => branch.id === inserted.document.rootBranchId)
    expect(root.actionIds).toHaveLength(1)
    expect(inserted.document.actions.find((node: { id: string }) => node.id === root.actionIds[0]).authorId).toBe(joined.user.id)
    expect(inserted.document.annotations).toHaveLength(2)
    expect(inserted.members.find((member: { userId: string }) => member.userId === joined.user.id).role).toBe('editor')
    await expect.poll(async () => (await cursor(observer)).recordActionIndex).toBe(1)
    expect((await cursor(observer)).recordLineId).toBe(0)
    expect(errors).toEqual([])
  }
  finally { await observerContext.close() }
})

test('allows personal analysis on an older server while disabling unsupported shared saves', async ({ page, request, backendURL }, testInfo) => {
  const created = await createRoom(request, backendURL)
  await page.routeWebSocket(url => url.pathname.includes('/studies/'), route => {
    const server = route.connectToServer()
    server.onMessage(message => {
      const event = JSON.parse(String(message))
      if (event.type === 'study-state') delete event.capabilities
      route.send(JSON.stringify(event))
    })
  })
  await openStudy(page, backendURL, created.room.id, created.user.id)
  const panel = await openEngine(page)
  await panel.locator('input[type=number]').fill('0.25')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  const candidate = panel.locator('.engine-candidate').first()
  await expect(candidate.getByRole('button', { name: 'Save full line as a branch', exact: true })).toBeDisabled()
  await expect(candidate.getByRole('button', { name: 'Insert next action only', exact: true })).toBeDisabled()
  await candidate.getByRole('button', { name: 'Preview action', exact: true }).click()
  await expect(candidate.getByRole('button', { name: 'Preview action', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect((await state(request, backendURL, created.room.id)).room.version).toBe(0)
  await page.locator('.game-side-panel-stack--right').getByRole('button', { name: 'Close panel', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const size = await panel.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth, right: element.getBoundingClientRect().right }))
  expect(size.scrollWidth).toBeLessThanOrEqual(size.width)
  expect(size.right).toBeLessThanOrEqual(390)
  await page.screenshot({ path: testInfo.outputPath('online-analysis-mobile.png') })
})

test('cancels a disconnected save and permits a new save after reconnecting', async ({ page, request, backendURL }) => {
  const created = await createRoom(request, backendURL)
  let interrupt = true
  let interrupted = false
  let connections = 0
  let filledReconnectGap = false
  let remoteFile = 4
  await page.route(`${backendURL}/studies/${created.room.id}/state`, async route => {
    if (!interrupted || filledReconnectGap) { await route.continue(); return }
    filledReconnectGap = true
    const response = await route.fetch()
    const socket = new WebSocket(`${backendURL.replace('http', 'ws')}/studies/${created.room.id}/events?userId=${created.user.id}`)
    const events: StudyRoomEvent[] = []
    socket.addEventListener('message', event => events.push(JSON.parse(String(event.data))))
    try {
      await expect.poll(() => events.some(event => event.type === 'study-state')).toBe(true)
      // Another edit lands after the HTTP snapshot but before the browser reconnects its socket.
      socket.send(JSON.stringify({ type: 'command', baseVersion: 0, command: {
        type: 'submit-action', position: { type: 'head', branchId: created.room.document.rootBranchId },
        action: { moves: [{ from: { l: 0, t: 1, x: remoteFile, y: 6 }, to: { l: 0, t: 1, x: remoteFile, y: 4 } }] },
      } }))
      await expect.poll(() => events.some(event => event.type === 'study-patch')).toBe(true)
    }
    finally { socket.close() }
    await route.fulfill({ response })
  })
  await page.routeWebSocket(url => url.pathname.includes('/studies/'), route => {
    connections++
    const server = route.connectToServer()
    route.onMessage(message => {
      const event = JSON.parse(String(message))
      if (interrupt && event.type === 'command' && event.command.type === 'save-analysis') {
        interrupt = false
        interrupted = true
        route.close({ code: 1012, reason: 'E2E interruption before save' })
      }
      else server.send(message)
    })
  })
  await openStudy(page, backendURL, created.room.id, created.user.id)
  const panel = await openEngine(page)
  await panel.locator('input[type=number]').fill('0.25')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  remoteFile = (await panel.locator('.engine-moves').first().innerText()).includes('e4') ? 3 : 4
  const save = panel.locator('.engine-candidate').first().getByRole('button', { name: 'Insert next action only', exact: true })
  await save.click()
  await expect.poll(() => interrupted).toBe(true)
  await expect.poll(() => connections).toBeGreaterThan(1)
  await expect(page.locator('.online-status')).toHaveText('Online study - Saved')
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await expect(save).toBeEnabled()
  expect(filledReconnectGap).toBe(true)
  expect((await state(request, backendURL, created.room.id)).room.version).toBe(1)
  await expect(page.locator('.record-panel')).toContainText(remoteFile === 4 ? 'e4' : 'd4')
  expect((await cursor(page)).recordActionIndex).toBe(0)
  await save.click()
  await expect.poll(async () => (await state(request, backendURL, created.room.id)).room.version).toBe(2)
  await expect.poll(async () => (await cursor(page)).recordActionIndex).toBe(1)
  expect((await state(request, backendURL, created.room.id)).room.document.annotations).toHaveLength(1)
})

test('preserves moves made while awaiting a saved branch and does not steal the cursor', async ({ page, request, backendURL }) => {
  const created = await createRoom(request, backendURL)
  let hold = true
  const frames: Array<() => void> = []
  await page.routeWebSocket(url => url.pathname.includes('/studies/'), route => {
    const server = route.connectToServer()
    server.onMessage(message => {
      const event: StudyRoomEvent = JSON.parse(String(message))
      if (hold && (event.type === 'study-patch' || event.type === 'analysis-saved')) frames.push(() => route.send(message))
      else route.send(message)
    })
  })
  await openStudy(page, backendURL, created.room.id, created.user.id)
  const panel = await openEngine(page)
  await panel.locator('input[type=number]').fill('0.25')
  await panel.getByRole('button', { name: 'Start analysis', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete', { timeout: 30_000 })
  await panel.getByRole('button', { name: 'Stop analysis', exact: true }).click()
  const save = panel.locator('.engine-candidate').first().getByRole('button', { name: 'Save full line as a branch', exact: true })
  await save.click()
  await expect.poll(() => frames.length).toBe(2)
  const center = await page.evaluate(() => ({
    x: (document.querySelector('.engine-panel')!.getBoundingClientRect().right + document.querySelector('.record-panel')!.getBoundingClientRect().left) / 2,
    y: innerHeight / 2,
  }))
  const canvas = page.locator('.game > canvas')
  await canvas.click({ position: { x: center.x + 16, y: center.y + 80 } })
  await canvas.click({ position: { x: center.x + 16, y: center.y + 16 } })
  await expect(panel.getByRole('status')).toHaveText('Paused: unsubmitted moves')
  hold = false
  for (const send of frames) send()
  await expect(page.locator('.online-status')).toHaveText('Online study - Saved')
  expect((await cursor(page)).recordActionIndex).toBe(0)
  await expect(panel.getByRole('status')).toHaveText('Paused: unsubmitted moves')
  await expect(page.getByRole('button', { name: 'Undo Move', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo Move', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Analysis complete')
  await save.click()
  await expect.poll(async () => (await cursor(page)).recordActionIndex).toBe(1)
  expect((await state(request, backendURL, created.room.id)).room.version).toBe(1)
})

test('keeps branch batch results private and does not publish an automatic study patch', async ({ page, request, backendURL }) => {
  const created = await createRoom(request, backendURL)
  await openStudy(page, backendURL, created.room.id, created.user.id)
  const panel = await openEngine(page)
  await panel.locator('.engine-settings input').fill('0.25')
  await panel.locator('.engine-batch > summary').click()
  await panel.getByRole('button', { name: 'Analyse branch range', exact: true }).click()
  await expect(panel.locator('.engine-batch-status')).toContainText('Complete: 1/1', { timeout: 30_000 })
  expect((await state(request, backendURL, created.room.id)).room.version).toBe(0)
  expect((await cursor(page)).recordActionIndex).toBe(0)
  await panel.locator('.engine-curve-point').click()
  expect((await state(request, backendURL, created.room.id)).room.document.actions).toEqual([])
})

test('rejects an illegal PV atomically and rejects a save whose base was deleted', async ({ request, backendURL }) => {
  const created = await createRoom(request, backendURL)
  const socket = new WebSocket(`${backendURL.replace('http', 'ws')}/studies/${created.room.id}/events?userId=${created.user.id}`)
  const events: StudyRoomEvent[] = []
  socket.addEventListener('message', event => events.push(JSON.parse(String(event.data))))
  try {
    await expect.poll(() => events.some(event => event.type === 'study-state')).toBe(true)
    const position = { type: 'head', branchId: created.room.document.rootBranchId }
    const action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
    const save = { type: 'save-analysis', requestId: 'illegal', position, actions: [action, action], mode: 'line', source: 'Kairos test' }
    socket.send(JSON.stringify({ type: 'command', baseVersion: 0, command: save }))
    await expect.poll(() => events.find(event => event.type === 'command-rejected' && event.requestId === 'illegal')?.reason).toBe('conflict')
    expect((await state(request, backendURL, created.room.id)).room.document.actions).toEqual([])
    socket.send(JSON.stringify({ type: 'command', baseVersion: 0, command: { ...save, requestId: 'valid', actions: [action] } }))
    await expect.poll(() => events.some(event => event.type === 'analysis-saved' && event.requestId === 'valid')).toBe(true)
    const saved = (await state(request, backendURL, created.room.id)).room
    socket.send(JSON.stringify({ type: 'command', baseVersion: 0, command: { ...save, requestId: 'duplicate', actions: [action] } }))
    await expect.poll(() => events.some(event => event.type === 'analysis-saved' && event.requestId === 'duplicate')).toBe(true)
    expect((await state(request, backendURL, created.room.id)).room.version).toBe(1)
    socket.send(JSON.stringify({ type: 'command', baseVersion: 1, command: { type: 'remove-future', position } }))
    await expect.poll(async () => (await state(request, backendURL, created.room.id)).room.version).toBe(2)
    socket.send(JSON.stringify({ type: 'command', baseVersion: 2, command: { ...save, requestId: 'deleted', position: { type: 'after', actionId: saved.document.actions[0].id }, actions: [action] } }))
    await expect.poll(() => events.find(event => event.type === 'command-rejected' && event.requestId === 'deleted')?.reason).toBe('target-not-found')
    const final = (await state(request, backendURL, created.room.id)).room
    expect(final.version).toBe(2)
    expect(final.document.actions).toEqual([])
    expect(final.document.annotations).toEqual([])
  }
  finally { socket.close() }
})
