import { GameState } from '@5dcol/core'
import { describe, expect, it } from 'vitest'
import { RecordDocument } from '@/engine/recordTree'
import { getAnalysisBranch, isSameAnalysisBranch } from './branch'
import { curveValue, scoreText } from './score'

const move = (x: number, y: number) => ({ moves: [{ from: { l: 0, t: 1, x, y: 6 }, to: { l: 0, t: 1, x, y } }] })

describe('analysis branch snapshots', () => {
  it('can select a branch for analysis without changing the document active line', () => {
    const document = RecordDocument.create([move(4, 4)])
    const branchId = document.addVariationAtActiveCursor([move(3, 4)], 0)!
    const active = document.getActiveLine().id
    const snapshot = getAnalysisBranch(document, GameState.create().initialMultiverse, branchId)
    expect(snapshot.actions).toEqual([move(3, 4)])
    expect(document.getActiveLine().id).toBe(active)
  })
  it('retains ancestor history and stable positions without including a sibling continuation', () => {
    const document = RecordDocument.create([move(4, 4), move(3, 4)])
    const branch = document.addVariationAtActiveCursor([move(2, 4)], 1)!
    document.setActiveLine(branch)
    const snapshot = getAnalysisBranch(document, GameState.create().initialMultiverse)
    expect(snapshot.prefix).toEqual([move(4, 4)])
    expect(snapshot.actions).toEqual([move(2, 4)])
    expect(snapshot.positions[0]).toEqual({ type: 'head', branchId: document.getLine(branch)!.branchId })
    expect(document.fromStudyPosition(snapshot.positions[1])).toEqual({ recordLineId: branch, recordActionIndex: 1 })
    document.insertActionAtActiveCursor(move(1, 4), 2)
    expect(snapshot.actions).toHaveLength(1)
  })

  it('ignores comments and clocks but invalidates changed moves, IDs, ancestry and initial positions', () => {
    const document = RecordDocument.create([move(4, 4)])
    const initial = GameState.create().initialMultiverse
    const snapshot = getAnalysisBranch(document, initial)
    document.replaceActionComments(0, 0, 'after', ['Changed comment'])
    expect(isSameAnalysisBranch(snapshot, getAnalysisBranch(document, initial))).toBe(true)
    expect(isSameAnalysisBranch(snapshot, { ...snapshot, actions: [{ ...move(4, 4), clock: { elapsedMs: 1, totalMs: 1 } }] })).toBe(true)
    expect(isSameAnalysisBranch(snapshot, { ...snapshot, actions: [move(4, 3)] })).toBe(false)
    expect(isSameAnalysisBranch(snapshot, { ...snapshot, positions: [{ type: 'head', branchId: 'changed' }] })).toBe(false)
    expect(isSameAnalysisBranch(snapshot, { ...snapshot, prefix: [move(3, 4)] })).toBe(false)
    expect(isSameAnalysisBranch(snapshot, getAnalysisBranch(document, structuredClone(initial)))).toBe(false)
    expect(isSameAnalysisBranch(snapshot, null)).toBe(false)
  })
})

describe('evaluation curve scores', () => {
  const score = { kind: 'cp' as const, value: 400, perspective: 0 as const, scale: 'test' }
  it('normalises perspective, saturates large scores and does not turn missing values into zero', () => {
    expect(curveValue(score)).toBe(0.5)
    expect(curveValue({ ...score, perspective: 1 })).toBe(-0.5)
    expect(curveValue({ ...score, value: 100_000 })).toBeLessThan(1)
    expect(curveValue({ ...score, kind: 'mate', value: -3 })).toBe(-1)
    expect(curveValue(null)).toBeNull()
    expect(curveValue({ ...score, value: NaN })).toBeNull()
    expect(curveValue({ ...score, value: 0 })).toBe(0)
  })
  it('retains score bounds and mate estimates in labels', () => {
    expect(scoreText({ ...score, bound: 'lower' })).toBe('>= cp +400')
    expect(scoreText({ ...score, kind: 'mate', value: -3, bound: 'upper' })).toBe('<= M-3')
    expect(scoreText(null)).toBe('')
  })
})
