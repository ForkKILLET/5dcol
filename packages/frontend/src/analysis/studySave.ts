import type { StudyAnalysisSaveCommand, StudyAnalysisSaveRequest, StudyPosition, StudyRoomEvent } from '@5dcol/shared/protocol'

export class StudyAnalysisSaveSession {
  private pending: {
    requestId: string
    resolve: (position: StudyPosition) => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
  } | null = null

  constructor(private readonly send: (command: StudyAnalysisSaveCommand) => boolean) {}

  save(request: StudyAnalysisSaveRequest): Promise<StudyPosition> {
    if (this.pending) return Promise.reject(new Error('An analysis save is already pending'))
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID()
      this.pending = {
        requestId, resolve, reject,
        timer: setTimeout(() => this.cancel('Analysis save timed out'), 30_000),
      }
      try {
        if (!this.send({ ...structuredClone(request), requestId })) this.cancel('Not connected')
      }
      catch (error) { this.cancel(String(error)) }
    })
  }

  receive(event: StudyRoomEvent) {
    const pending = this.pending
    if (!pending || (event.type !== 'analysis-saved' && event.type !== 'command-rejected')
      || event.requestId !== pending.requestId) return
    if (event.type === 'command-rejected') this.cancel(event.reason)
    else {
      clearTimeout(pending.timer)
      this.pending = null
      pending.resolve(event.position)
    }
  }

  cancel(message = 'Analysis save cancelled') {
    const pending = this.pending
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending = null
    pending.reject(new Error(message))
  }
}
