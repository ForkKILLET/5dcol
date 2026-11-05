import { Player } from '@5dcol/core'
import type { EngineScore } from '../types'

export interface KairosInfo {
  depth?: number
  nodes?: number
  nps?: number
  time?: number
  rank: number
  score: EngineScore | null
  pv: string | null
}

export function parseKairosInfo(line: string, player: Player): KairosInfo | null {
  const tokens = line.trim().split(/\s+/)
  if (tokens[0] === 'info') tokens.shift()
  if (tokens[0] === 'string') return null
  const number = (key: string) => {
    const index = tokens.indexOf(key)
    if (index < 0) return undefined
    const value = Number(tokens[index + 1])
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined
  }
  const result: KairosInfo = { rank: number('multipv') ?? 1, score: null, pv: null }
  for (const key of ['depth', 'nodes', 'nps', 'time'] as const) {
    const value = number(key)
    if (value !== undefined) result[key] = value
  }
  const scoreIndex = tokens.indexOf('score')
  if (scoreIndex >= 0) {
    const kind = tokens[scoreIndex + 1]
    const value = Number(tokens[scoreIndex + 2])
    if ((kind === 'cp' || kind === 'mate') && Number.isSafeInteger(value)) {
      let bound = tokens[scoreIndex + 3] === 'lowerbound' ? 'lower' as const
        : tokens[scoreIndex + 3] === 'upperbound' ? 'upper' as const : undefined
      if (player === Player.B && bound) bound = bound === 'lower' ? 'upper' : 'lower'
      result.score = {
        kind, value: player === Player.W || value === 0 ? value : -value, bound,
        perspective: Player.W, scale: kind === 'cp' ? 'kairos-normalised-advantage' : 'search-estimate',
      }
    }
  }
  const pvIndex = tokens.indexOf('pv')
  if (pvIndex >= 0) result.pv = tokens.slice(pvIndex + 1).join(' ')
  return result.depth === undefined && result.nodes === undefined && ! result.pv ? null : result
}
