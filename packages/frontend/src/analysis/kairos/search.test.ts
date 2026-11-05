import { describe, expect, it } from 'vitest'
import { GameState } from '@5dcol/core'
import { importGameState } from '@5dcol/core/fiveDPGN'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { assertKairosPosition, createKairosSearch } from './search'

describe('Kairos search boundary', () => {
  it('rejects boards larger than its supported dimensions before running WASM', () => {
    const state = importGameState('[Size "9x9"]\n[9/9/9/9/9/9/9/9/K8:0:1:w]\n*')
    expect(() => assertKairosPosition(state)).toThrow('8x8')
  })

  it('treats no best action as unknown rather than an authoritative terminal result', () => {
    const state = GameState.create()
    const search = createKairosSearch({ state, position: formatPosition(state), options: { movetime: 250, multiPV: 1 } }, () => {})
    expect(search.finish({ ok: true, bestmove: null })).toEqual({ bestAction: null, candidates: [] })
    expect(GameState.findLegalAction(state)).not.toBeNull()
  })

  it('rejects illegal best actions/PVs and does not invent scores for a fallback action', () => {
    const state = GameState.create()
    const request = { state, position: formatPosition(state), options: { movetime: 250, multiPV: 1 } }
    const search = createKairosSearch(request, () => {})
    expect(() => search.finish({ ok: true, bestmove: '(0T1)e2e8' })).toThrow()
    const invalidPV = createKairosSearch(request, () => {})
    expect(() => invalidPV.onInfo('depth 2 score cp 10 pv (0T1)e2e8')).toThrow()
    const result = createKairosSearch(request, () => {}).finish({ ok: true, bestmove: '(0T1)e2e4' })
    expect(result.candidates[0].score).toBeNull()
    expect(result.candidates[0].actions).toHaveLength(1)
  })
})
