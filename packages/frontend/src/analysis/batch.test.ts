import { GameState, Player, type Action } from '@5dcol/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnalysisCache } from './cache'
import type { AnalysisBranch } from './branch'
import { BatchAnalysisSession, defaultBatchRange, isValidBatchRange, type BatchSnapshot } from './batch'
import type { EngineEvent, EngineProvider, EngineRequest, EngineResult } from './types'

const e4: Action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
const e5: Action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 1 }, to: { l: 0, t: 1, x: 4, y: 3 } }] }
const initial = GameState.create().initialMultiverse
const options = { movetime: 250, multiPV: 1 }
function branch(actions = [e4, e5]): AnalysisBranch {
  return { id: 'root', initialMultiverse: initial, prefix: [], actions, positions: [{ type: 'head', branchId: 'root' }, ...actions.map((_, i) => ({ type: 'after' as const, actionId: `action-${i}` }))] }
}

function result(state: GameState): EngineResult {
  const action = GameState.findLegalAction(state)!
  return { bestAction: action, candidates: [{ rank: 1, depth: 4, score: { kind: 'cp', value: 20 + state.actionIndex, perspective: Player.W, scale: 'test' }, actions: [action], notation: ['test'] }] }
}

function harness(cache = new AnalysisCache({ get: async () => null, put: async () => {} })) {
  const pending: Array<{ request: EngineRequest, emit: (event: EngineEvent) => void, resolve: (result: EngineResult) => void, reject: (error: Error) => void }> = []
  const provider: EngineProvider = {
    id: 'test', build: 'test', stop: vi.fn(), dispose: vi.fn(),
    search: vi.fn<EngineProvider['search']>((request, emit) => new Promise((resolve, reject) => pending.push({ request, emit, resolve, reject }))),
  }
  let snapshot: BatchSnapshot
  const session = new BatchAnalysisSession(() => provider, value => { snapshot = value }, cache)
  return { session, pending, provider, cache, get snapshot() { return snapshot! } }
}

afterEach(() => vi.useRealTimers())

describe('batch budgets', () => {
  it('bounds position count, thinking time and invalid ranges', () => {
    expect(defaultBatchRange(200, 250)).toEqual({ from: 0, to: 63 })
    expect(defaultBatchRange(200, 10_000)).toEqual({ from: 0, to: 11 })
    expect(defaultBatchRange(0, 2000)).toEqual({ from: 0, to: 0 })
    expect(isValidBatchRange({ from: 10, to: 73 }, 100, 1000)).toBe(true)
    for (const range of [{ from: -1, to: 1 }, { from: 2, to: 1 }, { from: 0.5, to: 3 }, { from: 0, to: 64 }, { from: 0, to: 101 }]) {
      expect(isValidBatchRange(range, 100, 250)).toBe(false)
    }
    expect(isValidBatchRange({ from: 0, to: 12 }, 100, 10_000)).toBe(false)
  })
})

