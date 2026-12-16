import { EngineError, normalizeEngineOptions, type EngineErrorCode, type EngineEvent, type EngineProvider, type EngineRequest, type EngineResult } from '../types'
import { KAIROS_BUILD } from './build'
import { kairosWatchdog } from './limits'

export type KairosWorkerReply =
  | EngineEvent
  | { type: 'complete', result: EngineResult }
  | { type: 'error', code: EngineErrorCode, message: string }

export class KairosProvider implements EngineProvider {
  readonly id = 'kairos-wasm'
  readonly build = KAIROS_BUILD.sha256
  private worker: Worker | null = null
  private cancel: (() => void) | null = null
  private requestId = 0

  search(request: EngineRequest, onEvent: (event: EngineEvent) => void): Promise<EngineResult> {
    this.stop()
    request = { ...request, options: normalizeEngineOptions(request.options) }
    if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined' || ! globalThis.crypto?.subtle) {
      return Promise.reject(new EngineError('unavailable', 'Web Workers, WebAssembly and a secure context are required'))
    }
    return new Promise((resolve, reject) => {
      const worker = this.worker ?? new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: '5dcol-kairos' })
      this.worker = worker
      const requestId = ++this.requestId
      let settled = false
      let timeout: ReturnType<typeof setTimeout>
      const finish = (result?: EngineResult, error?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        if (this.worker === worker) {
          this.cancel = null
          if (error) { worker.terminate(); this.worker = null }
        }
        if (error) reject(error)
        else resolve(result!)
      }
      const deadline = (millis: number) => {
        clearTimeout(timeout)
        timeout = setTimeout(() => finish(undefined, new EngineError('timeout', 'Kairos exceeded its time budget')), millis)
      }
      this.cancel = () => finish(undefined, new DOMException('Search cancelled', 'AbortError'))
      worker.onmessage = ({ data }: MessageEvent<KairosWorkerReply & { requestId: number }>) => {
        if (settled || this.worker !== worker || data.requestId !== requestId) return
        if (data.type === 'complete') finish(data.result)
        else if (data.type === 'error') finish(undefined, new EngineError(data.code, data.message))
        else {
          if (data.type === 'searching') deadline(kairosWatchdog(request))
          onEvent(data)
        }
      }
      worker.onerror = event => {
        event.preventDefault()
        if (settled && this.worker === worker) { worker.terminate(); this.worker = null; return }
        finish(undefined, new EngineError('runtime', event.message || 'Kairos worker failed'))
      }
      worker.onmessageerror = () => finish(undefined, new EngineError('runtime', 'Invalid worker response'))
      deadline(30_000)
      try {
        const asset = new URL(`${import.meta.env.BASE_URL}${KAIROS_BUILD.asset}`, window.location.href)
        asset.searchParams.set('v', this.build)
        worker.postMessage({ ...request, requestId, assetUrl: asset.href })
      }
      catch (error) { finish(undefined, new EngineError('runtime', `Cannot send engine position: ${String(error)}`)) }
    })
  }

  stop() { this.cancel?.() }
  dispose() { this.stop(); this.worker?.terminate(); this.worker = null }
}
