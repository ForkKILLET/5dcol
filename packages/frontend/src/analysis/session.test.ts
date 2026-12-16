import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameState } from '@5dcol/core'
import type { AnalysisSnapshot, EngineEvent, EngineProvider, EngineRequest, EngineResult } from './types'
import { AnalysisSession } from './session'
import { AnalysisCache, type CachedAnalysis } from './cache'

function harness(id = crypto.randomUUID(), cache?: AnalysisCache) {
  const pending: Array<{ request: EngineRequest, emit: (event: EngineEvent) => void, resolve: (value: EngineResult) => void }> = []
  const provider: EngineProvider = {
    id, build: 'test-build', stop: vi.fn(), dispose: vi.fn(),
    search: vi.fn<EngineProvider['search']>((request, emit) => new Promise<EngineResult>(resolve => pending.push({ request, emit, resolve }))),
  }
  let snapshot: AnalysisSnapshot
  const session = new AnalysisSession(() => provider, value => { snapshot = value }, cache)
  return { session, provider, pending, get snapshot() { return snapshot } }
}

afterEach(() => vi.useRealTimers())

describe('AnalysisSession', () => {
  it('requests a draft only explicitly and ignores late results after replacement or cancellation', async () => {
    vi.useFakeTimers()
    const h = harness()
    const base = GameState.create()
    const move = { from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }
    const first = GameState.create([], [move], base.initialMultiverse)
    const other = GameState.create([], [{ ...move, to: { ...move.to, y: 5 } }], base.initialMultiverse)
    h.session.setPosition(first)
    h.session.analyseDraft()
    await vi.waitFor(() => expect(h.pending).toHaveLength(1))
    expect(h.pending[0].request.draft).toEqual([move])
    expect(h.pending[0].request.state.pendingMoves).toEqual([])
    expect(h.pending[0].request.state.multiverse).toBe(base.initialMultiverse)
    expect(h.session.setPosition(other)).toBe(true)
    h.pending[0].emit({ type: 'progress', progress: { depth: 99 } })
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await vi.runAllTimersAsync()
    expect(h.pending).toHaveLength(1)
    expect(h.snapshot.phase).toBe('paused')
    expect(h.snapshot.progress.depth).toBeUndefined()
    h.session.analyseDraft()
    await vi.waitFor(() => expect(h.pending).toHaveLength(2))
    h.session.cancelDraft()
    h.pending[1].resolve({ bestAction: null, candidates: [] })
    await vi.runAllTimersAsync()
    expect(h.snapshot.phase).toBe('paused')
    h.session.dispose()
  })

  it('does not restart depth analysis when only the fixed-time batch budget changes', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.create())
    h.session.setOptions({ movetime: 250, multiPV: 1, limit: { type: 'depth', depth: 4 } })
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    const stops = vi.mocked(h.provider.stop).mock.calls.length
    h.session.setOptions({ movetime: 5000, multiPV: 1, limit: { type: 'depth', depth: 4 } })
    expect(h.provider.stop).toHaveBeenCalledTimes(stops)
    expect(h.provider.search).toHaveBeenCalledOnce()
    h.session.dispose()
  })
  it('does not let followed cursor changes start another search without explicit consent', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state, 'study', false)
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    const action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
    h.session.setPosition(GameState.applyLegalAction(state, action), 'study', false)
    await vi.runAllTimersAsync()
    expect(h.provider.search).toHaveBeenCalledTimes(1)
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledTimes(2))
    h.session.dispose()
  })
  it('loads only after explicit start and never restarts for annotation/view-only updates', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state, 'study')
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    h.session.setPosition({ ...state, actions: [...state.actions] }, 'study')
    expect(h.provider.search).toHaveBeenCalledTimes(1)
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await Promise.resolve()
    expect(h.snapshot.phase).toBe('complete')
    h.session.dispose()
  })

  it('drops late progress/results after cursor or room changes', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state, 'a')
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    h.session.setPosition(state, 'b')
    h.pending[0].emit({ type: 'progress', progress: { depth: 99 } })
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await Promise.resolve()
    expect(h.snapshot.progress.depth).toBeUndefined()
    expect(h.snapshot.phase).toBe('loading')
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledTimes(2))
    h.pending[1].emit({ type: 'searching' })
    expect(h.snapshot.phase).toBe('searching')
    h.session.dispose()
  })

  it('pauses for pending moves and resumes only while enabled', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    const pending = GameState.create([], [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }])
    h.session.setPosition(pending)
    h.session.start()
    await vi.runAllTimersAsync()
    expect(h.snapshot.phase).toBe('paused')
    expect(h.provider.search).not.toHaveBeenCalled()
    h.session.setPosition(state)
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledTimes(1))
    h.session.stop()
    h.session.setPosition(pending)
    h.session.setPosition(state)
    await vi.runAllTimersAsync()
    expect(h.provider.search).toHaveBeenCalledTimes(1)
    h.session.dispose()
  })

  it('reuses completed results and bounds untrusted resource settings', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state)
    h.session.setOptions({ movetime: Infinity, multiPV: 1_000 })
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    expect(h.pending[0].request.options).toEqual({ movetime: 2_000, multiPV: 3 })
    const action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
    h.pending[0].resolve({ bestAction: action, candidates: [{ rank: 1, depth: 1, score: null, actions: [action], notation: ['(0T1)e2e4'] }] })
    await Promise.resolve()
    h.session.start()
    await vi.waitFor(() => expect(h.snapshot.phase).toBe('complete'))
    expect(h.provider.search).toHaveBeenCalledTimes(1)
    h.session.dispose()
  })

  it('does not cache an inconclusive result with no candidate', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.create())
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await Promise.resolve()
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledTimes(2))
    h.session.dispose()
  })

  it('cancels timers and active work on dispose', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.create())
    h.session.start()
    h.session.dispose()
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    expect(h.provider.dispose).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('restores a completed result after remounting in another study without starting a worker', async () => {
    vi.useFakeTimers()
    const disk = new Map<string, CachedAnalysis>()
    const store = { get: async (key: string) => disk.get(key), put: async (entry: CachedAnalysis) => { disk.set(entry.key, structuredClone(entry)) } }
    const id = crypto.randomUUID()
    const h = harness(id, new AnalysisCache(store))
    const state = GameState.create()
    h.session.setPosition(state, 'first-study')
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    const action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
    const candidate = { rank: 1, depth: 5, score: null, actions: [action], notation: ['(0T1)e2e4'] }
    const opening = { name: null, moves: [{ action, notation: 'e4', weight: 2 }] }
    h.pending[0].emit({ type: 'progress', progress: { opening } })
    h.pending[0].emit({ type: 'progress', progress: { depth: 5, nodes: 123 } })
    h.pending[0].resolve({ bestAction: action, candidates: [candidate] })
    await Promise.resolve()
    h.session.dispose()
    const restored = harness(id, new AnalysisCache(store))
    restored.session.setPosition(GameState.create(), 'another-study')
    await vi.waitFor(() => expect(restored.snapshot.phase).toBe('complete'))
    expect(restored.snapshot.candidates).toEqual([{ ...candidate, segments: [{ serial: '1w.', moves: [['e4']] }] }])
    expect(restored.snapshot.progress.nodes).toBe(123)
    expect(restored.snapshot.progress.opening).toEqual(opening)
    expect(restored.provider.search).not.toHaveBeenCalled()
    restored.session.dispose()
  })

  it('keeps a partial result when a running panel is closed, without pretending it completed', async () => {
    vi.useFakeTimers()
    const id = crypto.randomUUID()
    const h = harness(id)
    h.session.setPosition(GameState.create())
    h.session.start()
    await vi.waitFor(() => expect(h.provider.search).toHaveBeenCalledOnce())
    const action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
    h.pending[0].emit({ type: 'progress', progress: { candidate: { rank: 1, depth: 1, score: null, actions: [action], notation: ['(0T1)e2e4'] } } })
    h.session.dispose()
    const restored = harness(id)
    restored.session.setPosition(GameState.create())
    await vi.waitFor(() => expect(restored.snapshot.candidates).toHaveLength(1))
    expect(restored.snapshot.phase).toBe('idle')
    expect(restored.provider.search).not.toHaveBeenCalled()
    restored.session.dispose()
  })
})
