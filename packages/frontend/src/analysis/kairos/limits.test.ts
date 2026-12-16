import { describe, expect, it } from 'vitest'
import { GameState } from '@5dcol/core'
import { kairosLimits, kairosWatchdog, DEPTH_SEARCH_MAX_MS } from './limits'
import { normalizeEngineOptions } from '../types'

describe('Kairos search budgets', () => {
  it('lets lower levels use their native budgets while bounding unlimited full-strength play', () => {
    expect(kairosLimits({ movetime: 250, multiPV: 1, skillLevel: 2, limit: { type: 'automatic' } })).toEqual({ movetime: 30_000 })
    expect(kairosLimits({ movetime: 250, multiPV: 1, skillLevel: 8, limit: { type: 'automatic' } })).toEqual({ movetime: 5_000 })
    expect(kairosLimits({ movetime: 250, multiPV: 1 })).toEqual({ movetime: 250 })
  })

  it('does not override native clock management with a fixed movetime', () => {
    const options = { movetime: 250, multiPV: 1, limit: { type: 'clock' as const, timeLeft: 10_000, increment: 100, delay: 500, delayPerTimeline: 300 } }
    expect(kairosLimits(options)).toEqual({ timeLeft: 10_000, increment: 100, delay: 500, delayPerTimeline: 300 })
    expect(kairosWatchdog({ state: GameState.create(), position: '', options })).toBe(15_800)
  })

  it('bounds depth, time controls and search watchdogs independently of UI inputs', () => {
    const options = normalizeEngineOptions({ movetime: Infinity, multiPV: 99, limit: { type: 'depth', depth: 999 } })
    expect(kairosLimits(options)).toEqual({ depth: 64, movetime: DEPTH_SEARCH_MAX_MS })
    expect(kairosWatchdog({ state: GameState.create(), position: '', options })).toBe(DEPTH_SEARCH_MAX_MS + 5000)
    expect(normalizeEngineOptions({ movetime: 250, multiPV: 1, limit: { type: 'clock', timeLeft: -1, increment: Infinity, delay: NaN, delayPerTimeline: -2 } }).limit)
      .toEqual({ type: 'clock', timeLeft: 0, increment: 0, delay: 0, delayPerTimeline: 0 })
  })
})
