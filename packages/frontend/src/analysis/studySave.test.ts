import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StudyAnalysisSaveCommand, StudyAnalysisSaveRequest, StudyPosition } from '@5dcol/shared/protocol'
import { StudyAnalysisSaveSession } from './studySave'

const request: StudyAnalysisSaveRequest = {
  type: 'save-analysis', position: { type: 'head', branchId: 'root' }, mode: 'line', source: 'Kairos test',
  actions: [{ moves: [{ from: { l: 0, t: 1, x: 4, y: 6 }, to: { l: 0, t: 1, x: 4, y: 4 } }] }],
}
const position: StudyPosition = { type: 'after', actionId: 'saved-action' }

afterEach(() => vi.useRealTimers())

describe('online analysis save requests', () => {
  it('resolves only a matching acknowledgement, not another member or an older request', async () => {
    const send = vi.fn<(command: StudyAnalysisSaveCommand) => boolean>(() => true)
    const session = new StudyAnalysisSaveSession(send)
    const promise = session.save(request)
    const requestId = send.mock.calls[0][0].requestId
    session.receive({ type: 'analysis-saved', requestId: 'another', position, version: 1 })
    await expect(session.save(request)).rejects.toThrow('already pending')
    session.receive({ type: 'analysis-saved', requestId, position, version: 1 })
    await expect(promise).resolves.toEqual(position)
  })

  it('rejects matching permission failures while ignoring unrelated command failures', async () => {
    const send = vi.fn<(command: StudyAnalysisSaveCommand) => boolean>(() => true)
    const session = new StudyAnalysisSaveSession(send)
    const promise = session.save(request)
    const rejected = expect(promise).rejects.toThrow('permission-denied')
    session.receive({ type: 'command-rejected', reason: 'conflict', currentVersion: 1 })
    session.receive({ type: 'command-rejected', reason: 'permission-denied', currentVersion: 1, requestId: send.mock.calls[0][0].requestId })
    await rejected
  })

  it('cancels on disconnect and discards late acknowledgements after another request starts', async () => {
    const send = vi.fn<(command: StudyAnalysisSaveCommand) => boolean>(() => true)
    const session = new StudyAnalysisSaveSession(send)
    const first = session.save(request)
    const rejected = expect(first).rejects.toThrow('Disconnected')
    session.cancel('Disconnected')
    await rejected
    const second = session.save(request)
    session.receive({ type: 'analysis-saved', requestId: send.mock.calls[0][0].requestId, position, version: 1 })
    session.receive({ type: 'analysis-saved', requestId: send.mock.calls[1][0].requestId, position, version: 2 })
    await expect(second).resolves.toEqual(position)
  })

  it('has a bounded timeout and fails immediately when sending is unavailable', async () => {
    vi.useFakeTimers()
    const session = new StudyAnalysisSaveSession(() => true)
    const timedOut = expect(session.save(request)).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(30_000)
    await timedOut
    expect(vi.getTimerCount()).toBe(0)
    await expect(new StudyAnalysisSaveSession(() => false).save(request)).rejects.toThrow('Not connected')
    expect(vi.getTimerCount()).toBe(0)
  })
})
