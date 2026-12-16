import type { Locator } from '@playwright/test'

export async function configureTimedAnalysis(panel: Locator, seconds = '0.5') {
  const settings = panel.getByRole('button', { name: 'Analysis settings', exact: true })
  if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click()
  await panel.locator('.engine-search-mode').selectOption('time')
  await panel.locator('.engine-settings input[type=number]').fill(seconds)
}
