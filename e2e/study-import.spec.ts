import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('imports the London recovery export as a usable local study', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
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
  await page.screenshot({ path: testInfo.outputPath('london-import-desktop.png') })
  expect(errors).toEqual([])
})
