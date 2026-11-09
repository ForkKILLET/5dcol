import { Player } from '@5dcol/core'
import type { EngineScore } from './types'

export function scoreText(score: EngineScore | null): string {
  if (!score) return ''
  const value = score.value > 0 ? `+${score.value}` : String(score.value)
  const bound = score.bound === 'lower' ? '>= ' : score.bound === 'upper' ? '<= ' : ''
  return `${bound}${score.kind === 'mate' ? 'M' : 'cp '}${value}`
}

export function curveValue(score: EngineScore | null): number | null {
  if (!score || !Number.isFinite(score.value)) return null
  const value = score.perspective === Player.W ? score.value : -score.value
  if (score.kind === 'mate') return Math.sign(value)
  return value / (Math.abs(value) + 400)
}
