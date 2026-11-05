import type { GameState } from '@5dcol/core'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { EngineError, normalizeEngineOptions, type AnalysisSnapshot, type EngineOptions, type EngineProvider, type EngineResult } from './types'

const cache = new Map<string, EngineResult>()
const CACHE_SIZE = 12

export class AnalysisSession {
  private provider: EngineProvider
  private state: GameState | null = null
  private context = ''
  private enabled = false
  private disposed = false
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private options: EngineOptions = { movetime: 2_000, multiPV: 1 }
  private snapshot: AnalysisSnapshot = { phase: 'idle', positionKey: '', candidates: [], progress: {}, error: null }

  constructor(createProvider: () => EngineProvider, private readonly publish: (snapshot: AnalysisSnapshot) => void) {
    this.provider = createProvider()
  }

  setPosition(state: GameState | null, context = '') {
    if (this.disposed) return
    if (this.context === context && this.state?.multiverseCommitted === state?.multiverseCommitted
      && this.state?.player === state?.player && this.state?.pendingMoves.length === state?.pendingMoves.length) return
    this.cancel()
    this.state = state
    this.context = context
    this.snapshot = { phase: state?.pendingMoves.length ? 'paused' : 'idle', positionKey: '', candidates: [], progress: {}, error: null }
    this.emit()
    if (this.enabled) this.schedule()
  }

  setOptions(options: EngineOptions) {
    const next = normalizeEngineOptions(options)
    if (next.movetime === this.options.movetime && next.multiPV === this.options.multiPV) return
    this.options = next
    this.cancel()
    this.snapshot = { ...this.snapshot, phase: this.state?.pendingMoves.length ? 'paused' : 'idle', candidates: [], progress: {}, error: null }
    if (this.enabled) this.schedule()
    else this.emit()
  }

  start() {
    if (this.disposed) return
    this.enabled = true
    this.cancel()
    this.schedule(0)
  }

  stop() {
    this.enabled = false
    this.cancel()
    this.snapshot = { ...this.snapshot, phase: this.state?.pendingMoves.length ? 'paused' : 'idle' }
    this.emit()
  }

  dispose() {
    this.disposed = true
    this.stop()
    this.provider.dispose()
  }

  private cancel() {
    this.generation += 1
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.provider.stop()
  }

  private emit() {
    if (! this.disposed) this.publish({ ...this.snapshot })
  }

  private schedule(delay = 180) {
    if (! this.state || this.state.pendingMoves.length > 0) return
    const generation = this.generation
    this.snapshot = { ...this.snapshot, phase: 'loading', error: null }
    this.emit()
    this.timer = setTimeout(() => {
      this.timer = null
      void this.search(generation)
    }, delay)
  }

  private async search(generation: number) {
    const state = this.state!
    try {
      const position = formatPosition(state)
      const key = JSON.stringify([this.provider.id, this.provider.build, position, this.options])
      this.snapshot = { ...this.snapshot, positionKey: position }
      const cached = cache.get(key)
      if (cached) {
        cache.delete(key)
        cache.set(key, cached)
        this.snapshot = { ...this.snapshot, phase: 'complete', candidates: cached.candidates, progress: {} }
        this.emit()
        return
      }
      const result = await this.provider.search({ state, position, options: { ...this.options } }, event => {
        if (generation !== this.generation || this.disposed) return
        if (event.type === 'searching') this.snapshot = { ...this.snapshot, phase: 'searching' }
        else {
          const candidates = [...this.snapshot.candidates]
          if (event.progress.candidate) {
            const candidate = event.progress.candidate
            const index = candidates.findIndex(item => item.rank === candidate.rank)
            if (index < 0) candidates.push(candidate)
            else candidates[index] = candidate
            candidates.sort((a, b) => a.rank - b.rank)
          }
          this.snapshot = { ...this.snapshot, candidates, progress: { ...this.snapshot.progress, ...event.progress } }
        }
        this.emit()
      })
      if (generation !== this.generation || this.disposed) return
      if (result.candidates.length > 0) cache.set(key, result)
      while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
      this.snapshot = { ...this.snapshot, phase: 'complete', candidates: result.candidates }
      this.emit()
    }
    catch (error) {
      if (generation !== this.generation || this.disposed) return
      this.enabled = false
      this.snapshot = {
        ...this.snapshot, phase: 'error', candidates: [],
        error: { code: error instanceof EngineError ? error.code : 'runtime', message: String(error).slice(0, 400) },
      }
      this.emit()
    }
  }
}
