import type { Locator } from '@playwright/test'

export async function exploreLine(panel: Locator, index = 0) {
  await panel.locator('.engine-candidate').nth(index).getByRole('button', { name: 'Explore line', exact: true }).click()
}

export async function configureTimedAnalysis(panel: Locator, seconds = '0.5') {
  const settings = panel.getByRole('button', { name: 'Analysis settings', exact: true })
  if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click()
  const arrows = panel.getByRole('button', { name: 'Preview all suggestions' })
  if (await arrows.getAttribute('aria-pressed') !== 'false') await arrows.click()
  await panel.getByRole('radiogroup', { name: 'Search limit' }).getByText('Time', { exact: true }).click()
  await panel.locator('.engine-settings input[type=number]').fill(seconds)
}
