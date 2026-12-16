import { GameState, Move, type Action } from '@5dcol/core'
import { formatPosition } from '@5dcol/core/fiveDUCI'

export function committedPosition(state: GameState): GameState {
  return state.pendingMoves.length
    ? { ...state, pendingMoves: [], multiverse: state.multiverseCommitted }
    : state
}

export function startsWithDraft(action: Action, draft: Move[]) {
  return Move.isSameList(action.moves.slice(0, draft.length), draft)
}

/** A restricted search may return the draft moves in a different order. */
export function orderDraft(action: Action, draft: Move[], base: GameState): Action {
  if (startsWithDraft(action, draft)) return action
  const remaining = [...action.moves]
  for (const move of draft) {
    const index = remaining.findIndex(item => Move.isSame(move, item))
    if (index < 0) throw new Error('Missing draft move in engine action')
    remaining.splice(index, 1)
  }
  const ordered = { moves: [...draft, ...remaining] }
  GameState.applyLegalAction(base, ordered)
  return ordered
}

export interface DraftCompletion {
  position: string
  draft: Move[]
  action: Action
}

export function validateCompletion(state: GameState, request: DraftCompletion) {
  const { draft, action, position } = request
  if (!draft.length || !Move.isSameList(state.pendingMoves, draft)
    || action.moves.length <= draft.length || !startsWithDraft(action, draft)) return false
  const base = committedPosition(state)
  if (formatPosition(base) !== position) return false
  GameState.applyLegalAction(base, action)
  return true
}
