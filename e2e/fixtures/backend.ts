import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test as base, expect } from '@playwright/test'

export { expect }

export const test = base.extend<{}, { backendURL: string }>({
  backendURL: [async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), '5dcol-e2e-'))
    const probe = createServer()
    await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>(resolve => probe.close(() => resolve()))
    const backendRoot = join(__dirname, '../../packages/backend')
    const child = spawn(process.execPath, [join(backendRoot, 'node_modules/vite-node/dist/cli.mjs'), 'src/index.ts'], {
      cwd: backendRoot,
      env: {
        ...process.env, PORT: String(port), HOST: '127.0.0.1', NAME: 'E2E isolated backend',
        MATCH_DATABASE_FILE: join(directory, 'rooms.sqlite'), MATCH_LEGACY_DATA_FILE: join(directory, 'legacy.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let logs = ''
    const collect = (data: Buffer) => { logs = (logs + data.toString()).slice(-10_000) }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const url = `http://127.0.0.1:${port}`
    try {
      let ready = false
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline && child.exitCode === null) {
        try { ready = (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1_000) })).ok }
        catch {}
        if (ready) break
        await delay(100)
      }
      if (!ready) throw new Error(`Isolated backend did not start:\n${logs}`)
      await use(url)
    }
    finally {
      if (child.exitCode === null) {
        const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
        child.kill('SIGTERM')
        await Promise.race([exited, delay(3_000)])
        if (child.exitCode === null) { child.kill('SIGKILL'); await exited }
      }
      await rm(directory, { recursive: true, force: true })
    }
  }, { scope: 'worker' }],
})
