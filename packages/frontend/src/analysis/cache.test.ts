import { describe, expect, it, vi } from 'vitest'
import { GameState, Multiverse, Piece, Player } from '@5dcol/core'
import { analysisCacheKey, analysisPositionKey, AnalysisCache, type CachedAnalysis } from './cache'

const e4 = { moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }
const candidate = { rank: 1, depth: 4, score: null, actions: [e4], notation: ['(0T1)e2e4'] }
const entry = (key = 'position'): CachedAnalysis => ({
  key, updatedAt: 1, complete: true, progress: { depth: 4, nodes: 123 }, result: { bestAction: e4, candidates: [candidate] },
})

describe('5D analysis position keys', () => {
  it('isolates full-turn searches from each ordered draft and rejects incompatible cached prefixes', async () => {
    const base = GameState.create()
    const key = (draft?: typeof e4.moves) => analysisCacheKey(base, { id: 'test', build: 'one' }, { movetime: 250, multiPV: 1 }, draft)
    const a = e4.moves[0]
    const b = { ...a, to: { ...a.to, y: 5 } }
    expect(new Set(await Promise.all([key(), key([a]), key([b]), key([a, b]), key([b, a])])).size).toBe(5)
    const cache = new AnalysisCache()
    cache.remember(entry())
    expect(await cache.get('position', base, [a])).toBeNull()
    expect(await cache.get('position', base, [b])).toBeNull()
  })

  it('ignores action paths, clocks, rendering metadata and storage offsets', async () => {
    const state = GameState.applyLegalAction(GameState.create(), e4)
    const equivalent = structuredClone(state)
    equivalent.actions = []
    equivalent.initialMultiverse = equivalent.multiverseCommitted
    equivalent.multiverseCommitted.lastMove = null
    const board = Multiverse.getBoard(equivalent.multiverseCommitted, { l: 0, t: 1 }, Player.B)!
    board.createdByOrder = 12345
    board.createdBy = null
    Multiverse.expand(equivalent.multiverseCommitted)
    expect(await analysisPositionKey(equivalent)).toBe(await analysisPositionKey(state))
  })

  it.each(['history', 'castling', 'unmoved', 'player', 'topology', 'size'] as const)('separates positions with different %s', async difference => {
    const state = GameState.applyLegalAction(GameState.create(), e4)
    const other = structuredClone(state)
    const board = Multiverse.getBoard(other.multiverseCommitted, { l: 0, t: 1 }, Player.W)!
    if (difference === 'history') board.pieces[0][1] = Piece.E
    if (difference === 'castling') board.canCastleQW = false
    if (difference === 'unmoved') board.unmoved![0][6] = false
    if (difference === 'player') other.player = Player.W
    if (difference === 'topology') other.multiverseCommitted.lines[other.multiverseCommitted.lOffset - 1] = structuredClone(Multiverse.getLine(other.multiverseCommitted, 0))
    if (difference === 'topology') other.multiverseCommitted.lFurthestB--
    if (difference === 'size') board.width = 7
    expect(await analysisPositionKey(other)).not.toBe(await analysisPositionKey(state))
  })

  it('includes the engine build and effective search options', async () => {
    const state = GameState.create()
    const provider = { id: 'test', build: 'one' }
    const options = { movetime: 1000, multiPV: 1 }
    const key = await analysisCacheKey(state, provider, options)
    expect(await analysisCacheKey(state, provider, { ...options, skillLevel: 8 })).toBe(key)
    expect(await analysisCacheKey(state, { ...provider, build: 'two' }, options)).not.toBe(key)
    expect(await analysisCacheKey(state, provider, { ...options, multiPV: 2 })).not.toBe(key)
    expect(await analysisCacheKey(state, provider, { ...options, movetime: 2000 })).not.toBe(key)
    expect(await analysisCacheKey(state, provider, { ...options, book: true })).not.toBe(key)
    const depth = { ...options, limit: { type: 'depth' as const, depth: 10 } }
    expect(await analysisCacheKey(state, provider, depth)).not.toBe(key)
    expect(await analysisCacheKey(state, provider, { ...depth, movetime: 9000 })).toBe(await analysisCacheKey(state, provider, depth))
    expect(await analysisCacheKey(state, provider, { ...depth, limit: { type: 'depth', depth: 12 } })).not.toBe(await analysisCacheKey(state, provider, depth))
  })
})

describe('analysis result cache', () => {
  it('keeps search results when the stored opening suggestion is illegal', async () => {
    const stored = entry()
    const action = structuredClone(e4)
    action.moves[0].to.y = 0
    stored.progress.opening = { name: null, moves: [{ action, notation: 'e8', weight: 1 }] }
    const cache = new AnalysisCache({ get: async () => stored, put: async () => {} })
    const value = await cache.get('position', GameState.create())
    expect(value?.progress.opening).toBeNull()
    expect(value?.result.candidates).toEqual([{ ...candidate, segments: [{ serial: '1w.', moves: [['e4']] }] }])
  })

  it('restores results and statistics through a fresh memory cache', async () => {
    const disk = new Map<string, CachedAnalysis>()
    const store = { get: async (key: string) => disk.get(key), put: async (value: CachedAnalysis) => { disk.set(value.key, structuredClone(value)) } }
    await new AnalysisCache(store).put(entry())
    const value = await new AnalysisCache(store).get('position', GameState.create())
    expect(value?.result.candidates).toEqual([{ ...candidate, segments: [{ serial: '1w.', moves: [['e4']] }] }])
    expect(value?.progress).toEqual({ depth: 4, nodes: 123 })
    expect(value?.complete).toBe(true)
    value!.result.candidates[0].actions[0].moves[0].to.y = 0
    expect((await new AnalysisCache(store).get('position', GameState.create()))?.result.candidates).toEqual([{ ...candidate, segments: [{ serial: '1w.', moves: [['e4']] }] }])
  })

  it('bounds the memory cache and keeps recent entries', async () => {
    const cache = new AnalysisCache({ get: async () => null, put: async () => {} })
    for (let i = 0; i < 65; i++) cache.remember(entry(String(i)))
    expect(await cache.get('0', GameState.create())).toBeNull()
    expect(await cache.get('64', GameState.create())).not.toBeNull()
  })

  it('treats malformed or illegal persisted results as a miss', async () => {
    const malformed = new AnalysisCache({ get: async () => ({ ...entry(), result: null }), put: async () => {} })
    expect(await malformed.get('position', GameState.create())).toBeNull()
    const invalid = structuredClone(entry())
    invalid.result.candidates[0].actions[0].moves[0].to.y = 0
    const illegal = new AnalysisCache({ get: async () => invalid, put: async () => {} })
    expect(await illegal.get('position', GameState.create())).toBeNull()
  })

  it('continues using memory when persistent storage fails', async () => {
    const cache = new AnalysisCache({ get: vi.fn().mockRejectedValue(new Error('blocked')), put: vi.fn().mockRejectedValue(new Error('quota')) })
    await expect(cache.put(entry())).resolves.toBeUndefined()
    expect(await cache.get('position', GameState.create())).not.toBeNull()
    expect(await cache.get('missing', GameState.create())).toBeNull()
  })
})
