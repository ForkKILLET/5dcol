/** WASI preview1 imports needed by the single-threaded Kairos C ABI. No filesystem access. */
export async function instantiateKairos(bytes: BufferSource, onInfo: (line: string) => void) {
  let exports: {
    memory: WebAssembly.Memory
    kw_alloc: (length: number) => number
    kw_call: (pointer: number, length: number) => number
    kw_free: (pointer: number, length: number) => void
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const memory = () => exports.memory.buffer
  const view = () => new DataView(memory())
  const imports = {
    kairos: { info: (pointer: number, length: number) => onInfo(decoder.decode(new Uint8Array(memory(), pointer >>> 0, length >>> 0))) },
    wasi_snapshot_preview1: {
      clock_time_get: (id: number, _precision: bigint, pointer: number) => {
        const millis = id === 0 ? Date.now() : performance.now()
        view().setBigUint64(pointer >>> 0, BigInt(Math.floor(millis * 1_000_000)), true)
        return 0
      },
      random_get: (pointer: number, length: number) => {
        const target = new Uint8Array(memory(), pointer >>> 0, length >>> 0)
        for (let offset = 0; offset < target.length; offset += 65_536) {
          crypto.getRandomValues(target.subarray(offset, Math.min(target.length, offset + 65_536)))
        }
        return 0
      },
      environ_get: () => 0,
      environ_sizes_get: (count: number, size: number) => {
        view().setUint32(count >>> 0, 0, true)
        view().setUint32(size >>> 0, 0, true)
        return 0
      },
      fd_write: (_fd: number, vectors: number, length: number, written: number) => {
        const data = view()
        let total = 0
        for (let i = 0; i < length; i++) total += data.getUint32((vectors >>> 0) + i * 8 + 4, true)
        data.setUint32(written >>> 0, total, true)
        return 0
      },
      fd_fdstat_get: (fd: number, pointer: number) => {
        if (fd > 2) return 8 // EBADF
        new Uint8Array(memory(), pointer >>> 0, 24).fill(0)
        view().setUint8(pointer >>> 0, 2) // Character device; stdout/stderr are discarded.
        return 0
      },
      fd_close: () => 0,
      fd_read: () => 8,
      fd_filestat_get: () => 8,
      fd_prestat_get: () => 8,
      fd_prestat_dir_name: () => 8,
      path_open: () => 76, // ENOTCAPABLE: this host has no filesystem.
      sched_yield: () => 0,
      proc_exit: (code: number) => { throw new Error(`Kairos exited (${code})`) },
    },
  }
  const result = await WebAssembly.instantiate(bytes, imports)
  exports = result.instance.exports as typeof exports
  return {
    call(request: Record<string, unknown>): Record<string, unknown> {
      const input = encoder.encode(JSON.stringify(request))
      const pointer = exports.kw_alloc(input.length) >>> 0
      let output: number
      try {
        new Uint8Array(memory(), pointer, input.length).set(input)
        output = exports.kw_call(pointer, input.length) >>> 0
      }
      finally { exports.kw_free(pointer, input.length) }
      const length = view().getUint32(output, true)
      if (length > 16 * 1024 * 1024) throw new Error('Oversized Kairos response')
      return JSON.parse(decoder.decode(new Uint8Array(memory(), output + 4, length))) as Record<string, unknown>
    },
  }
}
