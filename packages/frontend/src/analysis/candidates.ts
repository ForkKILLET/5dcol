import { Action, type GameState, type Move } from '@5dcol/core'
import { formatContinuation } from '@5dcol/core/fiveDPGN'
import type { EngineCandidate } from './types'

export function candidateNotation(actions: Action[], state: GameState, draft?: Move[]) {
  const formatted = formatContinuation(actions, state, {
    includePieceSymbols: true, includeTravelMarkers: true, includeCaptureMarkers: true, includePromotionMarkers: true,
    omitUnnecessarySourceSquares: true, omitSingleMoveSourceBoards: true, includeCheckMarkers: false,
  })
  const segments = formatted.map((action, index) => {
    const moves = index === 0 && draft ? action.moves.slice(draft.length) : action.moves
    return { serial: action.serial, moves: moves.map(move => move.segments.map(segment => segment.text)) }
  })
  return { segments, notation: segments.map(({ serial, moves }) => serial + ' ' + moves.map(parts => parts.join('')).join(' ')) }
}

export interface CandidateRow {
  id: string
  candidate: EngineCandidate
  color: number
  retained: boolean
}

export function candidateId(candidate: EngineCandidate) {
  return JSON.stringify(candidate.actions[0].moves.map(({ from, to }) =>
    [from.l, from.t, from.x, from.y, to.l, to.t, to.x, to.y]))
}

export function changedLine(snapshot: EngineCandidate, latest: EngineCandidate) {
  return snapshot.actions.length !== latest.actions.length
    || snapshot.actions.some((action, i) => !Action.isSame(action, latest.actions[i]))
}

// MultiPV is streamed one rank at a time. A move can briefly occupy two ranks.
export function reconcileCandidates(previous: CandidateRow[], incoming: EngineCandidate[], pinned: Set<string>) {
  const live = new Map<string, EngineCandidate>()
  for (const candidate of incoming) {
    const id = candidateId(candidate)
    const other = live.get(id)
    if (!other || candidate.depth > other.depth) live.set(id, candidate)
  }
  const kept = previous.filter(row => pinned.has(row.id) && !live.has(row.id))
  const colors = new Map(previous.filter(row => live.has(row.id)).map(row => [row.id, row.color]))
  const rows = Array.from(live, ([id, candidate]) => {
    let color = colors.get(id)
    if (color === undefined) {
      color = [0, 1, 2].find(c => !Array.from(colors.values()).includes(c)) ?? 0
      colors.set(id, color)
    }
    return { id, candidate, color, retained: false }
  }).sort((a, b) => a.candidate.rank - b.candidate.rank)
  return [...rows, ...kept.map(row => ({ ...row, retained: true }))]
}
