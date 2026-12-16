import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameState } from '@5dcol/core'
import { formatPosition } from '@5dcol/core/fiveDUCI'
import { KairosProvider, type KairosWorkerReply } from './provider'

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: { data: KairosWorkerReply }) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  postMessage = vi.fn()
  terminate = vi.fn()
  constructor() { FakeWorker.instances.push(this) }
  send(data: KairosWorkerReply, requestId = this.postMessage.mock.lastCall?.[0].requestId) {
    this.onmessage?.({ data: { ...data, requestId } } as never)
  }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); FakeWorker.instances = [] })

function setup() {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('window', { location: { href: 'https://example.test/5dcol/' } })
  const state = GameState.create()
  const provider = new KairosProvider()
  const request = { state, position: formatPosition(state), options: { movetime: 1_000, multiPV: 1 } }
  return { provider, request }
}

describe('Kairos Worker lifecycle', () => {
  it('lazily creates a worker, terminates immediately on cancellation and ignores late messages', async () => {
    const { provider, request } = setup()
    expect(FakeWorker.instances).toHaveLength(0)
    const onEvent = vi.fn()
    const first = provider.search(request, onEvent)
    const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' })
    const old = FakeWorker.instances[0]
    const url = new URL(old.postMessage.mock.lastCall![0].assetUrl)
    expect(url.searchParams.get('v')).toBe(provider.build)
    expect(url.pathname).toMatch(/\/assets\/engines\/kairos\/kairos\.wasm$/)
    provider.stop()
    await rejected
    expect(old.terminate).toHaveBeenCalledOnce()
    const second = provider.search(request, onEvent)
    old.send({ type: 'searching' })
    expect(onEvent).not.toHaveBeenCalled()
    FakeWorker.instances[1].send({ type: 'complete', result: { bestAction: null, candidates: [] } })
    await expect(second).resolves.toEqual({ bestAction: null, candidates: [] })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('enforces startup and computation watchdogs', async () => {
    const { provider, request } = setup()
    const first = provider.search(request, vi.fn())
    const rejected = expect(first).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(30_000)
    await rejected
    const second = provider.search(request, vi.fn())
    const rejectedAgain = expect(second).rejects.toMatchObject({ code: 'timeout' })
    FakeWorker.instances[1].send({ type: 'searching' })
    await vi.advanceTimersByTimeAsync(6_000)
    await rejectedAgain
    expect(FakeWorker.instances.every(worker => worker.terminate.mock.calls.length === 1)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retains an idle worker for deepening, rejects late request IDs, and frees it on disposal', async () => {
    const { provider, request } = setup()
    const events = vi.fn()
    const first = provider.search(request, events)
    const worker = FakeWorker.instances[0]
    worker.send({ type: 'complete', result: { bestAction: null, candidates: [] } })
    await first
    const oldId = worker.postMessage.mock.lastCall![0].requestId
    provider.stop()
    expect(worker.terminate).not.toHaveBeenCalled()
    const second = provider.search({ ...request, options: { ...request.options, limit: { type: 'depth', depth: 4 } } }, events)
    expect(FakeWorker.instances).toHaveLength(1)
    worker.send({ type: 'searching' }, oldId)
    expect(events).not.toHaveBeenCalled()
    worker.send({ type: 'complete', result: { bestAction: null, candidates: [] } })
    await second
    provider.dispose()
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
