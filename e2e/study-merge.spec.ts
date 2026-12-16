import type { Page } from '@playwright/test'
import { exportFEN, importGameState } from '../packages/core/src/fiveDPGN'
import type { StudyRoomEvent } from '../packages/shared/src/protocol'
import { test, expect } from './fixtures/backend'
import { createRoom, cursor, openStudy, state } from './fixtures/study'

test.setTimeout(90_000)

test('rejects stale merges and sends compatible snapshots to old clients', async ({ request, backendURL }) => {
  const { room, user } = await createRoom(request, backendURL)
  const url = `${backendURL.replace('http', 'ws')}/studies/${room.id}/events?userId=${user.id}`
  const socket = new WebSocket(url)
  const events: StudyRoomEvent[] = []
  socket.addEventListener('message', event => events.push(JSON.parse(String(event.data))))
  const source = {
    fen: exportFEN(), rootBranchId: 'root',
    branches: [{ id: 'root', parent: null, actionIds: ['1'], createdAt: 0 }],
    actions: [{ id: '1', branchId: 'root', action: importGameState('1w. e4 *').actions[0], createdAt: 0 }],
    annotations: [],
  }
  const command = { type: 'merge-record', source, requestId: 'first' }
  try {
    await expect.poll(() => events.some(event => event.type === 'study-state')).toBe(true)
    socket.send(JSON.stringify({ type: 'command', baseVersion: 0, command }))
    await expect.poll(() => events.some(event => event.type === 'study-state' && event.room.version === 1)).toBe(true)
    expect(events.some(event => event.type === 'study-patch')).toBe(false)
    source.actions[0].action = importGameState('1w. d4 *').actions[0]
    socket.send(JSON.stringify({ type: 'command', baseVersion: 0, command: { ...command, requestId: 'stale' } }))
    await expect.poll(() => events.some(event => event.type === 'command-rejected' && event.requestId === 'stale'
      && event.reason === 'conflict')).toBe(true)
    expect((await state(request, backendURL, room.id)).room.version).toBe(1)
  }
  finally { socket.close() }
})

async function preview(page: Page, text: string) {
  await page.locator('.record-panel').getByRole('button', { name: 'Import', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import' })
  await dialog.locator('textarea').fill(text)
  return dialog
}

test('merges a local study, reuses branches and keeps the input when switching destinations', async ({ page }, info) => {
  await page.goto('/')
  const loading = page.locator('.loading-backdrop')
  await loading.or(page.locator('.main-menu')).first().waitFor()
  if (await loading.isVisible()) await loading.getByRole('button').click()
  await page.getByRole('button', { name: 'Study', exact: true }).click()
  const studies = page.locator('.study-page')
  await studies.getByRole('button', { name: 'Local', exact: true }).click()
  await studies.getByRole('button', { name: 'Import', exact: true }).click()
  const create = page.locator('.study-create-panel')
  await create.locator('textarea').fill('1w. e4 {original} 1b. e5 *')
  await create.getByRole('button', { name: 'Create', exact: true }).click()
  const input = '1w. e4 {added} 1b. c5 2w. Nf3 *'
  const dialog = await preview(page, input)
  await expect(dialog).toContainText('Actions: 1 existing, 2 new · +1 branch')
  await dialog.getByText('Comments', { exact: true }).click()
  await expect(dialog).not.toContainText('Comments +1')
  await dialog.getByText('Comments', { exact: true }).click()
  await expect(dialog).toContainText('Comments +1')
  await page.screenshot({ path: info.outputPath('merge.png') })
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect.poll(() => cursor(page)).toEqual({ recordLineId: 1, recordActionIndex: 1 })
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.localStudies')!).studies[0])
  expect(saved.actions).toHaveLength(4)
  expect(saved.annotations.map((a: { text: string }) => a.text)).toEqual(['original', 'added'])
  await preview(page, input)
  await expect(dialog).toContainText('Nothing new')
  await expect(dialog.getByRole('button', { name: 'Merge', exact: true })).toBeDisabled()
  const fen = '[Size "5x5"]\n[prnbk/3pp/5/PP3/KBNRP:+0:1:w]'
  await dialog.locator('textarea').fill(fen)
  await expect(dialog).toContainText('initial positions differ')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: info.outputPath('merge-mobile.png') })
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByText('New local study', { exact: true }).click()
  await expect(dialog.locator('textarea')).toHaveValue(fen)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).not.toBeVisible()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('5dcol.localStudies')!).studies.length)).toBe(2)
})

test('a guest can merge atomically while the owner keeps their cursor and reviews concurrent edits', async ({ page, browser, request, backendURL }) => {
  const { user, room } = await createRoom(request, backendURL)
  const guest = await (await request.post(`${backendURL}/studies/${room.id}/join`, { data: { nickname: 'Guest' } })).json()
  const other = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
  try {
    await openStudy(page, backendURL, room.id, user.id)
    await openStudy(other, backendURL, room.id, guest.user.id)
    const ownerDialog = await preview(page, '1w. e4 1b. e5 {omit} *')
    await ownerDialog.getByText('Comments', { exact: true }).click()
    const guestDialog = await preview(other, '1w. e4 {test} 1b. c5 *')
    await other.setViewportSize({ width: 390, height: 844 })
    await expect.poll(() => guestDialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await guestDialog.getByRole('button', { name: 'Merge into shared study' }).click()
    await expect(guestDialog).not.toBeVisible()
    await other.setViewportSize({ width: 1440, height: 900 })
    await expect(ownerDialog).toContainText('The study changed')
    expect(await cursor(page)).toEqual({ recordLineId: 0, recordActionIndex: 0 })
    expect(await cursor(other)).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    const updated = (await state(request, backendURL, room.id)).room
    expect(updated.version).toBe(1)
    expect(updated.document.actions).toHaveLength(2)
    expect(updated.document.annotations[0].authorId).toBe(guest.user.id)
    expect(updated.document.actions[0].authorId).toBe(guest.user.id)
    await ownerDialog.getByRole('button', { name: 'Review changes' }).click()
    await ownerDialog.getByRole('button', { name: 'Merge into shared study' }).click()
    await expect(ownerDialog).not.toBeVisible()
    await expect(other.locator('.record-panel')).toContainText('e5')
    expect(await cursor(other)).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    const final = (await state(request, backendURL, room.id)).room
    expect(final.version).toBe(2)
    expect(final.document.actions).toHaveLength(3)
    expect(final.document.branches).toHaveLength(2)
    expect(final.document.annotations).toHaveLength(1)
  }
  finally { await other.close() }
})
