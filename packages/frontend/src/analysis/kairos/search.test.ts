import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GameState } from '@5dcol/core'
import { importGameState } from '@5dcol/core/fiveDPGN'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { assertKairosPosition, createKairosSearch, kairosDraft } from './search'

describe('Kairos search boundary', () => {
  it('keeps the legal completion when a later action targets an unavailable timeline', () => {
    const state = importGameState(readFileSync(new URL('../../../../../test/fixtures/records/engine-multi-board.5dpgn', import.meta.url), 'utf8'))
    const draft = [{ from: { l: 2, t: 1, x: 0, y: 3 }, to: { l: 2, t: 1, x: 0, y: 2 } }]
    const search = createKairosSearch({ state, draft, position: formatPosition(state), options: { movetime: 250, multiPV: 1 } }, () => {})
    const bestmove = '(0T1)a1b1 (2T1)a1a2'
    search.onInfo(`depth 2 score cp 10 pv ${bestmove} submit (8T1)d4c3 submit`)
    const result = search.finish({ ok: true, bestmove })
    expect(result.candidates[0].truncated).toBe(true)
    expect(result.candidates[0].actions).toEqual([result.bestAction])
    expect(result.bestAction?.moves[0]).toEqual(draft[0])
  })

  it.each([['-0', -1], ['-1', -2]] as const)('encodes %sL as the native line immediately below 0', (label, l) => {
    const state = importGameState(`[Size "4x4"]\n[3k/4/4/K3:${label}:1:w]\n[3k/4/4/K3:0:1:w]\n*`)
    const draft = [{ from: { l, t: 1, x: 0, y: 3 }, to: { l: 0, t: 1, x: 1, y: 2 } }]
    expect(kairosDraft({ state, draft, position: formatPosition(state), options: { movetime: 250, multiPV: 1 } }))
      .toEqual([{ from: [-1, 1, 0, 0], to: [0, 1, 1, 1] }])
  })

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
