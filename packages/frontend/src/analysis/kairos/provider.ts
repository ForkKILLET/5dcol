import { EngineError, normalizeEngineOptions, type EngineErrorCode, type EngineEvent, type EngineProvider, type EngineRequest, type EngineResult } from '../types'
import { KAIROS_BUILD } from './build'

export type KairosWorkerReply =
  | EngineEvent
  | { type: 'complete', result: EngineResult }
  | { type: 'error', code: EngineErrorCode, message: string }

export class KairosProvider implements EngineProvider {
  readonly id = 'kairos-wasm'
  readonly build = KAIROS_BUILD.sha256
  private worker: Worker | null = null
  private cancel: (() => void) | null = null

  search(request: EngineRequest, onEvent: (event: EngineEvent) => void): Promise<EngineResult> {
    this.stop()
    request = { ...request, options: normalizeEngineOptions(request.options) }
    if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined' || ! globalThis.crypto?.subtle) {
      return Promise.reject(new EngineError('unavailable', 'Web Workers, WebAssembly and a secure context are required'))
    }
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: '5dcol-kairos' })
      this.worker = worker
      let timeout: ReturnType<typeof setTimeout>
      const finish = (result?: EngineResult, error?: Error) => {
        clearTimeout(timeout)
        worker.terminate()
        if (this.worker === worker) {
          this.worker = null
          this.cancel = null
        }
        if (error) reject(error)
        else resolve(result!)
      }
      const deadline = (millis: number) => {
        clearTimeout(timeout)
        timeout = setTimeout(() => finish(undefined, new EngineError('timeout', 'Kairos exceeded its time budget')), millis)
      }
      this.cancel = () => finish(undefined, new DOMException('Search cancelled', 'AbortError'))
      worker.onmessage = ({ data }: MessageEvent<KairosWorkerReply>) => {
        if (this.worker !== worker) return
        if (data.type === 'complete') finish(data.result)
        else if (data.type === 'error') finish(undefined, new EngineError(data.code, data.message))
        else {
          if (data.type === 'searching') deadline(request.options.movetime + 5_000)
          onEvent(data)
        }
      }
      worker.onerror = event => {
        event.preventDefault()
        finish(undefined, new EngineError('runtime', event.message || 'Kairos worker failed'))
      }
      worker.onmessageerror = () => finish(undefined, new EngineError('runtime', 'Invalid worker response'))
      deadline(30_000)
      try {
        worker.postMessage({ ...request, assetUrl: new URL(`${import.meta.env.BASE_URL}${KAIROS_BUILD.asset}`, window.location.href).href })
      }
      catch (error) { finish(undefined, new EngineError('runtime', `Cannot send engine position: ${String(error)}`)) }
    })
  }

  stop() { this.cancel?.() }
  dispose() { this.stop() }
}
