import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { GameState } from '@5dcol/core'
import { importGameState } from '@5dcol/core/fiveDPGN'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { KAIROS_BUILD } from './build'
import { createKairosSearch, kairosDraft, lookupOpening } from './search'
import { instantiateKairos } from './wasi'
import { kairosLimits } from './limits'

describe('vendored single-threaded Kairos', () => {
  it('separates weighted opening suggestions from out-of-book positions and lookup failures', async () => {
    const bytes = readFileSync(new URL('../../../public/assets/engines/kairos/kairos.wasm', import.meta.url))
    const engine = await instantiateKairos(bytes, () => {})
    const request = (state: GameState) => ({ state, position: formatPosition(state), options: { movetime: 250, multiPV: 1 } })
    const state = GameState.create()
    const opening = lookupOpening(request(state), engine.call)!
    expect(opening.moves.map(move => [move.notation, move.weight])).toEqual([['(0T1)Nf3', 10], ['(0T1)e3', 5], ['(0T1)e4', 2]])
    const e4 = GameState.applyLegalAction(state, opening.moves[2].action)
    expect(lookupOpening(request(e4), engine.call)?.name).toBe('Atonal Attack')
    const custom = importGameState('[Size "4x4"]\n[3k/4/4/K3:0:1:w]\n*')
    expect(lookupOpening(request(custom), engine.call)).toEqual({ name: null, moves: [] })
    expect(lookupOpening(request(state), () => ({ ok: false }))).toBeNull()
    expect(lookupOpening(request(state), () => ({ ok: true, moves: [{ lan: '(0T1)e2e8', play: true, pgn: 'e8', weight: 1 }] }))).toBeNull()
  })

  it('uses the embedded opening book without inventing a searched score', async () => {
    const bytes = readFileSync(new URL('../../../public/assets/engines/kairos/kairos.wasm', import.meta.url))
    const state = GameState.create()
    const request = { state, position: formatPosition(state), options: { movetime: 250, multiPV: 1, book: true } }
    const messages: string[] = []
    const search = createKairosSearch(request, () => {})
    const engine = await instantiateKairos(bytes, line => { messages.push(line); search.onInfo(line) })
    engine.call({ cmd: 'set_option', name: 'Hash', value: 1 })
    const result = search.finish(engine.call({ cmd: 'search', position: request.position.slice(9), ...request.options }))
    expect(messages.some(line => line.startsWith('string book '))).toBe(true)
    expect(result.bestAction).not.toBeNull()
    expect(result.candidates[0].score).toBeNull()
    expect(result.candidates[0].notation[0]).not.toMatch(/[a-h][1-8][a-h][1-8]/)
    expect(GameState.applyLegalAction(state, result.bestAction!).player).toBe(1)
  })

  it('finishes automatic lower-level play using its native skill budget', async () => {
    const bytes = readFileSync(new URL('../../../public/assets/engines/kairos/kairos.wasm', import.meta.url))
    const state = GameState.create()
    const options = { movetime: 250, multiPV: 1, skillLevel: 1, limit: { type: 'automatic' as const } }
    const request = { state, position: formatPosition(state), options }
    const search = createKairosSearch(request, () => {})
    const engine = await instantiateKairos(bytes, search.onInfo)
    engine.call({ cmd: 'set_option', name: 'Hash', value: 1 })
    const result = search.finish(engine.call({ cmd: 'search', position: request.position.slice(9), ...kairosLimits(options), skillLevel: 1, book: false }))
    expect(result.bestAction).not.toBeNull()
    expect(GameState.applyLegalAction(state, result.bestAction!).player).toBe(1)
  })

  it('returns a legal whole action including the requested draft on a multi-board turn', async () => {
    const state = importGameState(readFileSync(new URL('../../../../../test/fixtures/records/engine-multi-board.5dpgn', import.meta.url), 'utf8'))
    const bytes = readFileSync(new URL('../../../public/assets/engines/kairos/kairos.wasm', import.meta.url))
    const request = { state, position: formatPosition(state), options: { movetime: 1000, multiPV: 1 } }
    let search: ReturnType<typeof createKairosSearch>
    const engine = await instantiateKairos(bytes, line => search.onInfo(line))
    engine.call({ cmd: 'set_option', name: 'Hash', value: 1 })
    // Constrain the second board, even though Kairos usually lists the first board first.
    for (const [x, rank] of [[1, 0], [0, 1]]) {
      const draft = [{ from: { l: 2, t: 1, x: 0, y: 3 }, to: { l: 2, t: 1, x, y: 3 - rank } }]
      search = createKairosSearch({ ...request, draft }, () => {})
      const result = search.finish(engine.call({
        cmd: 'search', position: request.position.slice(9), depth: 2, ...request.options,
        draft: kairosDraft({ ...request, draft }),
      }))
      expect(result.bestAction?.moves).toHaveLength(2)
      expect(result.bestAction?.moves[0]).toEqual(draft[0])
      expect(result.candidates[0].notation[0]).toContain('(0T1)')
      expect(result.candidates[0].notation[0]).not.toContain('(2T1)')
      expect(result.candidates[0].actions.length).toBeGreaterThan(1)
      expect(GameState.applyLegalAction(state, result.bestAction!).player).toBe(1)
    }
  })

  it('ships matching source archives and distribution notices alongside the binary', () => {
    const base = new URL('../../../public/assets/engines/kairos/', import.meta.url)
    const notice = readFileSync(new URL('README.txt', base), 'utf8')
    expect(notice).toContain(KAIROS_BUILD.sha256)
    expect(readFileSync(new URL('LICENSE.txt', base), 'utf8')).toContain('GNU GENERAL PUBLIC LICENSE')
    expect(readFileSync(new URL('NOTICE.txt', base), 'utf8').length).toBeGreaterThan(0)
    for (const name of ['engine', 'lab'] as const) {
      const digest = createHash('sha256').update(readFileSync(new URL(`source/${name}.tar.gz`, base))).digest('hex')
      expect(digest).toBe(KAIROS_BUILD.sources[name])
      expect(notice).toContain(digest)
      expect(notice).toContain(KAIROS_BUILD[name])
    }
  })

  it('matches its checksum and searches through our WASI host without shared memory', async () => {
    const bytes = readFileSync(new URL('../../../public/assets/engines/kairos/kairos.wasm', import.meta.url))
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(KAIROS_BUILD.sha256)
    const state = GameState.create()
    const request = { state, position: formatPosition(state), options: { movetime: 100, multiPV: 2 } }
    let progress = 0
    const search = createKairosSearch(request, () => { progress++ })
    const engine = await instantiateKairos(bytes, search.onInfo)
    expect(engine.call({ cmd: 'set_option', name: 'Hash', value: 16 }).ok).toBe(true)
    const response = engine.call({ cmd: 'search', position: request.position.slice(9), ...request.options })
    const result = search.finish(response)
    expect(result.bestAction).not.toBeNull()
    expect(result.candidates.length).toBeGreaterThan(0)
    expect(progress).toBeGreaterThan(0)
    expect(GameState.applyLegalAction(state, result.bestAction!).player).toBe(1)
  })

  it('validates a real engine action for the many-timeline escape regression', async () => {
    const state = importGameState(readFileSync(new URL('../../../../../test/fixtures/records/many-timelines-escape.5dpgn', import.meta.url), 'utf8'))
    const bytes = readFileSync(new URL('../../../public/assets/engines/kairos/kairos.wasm', import.meta.url))
    const request = { state, position: formatPosition(state), options: { movetime: 100, multiPV: 1 } }
    const search = createKairosSearch(request, () => {})
    const engine = await instantiateKairos(bytes, search.onInfo)
    engine.call({ cmd: 'set_option', name: 'Hash', value: 16 })
    const result = search.finish(engine.call({ cmd: 'search', position: request.position.slice(9), ...request.options }))
    expect(result.bestAction).not.toBeNull()
    expect(GameState.applyLegalAction(state, result.bestAction!).player).toBe(0)
  })
})
