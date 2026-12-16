import { Multiverse } from '@5dcol/core'
import type { EngineOptions, EngineRequest } from '../types'

export const DEPTH_SEARCH_MAX_MS = 30_000

export function kairosLimits(options: EngineOptions): Record<string, number> {
  switch (options.limit?.type) {
    case 'automatic':
      // Levels 1-7 stop at their own node/depth budgets; level 8 needs a wall-time bound.
      return { movetime: (options.skillLevel ?? 8) < 8 ? 30_000 : 5_000 }
    case 'depth': return { depth: options.limit.depth, movetime: DEPTH_SEARCH_MAX_MS }
    case 'clock': {
      const { timeLeft, increment, delay, delayPerTimeline } = options.limit
      // A movetime here would override Kairos's clock management.
      return { timeLeft, increment, delay, delayPerTimeline }
    }
    default: return { movetime: options.movetime }
  }
}

export function kairosWatchdog(request: EngineRequest): number {
  const limits = kairosLimits(request.options)
  if (limits.movetime !== undefined) return limits.movetime + 5_000
  const multiverse = request.state.multiverseCommitted
  const [lo, hi] = Multiverse.getActiveLBoundaries(multiverse)
  const timelines = [...Multiverse.getLineEntries(multiverse)].filter(([l, line]) => line && l >= lo && l <= hi).length
  return Math.min(120_000, limits.timeLeft + limits.delay + limits.delayPerTimeline * timelines) + 5_000
}
