import { Coord, GameState, Multiverse, type Action, type Move } from '@5dcol/core'
import { committedPosition, validateCompletion } from './draft'
import { formatPosition } from '@5dcol/core/fiveDUCI'

export const previewColors = [[150, 144, 223], [55, 170, 201], [213, 102, 164]] as const

export interface PreviewArrow {
  action: Action
  color: number
  opacity: number
}

export interface AnalysisPreviewRequest {
  browsing?: boolean
  comparison?: PreviewArrow[]
  color?: number
  focus?: { moveIndex: number, source: boolean }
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
  const lines = request.comparison ?? [{ action, color: request.color ?? 0, opacity: 0.82 }]
  const groups = lines.map(line => {
    if (request.draft && request.offset <= 1) {
      if (line.action !== request.actions[0] && !validateCompletion(base, { ...request, draft: request.draft, action: line.action })) return null
      return { ...line, action: { moves: line.action.moves.slice(request.draft.length) } }
    }
    return line
  }).filter(line => line !== null)
  const focus = request.focus && resolveFocus(request, before, state, action, request.focus)
  return { state, action: arrows, player: before.player, offset: request.offset, groups, focus,
    browsing: request.browsing ?? request.offset > 0 }
}

function resolveFocus(request: AnalysisPreviewRequest, before: GameState, state: GameState, action: Action, focus: NonNullable<AnalysisPreviewRequest['focus']>) {
  if (focus.source) {
    const move = request.actions[request.offset]?.moves[focus.moveIndex]
    if (!move) return
    return { l: move.from.l, m: Coord.boardIndex(move.from, state.player) }
  }
  let multiverse = before.multiverse
  for (const [i, move] of action.moves.entries()) {
    if (i === focus.moveIndex) return Multiverse.getMoveArrivalBoardIndex(move, before.player, multiverse)
    multiverse = Multiverse.applyMove(move, before.player, multiverse)
  }
}
