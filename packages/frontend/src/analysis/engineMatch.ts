import { GameState, type Action } from '@5dcol/core'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import type { EngineOpponent } from './opponent'
import { EngineError, type EngineErrorCode, type EngineProvider } from './types'

export interface EngineMatchSnapshot {
  phase: 'idle' | 'loading' | 'searching' | 'playing' | 'paused' | 'error'
  error: { code: EngineErrorCode, message: string } | null
}

export class EngineMatchSession {
  private state: GameState | null = null
  private context = ''
  private available = false
  private paused: boolean
  private generation = 0
  private disposed = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private snapshot: EngineMatchSnapshot = { phase: 'idle', error: null }

  constructor(
    private readonly provider: EngineProvider,
    private readonly opponent: EngineOpponent,
    private readonly publish: (snapshot: EngineMatchSnapshot) => void,
    private readonly apply: (action: Action, position: string) => boolean,
    private readonly cancelPlayback: () => void,
  ) {
    this.paused = opponent.paused
  }

  setPosition(state: GameState | null, context: string, available: boolean) {
    if (this.disposed) return
    if (this.context === context && this.available === available
      && this.state?.multiverseCommitted === state?.multiverseCommitted && this.state?.player === state?.player
      && (this.snapshot.phase === 'playing' || this.state?.pendingMoves.length === state?.pendingMoves.length)) return
    this.cancel()
    this.state = state
    this.context = context
    this.available = available
    this.schedule()
  }

  setPaused(paused: boolean) {
    if (this.disposed) return
    this.paused = paused
    this.cancel()
    this.schedule()
  }

  retry() {
    this.setPaused(false)
  }

  dispose() {
    this.disposed = true
    this.cancel()
    this.provider.dispose()
  }

  private emit(phase: EngineMatchSnapshot['phase'], error: EngineMatchSnapshot['error'] = null) {
    this.snapshot = { phase, error }
    if (!this.disposed) this.publish(this.snapshot)
  }

  private cancel() {
    this.generation++
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.provider.stop()
    if (this.snapshot.phase === 'playing') {
      this.snapshot = { phase: 'idle', error: null }
      this.cancelPlayback()
    }
  }

  private schedule() {
    if (this.paused || !this.available || this.state?.pendingMoves.length) {
      this.emit('paused')
      return
    }
    if (!this.state || this.state.player !== this.opponent.player) {
      this.emit('idle')
      return
    }
    this.emit('loading')
    const generation = this.generation
    this.timer = setTimeout(() => {
      this.timer = null
      void this.search(generation)
    }, 0)
  }

  private async search(generation: number) {
    const state = this.state!
    try {
      if (this.provider.id !== this.opponent.provider || this.provider.build !== this.opponent.build) {
        throw new EngineError('version', 'The saved engine build is not available')
      }
      const position = formatPosition(state)
      const result = await this.provider.search({
        state, position,
        options: {
          movetime: this.opponent.movetime, multiPV: 1, skillLevel: this.opponent.skillLevel, book: this.opponent.book,
          ...(this.opponent.timeMode === 'automatic' ? { limit: { type: 'automatic' as const } } : {}),
        },
      }, event => {
        if (!this.disposed && generation === this.generation && event.type === 'searching') this.emit('searching')
      })
      if (this.disposed || generation !== this.generation) return
      if (!result.bestAction) throw new EngineError('invalidResult', 'The engine returned no action for an ongoing game')
      // Providers are not trusted to validate results, even when the first adapter already does so.
      try { GameState.applyLegalAction(state, result.bestAction) }
      catch (error) { throw new EngineError('invalidResult', String(error)) }
      this.emit('playing')
      if (!this.apply(result.bestAction, position)) throw new EngineError('invalidResult', 'The position changed before playback')
    }
    catch (error) {
      if (this.disposed || generation !== this.generation) return
      this.emit('error', { code: error instanceof EngineError ? error.code : 'runtime', message: String(error).slice(0, 400) })
    }
  }
}
