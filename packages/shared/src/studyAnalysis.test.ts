import { GameState, type Action } from '@5dcol/core'
import { describe, expect, it, vi } from 'vitest'
import { StudyCommandSchema, type StudyAnalysisSaveCommand, type StudyPosition, type StudyRoom } from './protocol'
import { applyStudyPatchToStudyRoom, createStudyPatchFromCommand } from './studyDocument'

const e4: Action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
const e5: Action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 1 }, to: { l: 0, t: 1, x: 4, y: 3 } }] }
const d4: Action = { moves: [{ from: { l: 0, t: 1, x: 3, y: 6 }, to: { l: 0, t: 1, x: 3, y: 4 } }] }
const c5: Action = { moves: [{ from: { l: 0, t: 1, x: 2, y: 1 }, to: { l: 0, t: 1, x: 2, y: 3 } }] }
const nf3: Action = { moves: [{ from: { l: 0, t: 2, x: 6, y: 7 }, to: { l: 0, t: 2, x: 5, y: 5 } }] }
const head: StudyPosition = { type: 'head', branchId: 'root' }

function room(): StudyRoom {
  return {
    id: 'study', name: 'Analysis test', ownerUserId: 'owner', private: false, members: [], version: 0, createdAt: 1, updatedAt: 1,
    document: {
      id: 'study', title: 'Analysis test', initialMultiverse: GameState.create().initialMultiverse,
      rootBranchId: 'root', branches: [{ id: 'root', parent: null, actionIds: [], createdAt: 1 }],
      actions: [], annotations: [], createdAt: 1, updatedAt: 1,
    },
  }
}

function command(actions: Action[], mode: 'line' | 'next' = 'line', position = head): StudyAnalysisSaveCommand {
  return { type: 'save-analysis', requestId: 'request', actions, mode, position, source: 'Kairos test, Depth 3, cp +20' }
}

