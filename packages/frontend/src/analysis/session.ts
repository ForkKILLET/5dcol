import { Move, type GameState } from '@5dcol/core'
import { committedPosition } from './draft'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { analysisCache, analysisCacheKey, type AnalysisCache, type CachedAnalysis } from './cache'
import { EngineError, normalizeEngineOptions, type AnalysisSnapshot, type EngineOptions, type EngineProvider, type EngineResult } from './types'

export class AnalysisSession {
  private provider: EngineProvider
  private state: GameState | null = null
  private context = ''
  private enabled = false
  private draftRequested = false
  private disposed = false
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private options: EngineOptions = { movetime: 2_000, multiPV: 1 }
  private cacheKey = ''
  private complete = false
  private snapshot: AnalysisSnapshot = { phase: 'idle', positionKey: '', candidates: [], progress: {}, error: null }

  constructor(createProvider: () => EngineProvider, private readonly publish: (snapshot: AnalysisSnapshot) => void, private readonly cache: AnalysisCache = analysisCache) {
    this.provider = createProvider()
  }

  setPosition(state: GameState | null, context = '', continueAnalysis = true): boolean {
    if (this.disposed) return false
    if (this.context === context && this.state?.multiverseCommitted === state?.multiverseCommitted
      && this.state?.player === state?.player && Move.isSameList(this.state?.pendingMoves ?? [], state?.pendingMoves ?? [])) return false
    if (!continueAnalysis) this.enabled = false
    this.cancel()
    this.draftRequested = false
    this.state = state
    this.context = context
    this.cacheKey = ''
    this.complete = false
    this.snapshot = { phase: state?.pendingMoves.length ? 'paused' : 'idle', positionKey: '', candidates: [], progress: {}, error: null }
    this.emit()
    this.schedule()
    return true
  }

  setOptions(options: EngineOptions) {
    const next = normalizeEngineOptions(options)
    if (JSON.stringify(next) === JSON.stringify(normalizeEngineOptions(this.options))) return
    const deepening = next.limit?.type === 'depth' && this.options.limit?.type === 'depth'
      && next.limit.depth > this.options.limit.depth && next.multiPV === this.options.multiPV
      && next.skillLevel === this.options.skillLevel && next.book === this.options.book
    this.cancel()
    this.options = next
    this.cacheKey = ''
    this.complete = false
    this.snapshot = {
      ...this.snapshot, phase: this.state?.pendingMoves.length ? 'paused' : 'idle',
      candidates: deepening ? this.snapshot.candidates : [], progress: deepening ? this.snapshot.progress : {}, error: null,
    }
    this.emit()
    this.schedule()
  }

  start() {
    if (this.disposed) return
    this.enabled = true
    this.cancel()
    this.schedule(0)
  }

  analyseDraft() {
    if (this.disposed || !this.state?.pendingMoves.length) return
    this.cancel()
    this.draftRequested = true
    this.schedule(0)
  }

  cancelDraft() {
    if (!this.draftRequested) return
    this.cancel()
    this.draftRequested = false
    this.snapshot = { ...this.snapshot, phase: 'paused' }
    this.emit()
  }

  stop() {
    this.enabled = false
    this.draftRequested = false
    this.cancel()
    this.snapshot = { ...this.snapshot, phase: this.state?.pendingMoves.length ? 'paused' : 'idle' }
    this.emit()
  }

  dispose() {
    this.disposed = true
    this.stop()
    this.provider.dispose()
  }

  private cached(result: EngineResult, complete = this.complete): CachedAnalysis {
    const { depth, nodes, nps, time, opening } = this.snapshot.progress
    return { key: this.cacheKey, updatedAt: Date.now(), complete, result, progress: { depth, nodes, nps, time, opening } }
  }

  private cancel() {
    if (this.cacheKey && this.snapshot.candidates.length) {
      void this.cache.put(this.cached({ bestAction: this.snapshot.candidates[0]?.actions[0] ?? null, candidates: this.snapshot.candidates }))
    }
    this.generation += 1
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.provider.stop()
  }

  private emit() {
    if (! this.disposed) this.publish({ ...this.snapshot })
  }

  private schedule(delay = 180) {
    if (!this.state || (this.state.pendingMoves.length && !this.draftRequested)) return
    const run = this.enabled || this.draftRequested
    if (run) {
      this.snapshot = { ...this.snapshot, phase: 'loading', error: null }
      this.emit()
    }
    const generation = this.generation
    this.timer = setTimeout(() => {
      this.timer = null
      void this.restore(generation)
    }, run ? delay : 0)
  }

  private async restore(generation: number) {
    const draft = this.draftRequested ? this.state!.pendingMoves : undefined
    const state = committedPosition(this.state!)
    try {
      const position = formatPosition(state)
      const key = await analysisCacheKey(state, this.provider, this.options, draft)
      const cached = await this.cache.get(key, state, draft)
      if (generation !== this.generation || this.disposed) return
      this.cacheKey = key
      this.complete = cached?.complete ?? false
      this.snapshot = {
        phase: cached?.complete ? 'complete' : this.enabled || draft ? 'loading' : 'idle', positionKey: position,
        candidates: cached?.result.candidates ?? this.snapshot.candidates, progress: cached?.progress ?? this.snapshot.progress, error: null,
      }
      this.emit()
      if ((!this.enabled && !draft) || cached?.complete) return
      void this.search(generation, state, position, draft)
    }
    catch (error) { this.fail(error, generation) }
  }

  private async search(generation: number, state: GameState, position: string, draft?: Move[]) {
    if (generation !== this.generation || this.disposed) return
    try {
      this.complete = false
      const result = await this.provider.search({ state, position, draft, includeOpening: !draft, options: { ...this.options } }, event => {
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
          this.cache.remember(this.cached({ bestAction: candidates[0]?.actions[0] ?? null, candidates }))
        }
        this.emit()
      })
      if (generation !== this.generation || this.disposed) return
      this.complete = true
      this.snapshot = { ...this.snapshot, phase: 'complete', candidates: result.candidates }
      void this.cache.put(this.cached(result))
      this.emit()
    }
    catch (error) { this.fail(error, generation) }
  }

  private fail(error: unknown, generation: number) {
    if (generation !== this.generation || this.disposed) return
    this.enabled = false
    this.draftRequested = false
    this.snapshot = {
      ...this.snapshot, phase: 'error',
      error: { code: error instanceof EngineError ? error.code : 'runtime', message: String(error).slice(0, 400) },
    }
    this.emit()
  }
}
