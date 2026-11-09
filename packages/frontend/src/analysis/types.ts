import type { Action, GameState, Player } from '@5dcol/core'

export interface EngineOptions {
  movetime: number
  multiPV: number
  skillLevel?: number
}

export function normalizeEngineOptions(options: EngineOptions): EngineOptions {
  return {
    movetime: Math.min(10_000, Math.max(250, Number.isFinite(options.movetime) ? Math.round(options.movetime) : 2_000)),
    multiPV: Math.min(3, Math.max(1, Number.isFinite(options.multiPV) ? Math.round(options.multiPV) : 1)),
    ...(options.skillLevel === undefined ? {} : {
      skillLevel: Math.min(8, Math.max(1, Number.isFinite(options.skillLevel) ? Math.round(options.skillLevel) : 8)),
    }),
  }
}

export interface EngineScore {
  kind: 'cp' | 'mate'
  value: number
  bound?: 'lower' | 'upper'
  perspective: Player
  scale: string
}

export interface EngineCandidate {
  rank: number
  depth: number
  score: EngineScore | null
  actions: Action[]
  notation: string[]
  truncated?: boolean
}

export interface EngineProgress {
  depth?: number
  nodes?: number
  nps?: number
  time?: number
  candidate?: EngineCandidate
}

export interface EngineResult {
  bestAction: Action | null
  candidates: EngineCandidate[]
}

export interface EngineRequest {
  state: GameState
  position: string
  options: EngineOptions
}

export type EngineEvent = { type: 'searching' } | { type: 'progress', progress: EngineProgress }

export interface EngineProvider {
  id: string
  build: string
  search(request: EngineRequest, onEvent: (event: EngineEvent) => void): Promise<EngineResult>
  stop(): void
  dispose(): void
}

export type EngineErrorCode = 'asset' | 'invalidResult' | 'runtime' | 'timeout' | 'unsupported' | 'unavailable' | 'version'

export class EngineError extends Error {
  constructor(public readonly code: EngineErrorCode, message: string) {
    super(message)
    this.name = 'EngineError'
  }
}

export interface AnalysisSnapshot {
  phase: 'idle' | 'loading' | 'searching' | 'complete' | 'paused' | 'error'
  positionKey: string
  candidates: EngineCandidate[]
  progress: EngineProgress
  error: { code: EngineErrorCode, message: string } | null
}
