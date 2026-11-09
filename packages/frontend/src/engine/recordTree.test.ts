import { describe, expect, it } from 'vitest'
import type { StudyPatch } from '@5dcol/shared/protocol'
import { RecordDocument } from './recordTree'

const move = (fromX: number, toY: number) => ({
  moves: [{ from: { l: 0, t: 1, x: fromX, y: 6 }, to: { l: 0, t: 1, x: fromX, y: toY } }],
})

describe('shared analysis patches', () => {
  it.each(['append-action', 'create-branch'] as const)('applies %s with its source comment once, without moving the local cursor', (type) => {
    const document = RecordDocument.create([])
    const root = document.getLine(0)!.branchId
    const branchId = type === 'append-action' ? root : 'engine-branch'
    const action = { id: 'engine-action', branchId, action: move(4, 4), authorId: 'analyst', createdAt: 1 }
    const annotations = [{
      id: 'analysis:engine-action', type: 'comment' as const,
      target: { type: 'action' as const, actionId: action.id, position: 'after' as const },
      text: 'Kairos test', authorId: 'analyst', createdAt: 1, updatedAt: 1,
    }]
    const patch: StudyPatch = type === 'append-action'
      ? { type, branchId, position: { type: 'head', branchId: root }, action, annotations }
      : { type, branch: { id: branchId, parent: { type: 'head', branchId: root }, actionIds: [action.id], createdAt: 1 }, actions: [action], annotations }
    expect(document.applyStudyPatch(patch)).toBe(true)
    expect(document.applyStudyPatch(patch)).toBe(true)
    expect(document.serializeStudyActions()).toEqual([action])
    expect(document.serializeAnnotations()).toEqual(annotations)
    expect(document.activeRecordLineId).toBe(0)
    expect(document.fromStudyPosition({ type: 'after', actionId: action.id })).toEqual({ recordLineId: type === 'append-action' ? 0 : 1, recordActionIndex: 1 })
  })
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

  it('finds an identical existing branch and its first-action cursor without changing annotations', () => {
    const document = RecordDocument.create([move(4, 4)])
    const candidate = [move(3, 4), move(2, 3)]
    const branchId = document.addVariationAtActiveCursor(candidate, 0, 'original-author')!
    document.replaceActionComments(branchId, 0, 'before', ['Original comment'], { authorId: 'original-author' })
    const before = document.serializeLines()
    expect(document.findVariationAtActiveCursor(structuredClone(candidate), 0)).toEqual({ recordLineId: branchId, recordActionIndex: 1 })
    expect(document.serializeLines()).toEqual(before)
    expect(document.getActionComments(branchId, 0, 'before')[0]?.text).toBe('Original comment')
  })

  it('also matches the main continuation and sibling branches from a branch head', () => {
    const main = [move(4, 4), move(2, 3)]
    const document = RecordDocument.create(main)
    const first = document.addVariationAtActiveCursor([move(3, 4)], 0)!
    const sibling = document.addVariationAtActiveCursor([move(1, 4)], 0)!
    document.setActiveLine(first)
    expect(document.findVariationAtActiveCursor(main, 0)).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    expect(document.findVariationAtActiveCursor([move(1, 4)], 0)).toEqual({ recordLineId: sibling, recordActionIndex: 1 })
  })

  it('does not equate prefixes, later divergences, or different move ordering', () => {
    const first = move(4, 4)
    const second = move(3, 4)
    const document = RecordDocument.create([first, second])
    expect(document.findVariationAtActiveCursor([first], 0)).toBeNull()
    expect(document.findVariationAtActiveCursor([first, move(2, 3)], 0)).toBeNull()
    const action = { moves: [...first.moves, ...second.moves] }
    const multi = RecordDocument.create([action])
    expect(multi.findVariationAtActiveCursor([{ moves: [...action.moves].reverse() }], 0)).toBeNull()
  })

  it('can reuse the first action of a longer alternative when the current continuation differs', () => {
    const document = RecordDocument.create([move(4, 4)])
    const action = move(3, 4)
    const branch = document.addVariationAtActiveCursor([action, move(2, 3)], 0)!
    document.replaceActionComments(branch, 0, 'after', ['Original comment'])
    const before = structuredClone(document.serializeLines())
    expect(document.insertActionAtActiveCursor(action, 0)).toBeNull()
    expect(document.findVariationAtActiveCursor([action], 0, 'prefix')).toEqual({ recordLineId: branch, recordActionIndex: 1 })
    expect(document.findVariationAtActiveCursor([move(1, 4)], 0, 'prefix')).toBeNull()
    expect(document.findVariationAtActiveCursor([], 0, 'prefix')).toBeNull()
    expect(document.serializeLines()).toEqual(before)
    expect(document.getActionComments(branch, 0, 'after').map(comment => comment.text)).toEqual(['Original comment'])
  })
})

