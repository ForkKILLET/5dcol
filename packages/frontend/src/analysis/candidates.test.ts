import { describe, expect, it } from 'vitest'
import { candidateId, changedLine, reconcileCandidates } from './candidates'
import { findGameKeybindingConflict, normalizeGameKeybindingSettings } from '../engine/keybinding'

const action = (x: number) => ({ moves: [{ from: { l: 0, t: 1, x, y: 6 }, to: { l: 0, t: 1, x, y: 4 } }] })
const line = (rank: number, file: number, depth = 1) => ({
  rank, depth, actions: [action(file)], notation: ['x'], score: null,
})

describe('analysis candidate identity', () => {
  it('tracks the complete first action and ignores text, score and later actions', () => {
    const a = line(1, 0)
    const b = line(2, 0)
    b.actions.push(action(3))
    expect(candidateId(a)).toBe(candidateId(b))
    expect(changedLine(a, b)).toBe(true)
    b.actions[0].moves.push(...action(1).moves)
    expect(candidateId(a)).not.toBe(candidateId(b))
  })

  it('preserves colors through streamed rank changes, retains only pinned lines and merges returning moves', () => {
    const first = line(1, 1)
    const keep = new Set([candidateId(first)])
    const start = reconcileCandidates([], [first, line(2, 2)], keep)
    const duplicate = reconcileCandidates(start, [line(1, 2, 2), line(2, 2)], keep)
    expect(duplicate).toHaveLength(2)
    expect(duplicate[0].color).toBe(start[1].color)
    expect(duplicate[1]).toMatchObject({ candidate: first, retained: true })
    const back = reconcileCandidates(duplicate, [line(1, 2, 3), line(2, 1, 3)], keep)
    expect(back).toHaveLength(2)
    expect(back[1]).toMatchObject({ retained: false, color: start[0].color, candidate: { depth: 3 } })
    expect(reconcileCandidates(duplicate, [line(1, 2)], new Set())).toHaveLength(1)
  })

  it('only shares bindings between disjoint navigation scopes', () => {
    const bindings = normalizeGameKeybindingSettings({})
    const previous = bindings.recordPrevious[0]
    expect(findGameKeybindingConflict(bindings, 'enginePrevious', 0, previous)).toBeNull()
    expect(findGameKeybindingConflict(bindings, 'recordPrevious', 0, previous)).toBeNull()
    expect(findGameKeybindingConflict(bindings, 'candidateNext', null, previous)).toBe('enginePrevious')
    expect(findGameKeybindingConflict(bindings, 'candidateNext', null, bindings.submitMoves[0])).toBe('submitMoves')
  })
})
