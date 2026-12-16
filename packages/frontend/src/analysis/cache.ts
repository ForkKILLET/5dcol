import { Board, GameState, Line, Multiverse, Pieces, type Move } from '@5dcol/core'
import { candidateNotation } from './candidates'
import { startsWithDraft } from './draft'
import { z } from 'zod'
import { normalizeEngineOptions, type EngineOptions, type EngineProgress, type EngineProvider, type EngineResult } from './types'

const VERSION = 1
const MAX_ENTRY_BYTES = 512 * 1024
const MAX_MEMORY_ENTRIES = 64
const MAX_MEMORY_BYTES = 8 * 1024 * 1024
const MAX_DISK_ENTRIES = 256
const MAX_DISK_BYTES = 16 * 1024 * 1024
const boardKeys = new WeakMap<Board, string>()
const multiverseKeys = new WeakMap<Multiverse, Promise<string>>()

function boardKey(board: Board): string {
  let key = boardKeys.get(board)
  if (key !== undefined) return key
  const unmovedPawns = [...Board.spacelikes(board)]
    .filter(([x, y]) => Pieces.isPawnlike(Board.getPiece({ x, y }, board)) && Board.isUnmoved({ x, y }, board))
  key = JSON.stringify([
    Board.getSize(board), board.pieces, unmovedPawns,
    board.canCastleQW, board.canCastleKW, board.canCastleQB, board.canCastleKB,
  ])
  boardKeys.set(board, key)
  return key
}

/** History is part of a 5D position, including the preceding boards used for en passant. */
export async function analysisPositionKey(state: GameState): Promise<string> {
  let key = multiverseKeys.get(state.multiverseCommitted)
  if (!key) {
    const lines = [...Multiverse.getLineEntries(state.multiverseCommitted)]
      .filter((entry): entry is readonly [number, Line] => Boolean(entry[1]))
      .map(([l, line]) => [l, line.mStart, line.boards.length,
        [...Line.getBoardEntries(line)].filter(([, board]) => Boolean(board)).map(([m, board]) => [m, boardKey(board)]),
      ])
    const canonical = JSON.stringify([VERSION, lines])
    key = globalThis.crypto?.subtle
      ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical)).then(digest => (
          [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
        ))
      : Promise.resolve(canonical)
    multiverseKeys.set(state.multiverseCommitted, key)
  }
  return `${state.player}:${await key}`
}

export async function analysisCacheKey(state: GameState, provider: Pick<EngineProvider, 'id' | 'build'>, options: EngineOptions, draft?: Move[]): Promise<string> {
  const normalized = normalizeEngineOptions(options)
  return JSON.stringify([VERSION, provider.id, provider.build, await analysisPositionKey(state),
    normalized.limit ?? normalized.movetime, normalized.multiPV, normalized.skillLevel ?? 8, normalized.book ?? false,
    ...(draft?.length ? [draft] : [])])
}

const CoordSchema = z.object({ l: z.number().int(), t: z.number().int().nonnegative(), x: z.number().int().nonnegative(), y: z.number().int().nonnegative() })
const ActionSchema = z.object({ moves: z.array(z.object({ from: CoordSchema, to: CoordSchema })).min(1).max(2000) })
const CandidateSchema = z.object({
  segments: z.array(z.object({ serial: z.string(), moves: z.array(z.array(z.string())) })).optional(),
  rank: z.number().int().min(1).max(3), depth: z.number().nonnegative(),
  score: z.object({
    kind: z.enum(['cp', 'mate']), value: z.number(), bound: z.enum(['lower', 'upper']).optional(),
    perspective: z.union([z.literal(0), z.literal(1)]), scale: z.string(),
  }).nullable(),
  actions: z.array(ActionSchema).min(1).max(12), notation: z.array(z.string()).min(1).max(12), truncated: z.boolean().optional(),
})
const EntrySchema = z.object({
  key: z.string(), updatedAt: z.number(), complete: z.boolean(),
  result: z.object({ bestAction: ActionSchema.nullable(), candidates: z.array(CandidateSchema).min(1).max(3) }),
  progress: z.object({
    depth: z.number().optional(), nodes: z.number().optional(), nps: z.number().optional(), time: z.number().optional(),
    opening: z.object({
      name: z.string().nullable(),
      moves: z.array(z.object({ action: ActionSchema, notation: z.string(), weight: z.number().int().positive() })),
    }).nullish().catch(null),
  }),
})

