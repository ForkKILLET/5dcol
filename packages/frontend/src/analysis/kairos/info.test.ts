import { describe, expect, it } from 'vitest'
import { Player } from '@5dcol/core'
import { parseKairosInfo } from './info'

describe('Kairos progress parsing', () => {
  it('preserves multi-action PV text and numeric search metrics', () => {
    expect(parseKairosInfo('info depth 4 multipv 2 score cp 123 nodes 2345 nps 900 time 42 pv (0T1)e2e4 submit (0T1)e7e5 submit', Player.W))
      .toEqual({ depth: 4, rank: 2, score: { kind: 'cp', value: 123, perspective: Player.W, scale: 'kairos-normalised-advantage', bound: undefined }, nodes: 2345, nps: 900, time: 42, pv: '(0T1)e2e4 submit (0T1)e7e5 submit' })
  })
  it('converts black scores and bounds to white perspective, including mate estimates', () => {
    expect(parseKairosInfo('depth 3 score cp 100 lowerbound', Player.B)?.score).toMatchObject({ value: -100, bound: 'upper' })
    expect(parseKairosInfo('depth 3 score mate -2', Player.B)?.score).toMatchObject({ kind: 'mate', value: 2, scale: 'search-estimate' })
    expect(Object.is(parseKairosInfo('depth 1 score cp 0', Player.B)?.score?.value, -0)).toBe(false)
  })
  it('does not invent scores for missing/malformed data or parse diagnostic text as PV', () => {
    expect(parseKairosInfo('info string mate1 scan pending', Player.W)).toBeNull()
    expect(parseKairosInfo('depth 2 score cp NaN nodes -5', Player.W)).toMatchObject({ depth: 2, score: null })
    expect(parseKairosInfo('info unknown', Player.W)).toBeNull()
  })
})
