import { EngineError, type EngineRequest } from '../types'
import type { KairosWorkerReply } from './provider'
import { KAIROS_BUILD } from './build'
import { createKairosSearch } from './search'
import { instantiateKairos } from './wasi'

const reply = (message: KairosWorkerReply) => self.postMessage(message)

self.onmessage = async ({ data }: MessageEvent<EngineRequest & { assetUrl: string }>) => {
  try {
    const search = createKairosSearch(data, reply)
    const response = await fetch(data.assetUrl).catch(error => { throw new EngineError('asset', String(error)) })
    if (! response.ok) throw new EngineError('asset', `Kairos download failed (${response.status})`)
    const bytes = await response.arrayBuffer()
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const hash = [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')
    if (hash !== KAIROS_BUILD.sha256) throw new EngineError('asset', 'Kairos binary checksum mismatch')
    const engine = await instantiateKairos(bytes, search.onInfo)
    const configured = engine.call({ cmd: 'set_option', name: 'Hash', value: 32 })
    if (configured.ok !== true) throw new EngineError('runtime', 'Cannot configure Kairos memory budget')
    reply({ type: 'searching' })
    const result = engine.call({
      cmd: 'search', position: data.position.slice('position '.length),
      movetime: data.options.movetime, multiPV: data.options.multiPV, skillLevel: data.options.skillLevel ?? 8, book: false,
    })
    reply({ type: 'complete', result: search.finish(result) })
  }
  catch (error) {
    reply({ type: 'error', code: error instanceof EngineError ? error.code : 'runtime', message: String(error).slice(0, 400) })
  }
}
