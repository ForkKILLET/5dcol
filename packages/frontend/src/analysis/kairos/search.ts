import { Board, Coord, GameState, Line, Move, Multiverse, type Action } from '@5dcol/core'
import { orderDraft } from '../draft'
import { parseAction, parsePrincipalVariation } from '@5dcol/core/fiveDUCI'
import { formatContinuation } from '@5dcol/core/fiveDPGN'
import { EngineError, type EngineCandidate, type EngineEvent, type EngineRequest, type EngineResult, type OpeningInfo } from '../types'
import { parseKairosInfo, type KairosInfo } from './info'

export function assertKairosPosition(state: GameState) {
  const even = Multiverse.hasNegativeZeroLine(state.initialMultiverse)
  let count = 0
  for (const [l, line] of Multiverse.getLineEntries(state.multiverseCommitted)) {
    if (! line) continue
    const nativeLine = ! even && l < 0 ? l + 1 : l
    if (Math.abs(nativeLine) >= 2_000) throw new EngineError('unsupported', 'Kairos timeline coordinate limit exceeded')
    for (const [m, board] of Line.getBoardEntries(line)) {
      if (! board) continue
      const size = Board.getSize(board)
      if (size.width > 8 || size.height > 8) throw new EngineError('unsupported', 'Kairos supports boards up to 8x8')
      if (Coord.turn(m, m % 2) >= 2_000 || ++count > 2_000) {
        throw new EngineError('unsupported', 'Kairos browser position limit exceeded')
      }
    }
  }
  if (state.pendingMoves.length > 0) throw new EngineError('unsupported', 'Pending actions are not supported')
}

export function kairosDraft({ state, draft }: EngineRequest) {
  if (!draft?.length) return undefined
  const even = Multiverse.hasNegativeZeroLine(state.initialMultiverse)
  return draft.map(({ from, to }) => {
    const board = Multiverse.getBoard(state.multiverseCommitted, from, state.player)
    if (!board) throw new EngineError('invalidResult', 'Missing draft source board')
    const { height } = Board.getSize(board)
    const coord = ({ l, t, x, y }: Coord) => [!even && l < 0 ? l + 1 : l, t, x, height - 1 - y]
    return { from: coord(from), to: coord(to) }
  })
}

export function lookupOpening(request: EngineRequest, call: (command: Record<string, unknown>) => Record<string, unknown>): OpeningInfo | null {
  try {
    const response = call({ cmd: 'book', position: request.position.slice('position '.length) })
    if (response.ok !== true || !Array.isArray(response.moves)) return null
    const opening = response.opening
    const name = opening && typeof opening === 'object' && 'name' in opening && typeof opening.name === 'string'
      ? opening.name : null
    // Known theory also includes moves Kairos never picks. Only show its weighted repertoire.
    const moves: OpeningInfo['moves'] = []
    for (const item of response.moves) {
      if (item.play === false) continue
      if (item.play !== true || !Number.isSafeInteger(item.weight) || item.weight <= 0 || typeof item.pgn !== 'string') return null
      moves.push({ action: parseAction(item.lan, request.state), notation: item.pgn, weight: item.weight })
    }
    return { name, moves }
  }
  catch { return null }
}