describe('inserting the next analysis action', () => {
  it('appends directly to the current line and keeps the whole multi-board action', () => {
    const document = RecordDocument.create([])
    const action = { moves: [...move(4, 4).moves, ...move(3, 4).moves] }
    const target = document.insertActionAtActiveCursor(action, 0, 'local-user')
    expect(target).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    expect(document.serializeLines()).toHaveLength(1)
    expect(document.getLine(0)?.actions).toEqual([action])
    expect(document.getLine(0)?.actionAuthorIds).toEqual(['local-user'])
    expect(document.getLine(0)?.actionIds).toHaveLength(1)
    expect(document.getLine(0)?.actionCreatedAts).toHaveLength(1)
    action.moves[0].to.y = 3
    expect(document.getLine(0)?.actions[0].moves[0].to.y).toBe(4)
  })

  it('reuses the current continuation without changing it or its comments', () => {
    const first = move(4, 4)
    const second = move(3, 4)
    const document = RecordDocument.create([first, second])
    document.replaceActionComments(0, 0, 'after', ['Original comment'])
    const before = structuredClone(document.serializeLines())
    const annotations = document.serializeAnnotations()
    expect(document.insertActionAtActiveCursor(first, 0)).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    expect(document.insertActionAtActiveCursor(second, 1)).toEqual({ recordLineId: 0, recordActionIndex: 2 })
    expect(document.serializeLines()).toEqual(before)
    expect(document.serializeAnnotations()).toEqual(annotations)
  })

  it('preserves a different continuation instead of splicing in an incompatible turn', () => {
    const document = RecordDocument.create([move(4, 4)])
    const before = structuredClone(document.serializeLines())
    expect(document.insertActionAtActiveCursor(move(3, 4), 0)).toBeNull()
    expect(document.serializeLines()).toEqual(before)
  })

  it('does not switch to an existing sibling branch when inserting into the current line', () => {
    const document = RecordDocument.create([])
    const action = move(4, 4)
    const sibling = document.addVariationAtActiveCursor([action, move(3, 4)], 0)!
    expect(document.insertActionAtActiveCursor(action, 0)).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    expect(document.activeRecordLineId).toBe(0)
    expect(document.serializeLines()).toHaveLength(2)
    expect(document.getLine(0)?.actions).toEqual([action])
    expect(document.getLine(0)?.branchLineIdsBeforeAction.get(0)).toEqual([sibling])
    expect(document.getLine(sibling)?.actions).toHaveLength(2)
  })

  it('inserts at the end of a nested line with the correct global cursor and author', () => {
    const document = RecordDocument.create([move(4, 4), move(3, 4)])
    const branch = document.addVariationAtActiveCursor([move(2, 3)], 1)!
    document.setActiveLine(branch)
    const action = move(1, 4)
    expect(document.insertActionAtActiveCursor(action, 2, 'local-user')).toEqual({ recordLineId: branch, recordActionIndex: 2 })
    expect(document.activeRecordLineId).toBe(branch)
    expect(document.serializeLines()).toHaveLength(2)
    expect(document.getLine(branch)?.actions).toEqual([move(2, 3), action])
    expect(document.getLine(branch)?.actionAuthorIds).toEqual([undefined, 'local-user'])
    expect(document.getLine(0)?.actions).toEqual([move(4, 4), move(3, 4)])
  })

  it('does not mistake part of a multi-board action for the next action', () => {
    const first = move(4, 4)
    const action = { moves: [...first.moves, ...move(3, 4).moves] }
    const document = RecordDocument.create([action])
    expect(document.insertActionAtActiveCursor(first, 0)).toBeNull()
    expect(document.insertActionAtActiveCursor({ moves: [...action.moves].reverse() }, 0)).toBeNull()
    expect(document.insertActionAtActiveCursor(action, 0)).toEqual({ recordLineId: 0, recordActionIndex: 1 })
    expect(document.getLine(0)?.actions).toEqual([action])
  })

  it('inserts into the same line after an explicit future deletion and prunes obsolete annotations', () => {
    const document = RecordDocument.create([move(4, 4), move(3, 4)])
    document.replaceActionComments(0, 0, 'after', ['Keep this'])
    document.replaceActionComments(0, 1, 'after', ['Delete this'])
    const sibling = document.addVariationAtActiveCursor([move(2, 3)], 1)!
    document.replaceActionComments(sibling, 0, 'after', ['Delete this branch'])
    const firstId = document.getLine(0)?.actionIds[0]
    document.deleteFuture(0, 1)
    const action = move(1, 4)
    expect(document.insertActionAtActiveCursor(action, 1)).toEqual({ recordLineId: 0, recordActionIndex: 2 })
    expect(document.serializeLines()).toHaveLength(1)
    expect(document.getLine(0)?.actions).toEqual([move(4, 4), action])
    expect(document.getLine(0)?.actionIds[0]).toBe(firstId)
    expect(document.getLine(sibling)).toBeUndefined()
    expect(document.serializeAnnotations().map(annotation => annotation.type === 'comment' ? annotation.text : '')).toEqual(['Keep this'])
  })
})