describe('atomic study analysis saves', () => {
  it('adds a whole line and its server-authored source comment in one patch', () => {
    const study = room()
    const before = structuredClone(study)
    const result = createStudyPatchFromCommand(study, 'analyst', command([e4, e5, nf3]), { now: () => 42 })
    expect(study).toEqual(before)
    expect(result).toMatchObject({ patch: { type: 'create-branch', actions: [{ authorId: 'analyst' }, { authorId: 'analyst' }, { authorId: 'analyst' }] } })
    if (!('patch' in result)) throw new Error('Missing patch')
    applyStudyPatchToStudyRoom(study, result.patch, { now: () => 42 })
    expect(study.version).toBe(1)
    expect(study.document.branches).toHaveLength(2)
    expect(study.document.branches[0].actionIds).toEqual([])
    expect(study.document.actions.map(node => node.action)).toEqual([e4, e5, nf3])
    expect(study.document.annotations).toEqual([expect.objectContaining({
      type: 'comment', authorId: 'analyst', text: 'Kairos test, Depth 3, cp +20', createdAt: 42,
      target: { type: 'action', actionId: study.document.actions[0].id, position: 'after' },
    })])
  })

  it('appends only the next action to the current branch, with no extra branch', () => {
    const study = room()
    const result = createStudyPatchFromCommand(study, 'analyst', command([e4, e5, nf3], 'next'))
    expect(result).toMatchObject({ patch: { type: 'append-action', branchId: 'root' } })
    if ('patch' in result) applyStudyPatchToStudyRoom(study, result.patch)
    expect(study.document.branches).toHaveLength(1)
    expect(study.document.actions.map(node => node.action)).toEqual([e4])
    expect(study.document.annotations).toHaveLength(1)
  })

  it('branches instead of replacing a different continuation', () => {
    const study = room()
    const first = createStudyPatchFromCommand(study, 'owner', command([e4], 'next'))
    if ('patch' in first) applyStudyPatchToStudyRoom(study, first.patch)
    const original = structuredClone(study.document.actions[0])
    const result = createStudyPatchFromCommand(study, 'analyst', command([d4], 'next'))
    expect(result).toMatchObject({ patch: { type: 'create-branch', actions: [{ action: d4 }] } })
    if ('patch' in result) applyStudyPatchToStudyRoom(study, result.patch)
    expect(study.document.actions[0]).toEqual(original)
    expect(study.document.branches).toHaveLength(2)
    expect(study.document.actions).toHaveLength(2)
  })

  it('reuses duplicate full lines, including saves at a branch head, without modifying authors or comments', () => {
    const study = room()
    const first = createStudyPatchFromCommand(study, 'owner', command([e4, e5, nf3]))
    if ('patch' in first) applyStudyPatchToStudyRoom(study, first.patch)
    const before = structuredClone(study)
    for (const position of [head, { type: 'head', branchId: study.document.branches[1].id } as const]) {
      expect(createStudyPatchFromCommand(study, 'another-user', { ...command([e4, e5, nf3], 'line', position), source: 'Different source' }))
        .toEqual({ reuse: { type: 'after', actionId: study.document.actions[0].id } })
    }
    expect(study).toEqual(before)
  })

  it('reuses the current next action and longer alternatives but does not equate full-line prefixes', () => {
    const study = room()
    const main = createStudyPatchFromCommand(study, 'owner', command([d4], 'next'))
    if ('patch' in main) applyStudyPatchToStudyRoom(study, main.patch)
    const line = createStudyPatchFromCommand(study, 'owner', command([e4, e5, nf3]))
    if ('patch' in line) applyStudyPatchToStudyRoom(study, line.patch)
    expect(createStudyPatchFromCommand(study, 'another', command([d4], 'next')))
      .toEqual({ reuse: { type: 'after', actionId: study.document.actions[0].id } })
    expect(createStudyPatchFromCommand(study, 'another', command([e4], 'next')))
      .toEqual({ reuse: { type: 'after', actionId: study.document.actions[1].id } })
    expect(createStudyPatchFromCommand(study, 'another', command([e4], 'line'))).toMatchObject({ patch: { type: 'create-branch' } })
  })

  it('reconstructs the full ancestor path before validating a nested continuation', () => {
    const study = room()
    const main = createStudyPatchFromCommand(study, 'owner', command([e4], 'next'))
    if ('patch' in main) applyStudyPatchToStudyRoom(study, main.patch)
    const afterWhite: StudyPosition = { type: 'after', actionId: study.document.actions[0].id }
    const branch = createStudyPatchFromCommand(study, 'owner', command([c5], 'line', afterWhite))
    if ('patch' in branch) applyStudyPatchToStudyRoom(study, branch.patch)
    const nested = createStudyPatchFromCommand(study, 'analyst', command([nf3], 'next', { type: 'after', actionId: study.document.actions[1].id }))
    expect(nested).toMatchObject({ patch: { type: 'append-action', branchId: study.document.branches[1].id, action: { action: nf3 } } })
  })

  it('rejects illegal later actions before allocating IDs or applying any part of the line', () => {
    const study = room()
    const before = structuredClone(study)
    const createEntityId = vi.fn(() => 'unexpected-id')
    expect(createStudyPatchFromCommand(study, 'analyst', command([e4, e4]), { createEntityId })).toEqual({ reason: 'conflict' })
    expect(createEntityId).not.toHaveBeenCalled()
    expect(study).toEqual(before)
  })

  it('rejects deleted bases and malformed ancestry without mutating the document', () => {
    const study = room()
    expect(createStudyPatchFromCommand(study, 'analyst', command([e4], 'line', { type: 'after', actionId: 'deleted' })))
      .toEqual({ reason: 'target-not-found' })
    study.document.branches[0].parent = head
    const before = structuredClone(study)
    expect(createStudyPatchFromCommand(study, 'analyst', command([e4]))).toEqual({ reason: 'target-not-found' })
    expect(study).toEqual(before)
  })

  it('bounds incoming lines and source comments', () => {
    expect(StudyCommandSchema.safeParse(command([])).success).toBe(false)
    expect(StudyCommandSchema.safeParse(command(Array(13).fill(e4))).success).toBe(false)
    expect(StudyCommandSchema.safeParse({ ...command([e4]), source: 'x'.repeat(513) }).success).toBe(false)
    expect(StudyCommandSchema.safeParse(command([e4])).success).toBe(true)
  })
})
