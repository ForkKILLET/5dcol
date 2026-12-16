import { EngineError, type EngineRequest } from '../types'
import type { KairosWorkerReply } from './provider'
import { KAIROS_BUILD } from './build'
import { createKairosSearch, kairosDraft, lookupOpening } from './search'
import { instantiateKairos } from './wasi'
import { kairosLimits } from './limits'

let engine: Promise<Awaited<ReturnType<typeof instantiateKairos>>> | null = null
let onInfo: (line: string) => void = () => {}
let previous = ''

self.onmessage = async ({ data }: MessageEvent<EngineRequest & { assetUrl: string, requestId: number }>) => {
  const reply = (message: KairosWorkerReply) => self.postMessage({ ...message, requestId: data.requestId })
  try {
    const search = createKairosSearch(data, reply)
    onInfo = search.onInfo
    engine ??= (async () => {
      // The public filename stays the same when the pinned binary changes.
      const response = await fetch(data.assetUrl, { cache: 'no-cache' }).catch(error => { throw new EngineError('asset', String(error)) })
      if (! response.ok) throw new EngineError('asset', `Kairos download failed (${response.status})`)
      const bytes = await response.arrayBuffer()
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      const hash = [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')
      if (hash !== KAIROS_BUILD.sha256) throw new EngineError('asset', 'Kairos binary checksum mismatch')
      const instance = await instantiateKairos(bytes, line => onInfo(line))
      if (instance.call({ cmd: 'set_option', name: 'Hash', value: 32 }).ok !== true) {
        throw new EngineError('runtime', 'Cannot configure Kairos memory budget')
      }
      return instance
    })()
    const instance = await engine
    const draft = kairosDraft(data)
    if (data.includeOpening && !draft) {
      reply({ type: 'progress', progress: { opening: lookupOpening(data, instance.call) } })
    }
    const identity = JSON.stringify([data.position, draft, data.options.multiPV, data.options.skillLevel ?? 8, data.options.book ?? false])
    reply({ type: 'searching' })
    const result = instance.call({
      cmd: 'search', position: data.position.slice('position '.length), draft,
      ...kairosLimits(data.options), multiPV: data.options.multiPV, skillLevel: data.options.skillLevel ?? 8,
      book: data.options.book ?? false, resume: identity === previous && data.options.limit?.type === 'depth',
    })
    previous = identity
    reply({ type: 'complete', result: search.finish(result) })
  }
  catch (error) {
    reply({ type: 'error', code: error instanceof EngineError ? error.code : 'runtime', message: String(error).slice(0, 400) })
  }
}
