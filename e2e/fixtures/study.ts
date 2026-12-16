import type { APIRequestContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

export async function createRoom(request: APIRequestContext, backendURL: string) {
  const response = await request.post(`${backendURL}/studies`, { data: { name: 'Engine online E2E', private: false, nickname: 'Owner' } })
  expect(response.ok()).toBe(true)
  return response.json()
}

export async function state(request: APIRequestContext, backendURL: string, id: string) {
  return (await request.get(`${backendURL}/studies/${id}/state`)).json()
}

export async function openStudy(page: Page, serverAddress: string, roomId: string, userId: string) {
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

export async function cursor(page: Page) {
  return page.evaluate(() => {
    const values = JSON.parse(localStorage.getItem('5dcol.studyWorkspaces')!).workspaces
    return (Object.values(values)[0] as { recordCursor: { recordLineId: number, recordActionIndex: number } }).recordCursor
  })
}
