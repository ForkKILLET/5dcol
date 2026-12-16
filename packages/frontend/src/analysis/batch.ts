import { GameState } from '@5dcol/core'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { analysisCache, analysisCacheKey, type AnalysisCache, type CachedAnalysis } from './cache'
import type { AnalysisBranch } from './branch'
import { EngineError, normalizeEngineOptions, type EngineOptions, type EngineProvider, type EngineScore } from './types'

export const MAX_BATCH_POSITIONS = 64
export const MAX_BATCH_SEARCH_MS = 120_000
const MAX_BATCH_WALL_MS = 180_000
const MAX_REPLAY_ACTIONS = 2_000

export interface BatchRange { from: number, to: number }
export interface BatchPoint {
  index: number
  score: EngineScore | null
  depth: number | null
  complete: boolean
}
export interface BatchSnapshot {
  phase: 'idle' | 'restoring' | 'running' | 'complete' | 'stopped' | 'error'
  points: BatchPoint[]
  completed: number
  cached: number
  error: string | null
}

export function defaultBatchRange(length: number, movetime: number): BatchRange {
  const budget = normalizeEngineOptions({ movetime, multiPV: 1 }).movetime
  return { from: 0, to: Math.min(length, MAX_BATCH_POSITIONS - 1, Math.floor(MAX_BATCH_SEARCH_MS / budget) - 1) }
}

export function isValidBatchRange(range: BatchRange, length: number, movetime: number): boolean {
  const count = range.to - range.from + 1
  return Number.isInteger(range.from) && Number.isInteger(range.to) && range.from >= 0 && range.to <= length
    && count > 0 && count <= MAX_BATCH_POSITIONS && Number.isFinite(movetime) && movetime >= 250
    && movetime <= 10_000 && count * movetime <= MAX_BATCH_SEARCH_MS
}

export class BatchAnalysisSession {
  private readonly provider: EngineProvider
  private generation = 0
  private disposed = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private active: CachedAnalysis | null = null
  private request: { branch: AnalysisBranch, range: BatchRange, options: EngineOptions } | null = null
  private snapshot: BatchSnapshot = { phase: 'idle', points: [], completed: 0, cached: 0, error: null }

  constructor(createProvider: () => EngineProvider, private readonly publish: (snapshot: BatchSnapshot) => void, private readonly cache: AnalysisCache = analysisCache) {
    this.provider = createProvider()
  }

  setBranch(branch: AnalysisBranch | null, range: BatchRange, options: EngineOptions) {
    if (this.disposed) return
    this.cancel()
    this.request = branch ? { branch, range: { ...range }, options: normalizeEngineOptions(options) } : null
    this.snapshot = { phase: 'idle', points: [], completed: 0, cached: 0, error: null }
    if (branch && isValidBatchRange(range, branch.actions.length, this.request!.options.movetime)) {
      this.snapshot.points = Array.from({ length: range.to - range.from + 1 }, (_, offset) => ({ index: range.from + offset, score: null, depth: null, complete: false }))
      this.snapshot.phase = 'restoring'
      void this.run(this.generation, false)
    }
    this.emit()
  }

  start() {
    if (this.disposed || !this.request) return
    this.cancel()
    const { branch, range, options } = this.request
    if (!isValidBatchRange(range, branch.actions.length, options.movetime)) return
    const generation = this.generation
    this.snapshot = { ...this.snapshot, phase: 'running', completed: 0, cached: 0, error: null }
    this.timer = setTimeout(() => this.fail(new EngineError('timeout', 'Batch analysis exceeded its total budget'), generation), MAX_BATCH_WALL_MS)
    this.emit()
    void this.run(generation, true)
  }

  stop() {
    this.cancel()
    if (this.snapshot.phase === 'running' || this.snapshot.phase === 'restoring') {
      this.snapshot = { ...this.snapshot, phase: 'stopped' }
      this.emit()
    }
  }

  dispose() {
    this.disposed = true
    this.cancel()
    this.provider.dispose()
  }

  private cancel() {
    this.generation++
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.active) void this.cache.put(this.active)
    this.active = null
    this.provider.stop()
  }

  private emit() {
    if (!this.disposed) this.publish({ ...this.snapshot, points: this.snapshot.points.map(point => ({ ...point })) })
  }

  private live(generation: number) { return !this.disposed && generation === this.generation }

  private update(index: number, entry: CachedAnalysis) {
    const candidate = entry.result.candidates[0]
    this.snapshot.points[index] = {
      index: this.snapshot.points[index].index, score: candidate?.score ?? null,
      depth: candidate?.depth ?? null, complete: entry.complete,
    }
    this.emit()
  }

  private async run(generation: number, search: boolean) {
    const { branch, range, options } = this.request!
    try {
      if (branch.prefix.length + range.to > MAX_REPLAY_ACTIONS) throw new EngineError('unsupported', 'This branch exceeds the replay limit')
      let state = GameState.create([], [], branch.initialMultiverse)
      const history = [...branch.prefix, ...branch.actions.slice(0, range.to)]
      const first = branch.prefix.length + range.from
      // Replay incrementally and yield so long histories can be cancelled without freezing the UI.
      for (let offset = 0; offset <= history.length; offset++) {
        if (!this.live(generation)) return
        if (offset >= first) {
          const index = offset - first
          const key = await analysisCacheKey(state, this.provider, options)
          const cached = await this.cache.get(key, state)
          if (!this.live(generation)) return
          if (cached) this.update(index, cached)
          if (search && !cached?.complete) {
            let entry: CachedAnalysis = { key, updatedAt: Date.now(), complete: false, result: { bestAction: null, candidates: [] }, progress: {} }
            this.active = entry
            const result = await this.provider.search({ state, position: formatPosition(state), options, includeOpening: true }, event => {
              if (!this.live(generation) || event.type !== 'progress') return
              const { candidate, ...stats } = event.progress
              const candidates = [...entry.result.candidates]
              if (candidate) {
                const at = candidates.findIndex(value => value.rank === candidate.rank)
                if (at < 0) candidates.push(candidate)
                else candidates[at] = candidate
                candidates.sort((a, b) => a.rank - b.rank)
              }
              entry = { ...entry, updatedAt: Date.now(), progress: { ...entry.progress, ...stats }, result: { bestAction: candidates[0]?.actions[0] ?? null, candidates } }
              this.active = entry
              this.cache.remember(entry)
              this.update(index, entry)
            })
            if (!this.live(generation)) return
            entry = { ...entry, updatedAt: Date.now(), complete: true, result }
            this.active = null
            await this.cache.put(entry)
            if (!this.live(generation)) return
            this.update(index, entry)
          }
          else if (cached?.complete) this.snapshot.cached++
          if (search) this.snapshot.completed++
          this.emit()
        }
        if (offset === history.length) break
        if (offset % 8 === 0 || offset >= first) {
          await new Promise(resolve => setTimeout(resolve, 0))
          if (!this.live(generation)) return
        }
        state = GameState.applyLegalAction(state, history[offset])
      }
      if (!this.live(generation)) return
      if (this.timer !== null) clearTimeout(this.timer)
      this.timer = null
      this.snapshot.phase = search ? 'complete' : 'idle'
      this.emit()
    }
    catch (error) { this.fail(error, generation) }
  }

  private fail(error: unknown, generation: number) {
    if (!this.live(generation)) return
    this.cancel()
    this.snapshot = { ...this.snapshot, phase: 'error', error: error instanceof EngineError ? error.code : 'runtime' }
    this.emit()
  }
}
