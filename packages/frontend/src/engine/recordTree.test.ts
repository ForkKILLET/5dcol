import { describe, expect, it } from 'vitest'
import { RecordDocument } from './recordTree'

const move = (fromX: number, toY: number) => ({
  moves: [{ from: { l: 0, t: 1, x: fromX, y: 6 }, to: { l: 0, t: 1, x: fromX, y: toY } }],
})

describe('saving an analysis variation', () => {
  it('does not replace the original continuation or change the active line', () => {
    const original = move(4, 4)
    const candidate = move(3, 4)
    const document = RecordDocument.create([original])
    const branchId = document.addVariationAtActiveCursor([candidate], 0, 'local-user')!
    expect(document.activeRecordLineId).toBe(0)
    expect(document.getLineFullActions(0)).toEqual([original])
    expect(document.getLineFullActions(branchId)).toEqual([candidate])
    expect(document.getLine(branchId)?.actionAuthorIds).toEqual(['local-user'])
    candidate.moves[0].to.y = 3
    expect(document.getLineFullActions(branchId)[0].moves[0].to.y).toBe(4)
  })

  it('creates a branch even at the end of an empty line', () => {
    const document = RecordDocument.create([])
    expect(document.addVariationAtActiveCursor([], 0)).toBeNull()
    const branchId = document.addVariationAtActiveCursor([move(4, 4)], 0)!
    expect(document.getLine(0)?.actions).toEqual([])
    expect(document.getLine(0)?.branchLineIdsBeforeAction.get(0)).toEqual([branchId])
    expect(document.activeRecordLineId).toBe(0)
  })
})
