import { Board, Coord, type GameState, Line, Move, Multiverse, type Action } from '@5dcol/core'
import { parseAction, parsePrincipalVariation } from '@5dcol/core/fiveDUCI'
import { EngineError, type EngineCandidate, type EngineEvent, type EngineRequest, type EngineResult } from '../types'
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

export function createKairosSearch(request: EngineRequest, emit: (event: EngineEvent) => void) {
  assertKairosPosition(request.state)
  const candidates = new Map<number, EngineCandidate>()
  const pending = new Map<number, KairosInfo>()
  let lastProgress = -Infinity
  let lastStats: KairosInfo | null = null

  const candidate = (info: KairosInfo) => {
    if (! info.pv) return
    // Bound preview/branch work even when the engine returns a very long PV.
    const fullLine = info.pv.split(/\s+submit(?:\s+|$)/).filter(Boolean)
    const parts = fullLine.slice(0, 12)
    let actions: Action[]
    try { actions = parsePrincipalVariation(parts.join(' submit '), request.state) }
    catch (error) { throw new EngineError('invalidResult', String(error)) }
    if (actions.length === 0) return
    const value: EngineCandidate = {
      rank: info.rank, depth: info.depth ?? 0, score: info.score, actions, notation: parts,
      truncated: fullLine.length > parts.length,
    }
    candidates.set(info.rank, value)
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
      try { bestAction = typeof response.bestmove === 'string' ? parseAction(response.bestmove, request.state) : null }
      catch (error) { throw new EngineError('invalidResult', String(error)) }
      const first = candidates.get(1)
      if (bestAction && (! first || ! sameAction(first.actions[0], bestAction))) {
        // A time-limited result may have no completed PV/score; never invent one.
        candidates.set(1, { rank: 1, depth: 0, score: null, actions: [bestAction], notation: [response.bestmove as string] })
      }
      if (! bestAction) candidates.clear()
      return { bestAction, candidates: [...candidates.values()].sort((a, b) => a.rank - b.rank) }
    },
  }
}

function sameAction(a: Action, b: Action) {
  return Move.isSameList(a.moves, b.moves)
}
