import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameState } from '@5dcol/core'
import type { AnalysisSnapshot, EngineEvent, EngineProvider, EngineRequest, EngineResult } from './types'
import { AnalysisSession } from './session'

function harness() {
  const pending: Array<{ request: EngineRequest, emit: (event: EngineEvent) => void, resolve: (value: EngineResult) => void }> = []
  const provider: EngineProvider = {
    id: crypto.randomUUID(), build: 'test-build', stop: vi.fn(), dispose: vi.fn(),
    search: vi.fn<EngineProvider['search']>((request, emit) => new Promise<EngineResult>(resolve => pending.push({ request, emit, resolve }))),
  }
  let snapshot: AnalysisSnapshot
  const session = new AnalysisSession(() => provider, value => { snapshot = value })
  return { session, provider, pending, get snapshot() { return snapshot } }
}

afterEach(() => vi.useRealTimers())

describe('AnalysisSession', () => {
  it('loads only after explicit start and never restarts for annotation/view-only updates', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state, 'study')
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    h.session.start()
    await vi.advanceTimersByTimeAsync(0)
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
    await vi.advanceTimersByTimeAsync(0)
    h.session.setPosition(state, 'b')
    h.pending[0].emit({ type: 'progress', progress: { depth: 99 } })
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await Promise.resolve()
    expect(h.snapshot.progress.depth).toBeUndefined()
    expect(h.snapshot.phase).toBe('loading')
    await vi.advanceTimersByTimeAsync(180)
    expect(h.provider.search).toHaveBeenCalledTimes(2)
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
    await vi.advanceTimersByTimeAsync(180)
    expect(h.provider.search).toHaveBeenCalledTimes(1)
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
    await vi.advanceTimersByTimeAsync(0)
    expect(h.pending[0].request.options).toEqual({ movetime: 2_000, multiPV: 3 })
    const action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
    h.pending[0].resolve({ bestAction: action, candidates: [{ rank: 1, depth: 1, score: null, actions: [action], notation: ['(0T1)e2e4'] }] })
    await Promise.resolve()
    h.session.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.provider.search).toHaveBeenCalledTimes(1)
    h.session.dispose()
  })

  it('does not cache an inconclusive result with no candidate', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.create())
    h.session.start()
    await vi.advanceTimersByTimeAsync(0)
    h.pending[0].resolve({ bestAction: null, candidates: [] })
    await Promise.resolve()
    h.session.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.provider.search).toHaveBeenCalledTimes(2)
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
})
