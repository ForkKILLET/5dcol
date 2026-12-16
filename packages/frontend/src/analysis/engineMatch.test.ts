import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameState, Player, type Action } from '@5dcol/core'
import { importGameState } from '@5dcol/core/fiveDPGN'
import { EngineMatchSession, type EngineMatchSnapshot } from './engineMatch'
import { createEngineOpponent, LocalOpponentSchema } from './opponent'
import { KAIROS_BUILD } from './kairos/build'
import { normalizeEngineOptions, type EngineEvent, type EngineProvider, type EngineRequest, type EngineResult } from './types'

const e4: Action = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }

function harness(paused = false) {
  const pending: Array<{ request: EngineRequest, emit: (event: EngineEvent) => void, resolve: (value: EngineResult) => void, reject: (error: Error) => void }> = []
  const provider: EngineProvider = {
    id: 'kairos-wasm', build: KAIROS_BUILD.sha256, stop: vi.fn(), dispose: vi.fn(),
    search: vi.fn<EngineProvider['search']>((request, emit) => new Promise<EngineResult>((resolve, reject) => pending.push({ request, emit, resolve, reject }))),
  }
  let snapshot: EngineMatchSnapshot = { phase: 'idle', error: null }
  const apply = vi.fn(() => true)
  const cancel = vi.fn()
  const config = { ...createEngineOpponent(Player.W, 3, 500), paused }
  const session = new EngineMatchSession(provider, config, value => { snapshot = value }, apply, cancel)
  return { session, config, pending, provider, apply, cancel, get snapshot() { return snapshot } }
}

afterEach(() => vi.useRealTimers())

describe('engine match turns', () => {
  it('starts only for the engine seat and does not restart for view or annotation updates', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.applyLegalAction(GameState.create(), e4), 'room', true)
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    const state = GameState.create()
    h.session.setPosition(state, 'room', true)
    await vi.runAllTimersAsync()
    h.session.setPosition({ ...state, actions: [...state.actions] }, 'room', true)
    expect(h.provider.search).toHaveBeenCalledOnce()
    expect(h.pending[0].request.options).toEqual({ movetime: 500, multiPV: 1, skillLevel: 3, book: true })
    h.pending[0].resolve({ bestAction: e4, candidates: [] })
    await Promise.resolve()
    expect(h.apply).toHaveBeenCalledOnce()
    expect(h.snapshot.phase).toBe('playing')
    h.session.dispose()
  })

  it.each(['room/other', 'room/branch/other'])('rejects stale results after changing context to %s', async context => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state, 'room', true)
    await vi.runAllTimersAsync()
    h.session.setPosition(state, context, true)
    h.pending[0].emit({ type: 'searching' })
    h.pending[0].resolve({ bestAction: e4, candidates: [] })
    await Promise.resolve()
    expect(h.apply).not.toHaveBeenCalled()
    h.session.dispose()
  })

  it('cancels on history navigation and never searches incomplete actions', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = GameState.create()
    h.session.setPosition(state, 'room', true)
    await vi.runAllTimersAsync()
    h.session.setPosition(state, 'room', false)
    h.pending[0].resolve({ bestAction: e4, candidates: [] })
    await Promise.resolve()
    expect(h.apply).not.toHaveBeenCalled()
    h.session.setPosition({ ...state, pendingMoves: e4.moves }, 'room', true)
    await vi.runAllTimersAsync()
    expect(h.provider.search).toHaveBeenCalledOnce()
    expect(h.snapshot.phase).toBe('paused')
    h.session.dispose()
  })

  it.each([null, { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 0 } }] }])('rejects invalid or missing complete actions', async bestAction => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.create(), 'room', true)
    await vi.runAllTimersAsync()
    h.pending[0].resolve({ bestAction, candidates: [] })
    await Promise.resolve()
    expect(h.apply).not.toHaveBeenCalled()
    expect(h.snapshot.error?.code).toBe('invalidResult')
    h.session.dispose()
  })

  it('retries explicitly after failure and preserves a saved pause', async () => {
    vi.useFakeTimers()
    const h = harness(true)
    h.session.setPosition(GameState.create(), 'room', true)
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    h.session.retry()
    await vi.runAllTimersAsync()
    h.pending[0].reject(new Error('Engine crashed'))
    await Promise.resolve()
    expect(h.snapshot.phase).toBe('error')
    h.session.retry()
    await vi.runAllTimersAsync()
    expect(h.provider.search).toHaveBeenCalledTimes(2)
    h.session.setPaused(true)
    h.pending[1].resolve({ bestAction: e4, candidates: [] })
    await Promise.resolve()
    expect(h.apply).not.toHaveBeenCalled()
    h.session.dispose()
  })

  it('validates a full multi-board action and sends it to playback once in order', async () => {
    vi.useFakeTimers()
    const h = harness()
    const state = importGameState(readFileSync(new URL('../../../../test/fixtures/records/engine-multi-board.5dpgn', import.meta.url), 'utf8'))
    const action: Action = { moves: [0, 2].map(l => ({ from: { l, t: 1, x: 0, y: 3 }, to: { l, t: 1, x: 0, y: 2 } })) }
    h.session.setPosition(state, 'room', true)
    await vi.runAllTimersAsync()
    h.pending[0].resolve({ bestAction: action, candidates: [] })
    await Promise.resolve()
    expect(h.apply).toHaveBeenCalledExactlyOnceWith(action, expect.any(String))
    h.session.setPaused(true)
    expect(h.cancel).toHaveBeenCalledOnce()
    h.session.dispose()
  })

  it('cancels playback and discards outstanding results on disposal', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.session.setPosition(GameState.create(), 'room', true)
    await vi.runAllTimersAsync()
    h.session.dispose()
    h.pending[0].resolve({ bestAction: e4, candidates: [] })
    await Promise.resolve()
    expect(h.apply).not.toHaveBeenCalled()
    expect(h.provider.dispose).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never silently substitutes a different engine build for a saved opponent', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.provider.build = 'different-build'
    h.session.setPosition(GameState.create(), 'room', true)
    await vi.runAllTimersAsync()
    expect(h.provider.search).not.toHaveBeenCalled()
    expect(h.snapshot.error?.code).toBe('version')
    h.session.dispose()
  })

  it('persists explicit engine identity and clamps skill without changing analysis defaults', () => {
    const config = createEngineOpponent(Player.B, 4, 1000)
    expect(LocalOpponentSchema.parse(JSON.parse(JSON.stringify(config)))).toEqual(config)
    expect(normalizeEngineOptions({ movetime: 1000, multiPV: 1, skillLevel: 99 }).skillLevel).toBe(8)
    expect(normalizeEngineOptions({ movetime: 1000, multiPV: 1, skillLevel: 0 }).skillLevel).toBe(1)
    expect(normalizeEngineOptions({ movetime: 1000, multiPV: 1 }).skillLevel).toBeUndefined()
    const automatic = createEngineOpponent(Player.B, 4)
    expect(automatic).toMatchObject({ timeMode: 'automatic', book: true })
    const { timeMode, book, ...legacy } = config
    expect(LocalOpponentSchema.parse(legacy)).toMatchObject({ timeMode: 'fixed', movetime: 1000 })
  })
})