describe('BatchAnalysisSession', () => {
  it('only restores until started, runs serially, then reuses all completed positions', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setBranch(branch(), { from: 0, to: 2 }, options)
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('idle'))
    expect(h.provider.search).not.toHaveBeenCalled()
    h.session.start()
    for (let i = 0; i < 3; i++) {
      await vi.waitFor(() => expect(h.pending).toHaveLength(i + 1))
      expect(h.pending[i].request.state.actions).toHaveLength(i)
      expect(h.pending[i].request.state.pendingMoves).toEqual([])
      h.pending[i].resolve(result(h.pending[i].request.state))
    }
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('complete'))
    expect(h.snapshot.points.map(point => point.score?.value)).toEqual([20, 21, 22])
    expect(h.snapshot.completed).toBe(3)
    h.session.start()
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('complete'))
    expect(h.snapshot.cached).toBe(3)
    expect(h.pending).toHaveLength(3)
    h.session.dispose()
  })

  it('replays the ancestor path and selected subrange without mutating its source', async () => {
    vi.useFakeTimers()
    const h = harness()
    const nested = { ...branch([e5]), prefix: [e4] }
    const before = structuredClone(nested)
    h.session.setBranch(nested, { from: 1, to: 1 }, options)
    h.session.start()
    await vi.waitFor(() => expect(h.pending).toHaveLength(1))
    expect(h.pending[0].request.state.actions).toEqual([e4, e5])
    expect(h.pending[0].request.state.player).toBe(Player.W)
    expect(nested).toEqual(before)
    h.session.dispose()
  })

  it('preserves partial results on stop and drops late progress and replies', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setBranch(branch(), { from: 0, to: 2 }, options)
    h.session.start()
    await vi.waitFor(() => expect(h.pending).toHaveLength(1))
    const candidate = result(h.pending[0].request.state).candidates[0]
    h.pending[0].emit({ type: 'progress', progress: { depth: 4, candidate } })
    h.session.stop()
    h.pending[0].emit({ type: 'progress', progress: { candidate: { ...candidate, depth: 99 } } })
    h.pending[0].resolve(result(h.pending[0].request.state))
    await vi.advanceTimersByTimeAsync(1)
    expect(h.snapshot.phase).toBe('stopped')
    expect(h.snapshot.points[0]).toMatchObject({ depth: 4, complete: false })
    const restored = harness(h.cache)
    restored.session.setBranch(branch(), { from: 0, to: 2 }, options)
    await vi.waitFor(() => expect(restored.snapshot.phase).toBe('idle'))
    expect(restored.snapshot.points[0]).toMatchObject({ depth: 4, complete: false })
    expect(restored.provider.search).not.toHaveBeenCalled()
    h.session.dispose()
    restored.session.dispose()
  })

  it('invalidates old work on branch or option changes and does not overwrite another range', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setBranch(branch(), { from: 0, to: 2 }, options)
    h.session.start()
    await vi.waitFor(() => expect(h.pending).toHaveLength(1))
    h.session.setBranch({ ...branch(), id: 'other' }, { from: 1, to: 1 }, { ...options, movetime: 1000 })
    h.pending[0].resolve(result(h.pending[0].request.state))
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('idle'))
    expect(h.snapshot.points).toEqual([{ index: 1, score: null, depth: null, complete: false }])
    h.session.dispose()
  })

  it('leaves missing results empty and stops on errors instead of inventing an evaluation', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setBranch(branch(), { from: 0, to: 2 }, options)
    h.session.start()
    await vi.waitFor(() => expect(h.pending).toHaveLength(1))
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await vi.waitFor(() => expect(h.pending).toHaveLength(2))
    h.pending[1].reject(new Error('Worker crashed'))
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('error'))
    expect(h.snapshot.points.every(point => point.score === null)).toBe(true)
    expect(h.snapshot.completed).toBe(1)
    h.session.dispose()
  })

  it('rejects excessive ranges and malformed history without starting an engine', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setBranch(branch(), { from: 0, to: 99 }, options)
    h.session.start()
    await vi.advanceTimersByTimeAsync(1)
    expect(h.pending).toHaveLength(0)
    h.session.setBranch({ ...branch(), prefix: [e4, e4] }, { from: 0, to: 0 }, options)
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('error'))
    expect(h.pending).toHaveLength(0)
    h.session.dispose()
  })

  it('enforces a total watchdog, releases the provider and ignores a timed-out result', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setBranch(branch([]), { from: 0, to: 0 }, options)
    h.session.start()
    await vi.waitFor(() => expect(h.pending).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(180_000)
    expect(h.snapshot).toMatchObject({ phase: 'error', error: 'timeout' })
    h.pending[0].resolve(result(h.pending[0].request.state))
    await vi.advanceTimersByTimeAsync(1)
    expect(h.snapshot.phase).toBe('error')
    h.session.dispose()
    expect(h.provider.dispose).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
