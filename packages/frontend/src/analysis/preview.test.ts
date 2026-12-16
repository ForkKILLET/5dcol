import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GameState } from '@5dcol/core'
import { importGameState, formatActions, formatContinuation } from '@5dcol/core/fiveDPGN'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { resolveAnalysisPreview } from './preview'
import { orderDraft, validateCompletion } from './draft'

const e4 = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
const e5 = { moves: [{ from: { l: 0, t: 1, x: 4, y: 1 }, to: { l: 0, t: 1, x: 4, y: 3 } }] }

describe('ephemeral analysis continuations', () => {
  it('compares arrows without entering a line and treats offset zero in a line as read-only', () => {
    const base = GameState.create()
    const d4 = { moves: [{ from: { ...e4.moves[0].from, x: 3 }, to: { ...e4.moves[0].to, x: 3 } }] }
    const comparison = [e4, d4].map((action, color) => ({ action, color, opacity: 0.8 }))
    const request = { position: formatPosition(base), actions: [e4, e5], offset: 0 }
    const compared = resolveAnalysisPreview(base, { ...request, comparison })!
    expect(compared.groups).toEqual(comparison)
    expect(compared.browsing).toBe(false)
    expect(compared.state).toBe(base)
    expect(resolveAnalysisPreview(base, { ...request, browsing: true })?.browsing).toBe(true)
    const source = resolveAnalysisPreview(base, { ...request, offset: 1, focus: { moveIndex: 0, source: true } })
    const target = resolveAnalysisPreview(base, { ...request, offset: 1, focus: { moveIndex: 0, source: false } })
    expect(source?.focus).toEqual(target?.focus)
    expect(target?.focus?.l).toBe(0)
  })

  it('shows only the remainder and rejects a changed draft without modifying either position', () => {
    const base = importGameState(readFileSync(new URL('../../../../test/fixtures/records/engine-multi-board.5dpgn', import.meta.url), 'utf8'))
    const [first, second] = [0, 2].map(l => ({ from: { l, t: 1, x: 0, y: 3 }, to: { l, t: 1, x: 0, y: 2 } }))
    const draft = [second]
    const pending = GameState.create([], draft, base.initialMultiverse)
    const before = structuredClone(pending)
    const action = orderDraft({ moves: [first, second] }, draft, base)
    const request = { position: formatPosition(base), draft, actions: [action], offset: 0 }
    expect(action.moves).toEqual([second, first])
    expect(resolveAnalysisPreview(pending, request)?.state).toBe(pending)
    const preview = resolveAnalysisPreview(pending, { ...request, offset: 1 })!
    expect(preview.action.moves).toEqual([first])
    expect(preview.state.actions).toEqual([action])
    expect(resolveAnalysisPreview(GameState.create([], [first], base.initialMultiverse), request)).toBeNull()
    expect(resolveAnalysisPreview(base, request)).toBeNull()
    expect(validateCompletion(pending, { ...request, action: { moves: draft } })).toBe(false)
    expect(validateCompletion(pending, { ...request, action: { moves: [first, second] } })).toBe(false)
    expect(() => orderDraft({ moves: [first] }, draft, base)).toThrow()
    expect(pending).toEqual(before)
  })

  it('previews complete actions without mutating the base or advancing its document cursor', () => {
    const base = GameState.create()
    const before = structuredClone(base)
    const request = { position: formatPosition(base), actions: [e4, e5], offset: 0 }
    expect(resolveAnalysisPreview(base, request)?.state).toBe(base)
    const preview = resolveAnalysisPreview(base, { ...request, offset: 2 })!
    expect(preview.state.actionIndex).toBe(2)
    expect(preview.state.actions).toEqual([e4, e5])
    expect(preview.action).toBe(e5)
    expect(base).toEqual(before)
  })

  it('rejects stale positions, pending moves and invalid preview offsets', () => {
    const base = GameState.create()
    const request = { position: formatPosition(base), actions: [e4], offset: 1 }
    expect(resolveAnalysisPreview(GameState.applyLegalAction(base, e4), request)).toBeNull()
    expect(resolveAnalysisPreview({ ...base, pendingMoves: e4.moves }, request)).toBeNull()
    for (const offset of [-1, 0.5, 2, Infinity]) expect(resolveAnalysisPreview(base, { ...request, offset })).toBeNull()
  })

  it('does not split a multi-board action while previewing it', () => {
    const base = importGameState(readFileSync(new URL('../../../../test/fixtures/records/engine-multi-board.5dpgn', import.meta.url), 'utf8'))
    const action = { moves: [0, 2].map(l => ({ from: { l, t: 1, x: 0, y: 3 }, to: { l, t: 1, x: 0, y: 2 } })) }
    const preview = resolveAnalysisPreview(base, { position: formatPosition(base), actions: [action], offset: 1 })!
    expect(preview.state.actionIndex).toBe(base.actionIndex + 1)
    expect(preview.state.pendingMoves).toEqual([])
    expect(preview.action.moves).toHaveLength(2)
  })

  it('formats a black-to-move continuation with the same notation as the complete record', () => {
    const base = GameState.applyLegalAction(GameState.create(), e4)
    const options = { includeCheckMarkers: false }
    expect(formatContinuation([e5], base, options)).toEqual(formatActions([e4, e5], options).slice(1))
    expect(formatContinuation([e5], base, options)[0].player).toBe('b')
  })
})
