import { GameState, type Action, type Move } from '@5dcol/core'
import { committedPosition, validateCompletion } from './draft'
import { formatPosition } from '@5dcol/core/fiveDUCI'

export interface AnalysisPreviewRequest {
  position: string
  draft?: Move[]
  actions: Action[]
  offset: number
}

export interface AnalysisSaveRequest {
  position: string
  actions: Action[]
  source: string
  mode: 'line' | 'next'
}

export function resolveAnalysisPreview(base: GameState, request: AnalysisPreviewRequest) {
  if (!Number.isInteger(request.offset) || request.offset < 0 || request.offset > request.actions.length
    || request.actions.length === 0 || request.actions.length > 12) return null
  if (request.draft) {
    if (!validateCompletion(base, { ...request, draft: request.draft, action: request.actions[0] })) return null
  }
  else if (base.pendingMoves.length || formatPosition(base) !== request.position) return null
  const before = request.actions.slice(0, Math.max(0, request.offset - 1))
    .reduce((state, action) => GameState.applyLegalAction(state, action), committedPosition(base))
  const action = request.actions[Math.max(0, request.offset - 1)]
  const state = request.offset === 0 ? base : GameState.applyLegalAction(before, action)
  const arrows = request.draft && request.offset <= 1 ? { moves: action.moves.slice(request.draft.length) } : action
  return { state, action: arrows, player: before.player, offset: request.offset }
}
