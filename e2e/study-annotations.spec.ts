import { expect, test } from './fixtures/backend'
import { createRoom, openStudy, state } from './fixtures/study'

test('shared markers preserve remote drafts without reloading the study', async ({ page, browser, request, backendURL }) => {
  const { room, user } = await createRoom(request, backendURL)
  const joined = await (await request.post(`${backendURL}/studies/${room.id}/join`, { data: { nickname: 'Editor' } })).json()
  const other = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  try {
    await openStudy(page, backendURL, room.id, user.id)
    let receivedVersion = 0
    other.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
      const event = JSON.parse(String(payload))
      if (event.type === 'study-patch') receivedVersion = event.version
    }))
    await openStudy(other, backendURL, room.id, joined.user.id)
    const center = await other.evaluate(() => ({
      x: (document.querySelector('.minimap-panel')!.getBoundingClientRect().right + document.querySelector('.record-panel')!.getBoundingClientRect().left) / 2,
      y: innerHeight / 2,
    }))
    const canvas = other.locator('.game > canvas')
    await canvas.click({ position: { x: center.x + 16, y: center.y + 80 } })
    await canvas.click({ position: { x: center.x + 16, y: center.y + 16 } })
    const undo = other.getByRole('button', { name: 'Undo Move', exact: true })
    await expect(undo).toBeEnabled()
    let reloads = 0
    page.on('request', req => { if (new URL(req.url()).pathname.endsWith(`/studies/${room.id}/state`)) reloads++ })
    for (const version of [1, 2]) {
      await page.locator('.game > canvas').click({ button: 'right', position: center })
      await expect.poll(() => receivedVersion).toBe(version)
      await expect(page.locator('.online-status')).toHaveText('Online study - Saved')
      await expect(undo).toBeEnabled()
    }
    expect((await state(request, backendURL, room.id)).room.document.annotations).toEqual([])
    expect(reloads).toBe(0)
  }
  finally { await other.close() }
})