export function createKairosSearch(request: EngineRequest, emit: (event: EngineEvent) => void) {
  assertKairosPosition(request.state)
  const candidates = new Map<number, EngineCandidate>()
  const pending = new Map<number, KairosInfo>()
  let lastProgress = -Infinity
  let lastStats: KairosInfo | null = null
  const formatted = new Map<number, { pv: string, actions: Action[], notation: string[], truncated: boolean }>()
  const notation = (actions: Action[]) => formatContinuation(actions, request.state, {
    includePieceSymbols: true, includeTravelMarkers: true, includeCaptureMarkers: true, includePromotionMarkers: true,
    omitUnnecessarySourceSquares: true, omitSingleMoveSourceBoards: true, includeCheckMarkers: false,
  })
    .map((action, index) => {
      const moves = index === 0 && request.draft ? action.moves.slice(request.draft.length) : action.moves
      return `${action.serial} ${moves.map(move => move.text).join(' ')}`
    })

  const candidate = (info: KairosInfo) => {
    if (! info.pv) return
    const cached = formatted.get(info.rank)
    if (cached?.pv === info.pv) {
      const value = { rank: info.rank, depth: info.depth ?? 0, score: info.score, actions: cached.actions, notation: cached.notation, truncated: cached.truncated }
      candidates.set(info.rank, value)
      emit({ type: 'progress', progress: { candidate: value } })
      return
    }
    // Bound preview/branch work even when the engine returns a very long PV.
    const fullLine = info.pv.split(/\s+submit(?:\s+|$)/).filter(Boolean)
    const parts = fullLine.slice(0, 12)
    let actions: Action[]
    try {
      if (parts.length && request.draft?.length) {
        const ordered = orderDraft(parseAction(parts[0], request.state), request.draft, request.state)
        if (ordered.moves.length <= request.draft.length) return
        actions = [ordered]
        // A reordered jump may invalidate later timeline indices. Keep the legal prefix.
        let state = GameState.applyLegalAction(request.state, ordered)
        for (const part of parts.slice(1)) {
          try {
            const action = parseAction(part, state)
            state = GameState.applyLegalAction(state, action)
            actions.push(action)
          }
          catch { break }
        }
      }
      else actions = parsePrincipalVariation(parts.join(' submit '), request.state)
    }
    catch (error) { throw new EngineError('invalidResult', String(error)) }
    if (actions.length === 0) return
    const value: EngineCandidate = {
      rank: info.rank, depth: info.depth ?? 0, score: info.score, actions,
      notation: notation(actions),
      truncated: fullLine.length > actions.length,
    }
    candidates.set(info.rank, value)
    formatted.set(info.rank, { pv: info.pv, actions, notation: value.notation, truncated: Boolean(value.truncated) })
    emit({ type: 'progress', progress: { candidate: value } })
  }
  const flush = () => {
    for (const info of pending.values()) candidate(info)
    pending.clear()
    if (lastStats) {
      const { depth, nodes, nps, time } = lastStats
      emit({ type: 'progress', progress: { depth, nodes, nps, time } })
    }
    lastProgress = performance.now()
  }
  return {
    onInfo(line: string) {
      const info = parseKairosInfo(line, request.state.player)
      if (! info || info.rank < 1 || info.rank > request.options.multiPV) return
      lastStats = info
      if (info.pv) pending.set(info.rank, info)
      if (performance.now() - lastProgress >= 180) flush()
    },
    finish(response: Record<string, unknown>): EngineResult {
      if (response.ok !== true) throw new EngineError('runtime', String(response.error ?? 'Kairos rejected the search'))
      flush()
      if (response.bestmove !== null && typeof response.bestmove !== 'string') {
        throw new EngineError('invalidResult', 'Missing Kairos bestmove field')
      }
      let bestAction: Action | null
      try {
        bestAction = typeof response.bestmove === 'string' ? parseAction(response.bestmove, request.state) : null
        if (bestAction && request.draft?.length) {
          bestAction = orderDraft(bestAction, request.draft, request.state)
          if (bestAction.moves.length <= request.draft.length) bestAction = null
        }
      }
      catch (error) { throw new EngineError('invalidResult', String(error)) }
      const first = candidates.get(1)
      if (bestAction && (! first || ! sameAction(first.actions[0], bestAction))) {
        // A time-limited result may have no completed PV/score; never invent one.
        candidates.set(1, { rank: 1, depth: 0, score: null, actions: [bestAction], notation: notation([bestAction]) })
      }
      if (! bestAction) candidates.clear()
      return { bestAction, candidates: [...candidates.values()].sort((a, b) => a.rank - b.rank) }
    },
  }
}

function sameAction(a: Action, b: Action) {
  return Move.isSameList(a.moves, b.moves)
}
