import type { Action, GameState, Move, Player } from '@5dcol/core'

export type EngineLimit =
  | { type: 'automatic' }
  | { type: 'depth', depth: number }
  | { type: 'clock', timeLeft: number, increment: number, delay: number, delayPerTimeline: number }

export interface EngineOptions {
  /** Fixed search budget; ignored when a different limit is selected. */
  movetime: number
  multiPV: number
  skillLevel?: number
  limit?: EngineLimit
  book?: boolean
}

export function normalizeEngineOptions(options: EngineOptions): EngineOptions {
  const millis = (value: number) => Math.min(86_400_000, Math.max(0, Number.isFinite(value) ? Math.round(value) : 0))
  const limit = options.limit
  return {
    movetime: limit ? 2_000 : Math.min(10_000, Math.max(250, Number.isFinite(options.movetime) ? Math.round(options.movetime) : 2_000)),
    multiPV: Math.min(3, Math.max(1, Number.isFinite(options.multiPV) ? Math.round(options.multiPV) : 1)),
    ...(options.skillLevel === undefined ? {} : {
      skillLevel: Math.min(8, Math.max(1, Number.isFinite(options.skillLevel) ? Math.round(options.skillLevel) : 8)),
    }),
    ...(limit ? { limit: limit.type === 'depth'
      ? { type: 'depth' as const, depth: Math.min(64, Math.max(1, Number.isFinite(limit.depth) ? Math.round(limit.depth) : 12)) }
      : limit.type === 'clock'
        ? { type: 'clock' as const, timeLeft: millis(limit.timeLeft), increment: millis(limit.increment), delay: millis(limit.delay), delayPerTimeline: millis(limit.delayPerTimeline) }
        : { type: 'automatic' as const } } : {}),
    ...(options.book === undefined ? {} : { book: options.book === true }),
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
  segments?: { serial: string, moves: string[][] }[]
  truncated?: boolean
}

export interface OpeningInfo {
  name: string | null
  moves: { action: Action, notation: string, weight: number }[]
}

export interface EngineProgress {
  /** Missing when not requested, null on lookup failure, empty moves outside theory. */
  opening?: OpeningInfo | null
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
  draft?: Move[]
  includeOpening?: boolean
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