export interface CachedAnalysis {
  key: string
  updatedAt: number
  complete: boolean
  result: EngineResult
  progress: Omit<EngineProgress, 'candidate'>
}

export interface AnalysisCacheStore {
  get(key: string): Promise<unknown>
  put(entry: CachedAnalysis): Promise<void>
}

class IndexedDBAnalysisStore implements AnalysisCacheStore {
  private database: Promise<IDBDatabase | null> | null = null

  private open(): Promise<IDBDatabase | null> {
    return this.database ??= new Promise(resolve => {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const request = indexedDB.open('5dcol.engineAnalysis', VERSION)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('results')) request.result.createObjectStore('results', { keyPath: 'key' })
      }
      request.onerror = request.onblocked = () => resolve(null)
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); this.database = null }
        resolve(request.result)
      }
    })
  }

  async get(key: string): Promise<unknown> {
    const database = await this.open()
    if (!database) return null
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('results', 'readonly')
      const request = transaction.objectStore('results').get(key)
      request.onsuccess = () => resolve(request.result)
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  }

  async put(entry: CachedAnalysis): Promise<void> {
    const database = await this.open()
    if (!database) return
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('results', 'readwrite')
      const store = transaction.objectStore('results')
      store.put(entry)
      const request = store.getAll()
      request.onsuccess = () => {
        const entries: CachedAnalysis[] = []
        for (const value of request.result) {
          const parsed = EntrySchema.safeParse(value)
          if (parsed.success) entries.push(parsed.data)
          else store.delete(value.key)
        }
        entries.sort((a, b) => b.updatedAt - a.updatedAt)
        let bytes = 0
        entries.forEach((value, index) => {
          bytes += JSON.stringify(value).length * 2
          if (index >= MAX_DISK_ENTRIES || bytes > MAX_DISK_BYTES) store.delete(value.key)
        })
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  }
}

export class AnalysisCache {
  private readonly memory = new Map<string, { entry: CachedAnalysis, bytes: number }>()
  private bytes = 0

  constructor(private readonly store: AnalysisCacheStore = new IndexedDBAnalysisStore()) {}

  async get(key: string, state: GameState, draft?: Move[]): Promise<CachedAnalysis | null> {
    const memory = this.memory.get(key)
    let value: unknown = memory?.entry
    if (!value) {
      try { value = await this.store.get(key) }
      catch { return null }
    }
    const parsed = EntrySchema.safeParse(value)
    if (!parsed.success || parsed.data.key !== key) return null
    if (!memory && parsed.data.progress.opening) {
      try {
        for (const move of parsed.data.progress.opening?.moves ?? []) GameState.applyLegalAction(state, move.action)
      }
      catch { parsed.data.progress.opening = null }
    }
    try {
      for (const candidate of parsed.data.result.candidates) {
        const first = candidate.actions[0]
        if (draft && (first.moves.length <= draft.length || !startsWithDraft(first, draft))) return null
        if (!memory) {
          candidate.actions.reduce((current, action) => GameState.applyLegalAction(current, action), state)
          // Older disk entries only have the joined notation, not clickable move segments.
          candidate.segments ??= candidateNotation(candidate.actions, state, draft).segments
        }
      }
    }
    catch { return null }
    const entry = { ...parsed.data, updatedAt: Date.now() }
    this.remember(entry)
    return structuredClone(entry)
  }

  remember(entry: CachedAnalysis) {
    if (entry.result.candidates.length === 0) return
    const bytes = JSON.stringify(entry).length * 2
    if (bytes > MAX_ENTRY_BYTES) return
    this.bytes -= this.memory.get(entry.key)?.bytes ?? 0
    this.memory.delete(entry.key)
    this.memory.set(entry.key, { entry: structuredClone(entry), bytes })
    this.bytes += bytes
    while (this.memory.size > MAX_MEMORY_ENTRIES || this.bytes > MAX_MEMORY_BYTES) {
      const key = this.memory.keys().next().value!
      this.bytes -= this.memory.get(key)!.bytes
      this.memory.delete(key)
    }
  }

  async put(entry: CachedAnalysis) {
    this.remember(entry)
    if (!entry.result.candidates.length || JSON.stringify(entry).length * 2 > MAX_ENTRY_BYTES) return
    try { await this.store.put(structuredClone(entry)) }
    catch { /* Analysis remains usable when persistent storage is blocked or full. */ }
  }
}

export const analysisCache = new AnalysisCache()
