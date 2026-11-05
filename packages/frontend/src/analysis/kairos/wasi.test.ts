import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { GameState } from '@5dcol/core'
import { importGameState } from '@5dcol/core/fiveDPGN'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { KAIROS_BUILD } from './build'
import { createKairosSearch } from './search'
import { instantiateKairos } from './wasi'

describe('vendored single-threaded Kairos', () => {
  it('ships matching source archives and distribution notices alongside the binary', () => {
    const base = new URL('../../../public/assets/engines/kairos/', import.meta.url)
    const notice = readFileSync(new URL('README.txt', base), 'utf8')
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
