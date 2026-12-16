import { Player } from '@5dcol/core'
import { z } from 'zod'
import { KAIROS_BUILD } from './kairos/build'
import { normalizeEngineOptions } from './types'

export const LocalOpponentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('human') }),
  z.object({
    type: z.literal('engine'),
    provider: z.literal('kairos-wasm'),
    build: z.string(),
    player: z.union([z.literal(Player.W), z.literal(Player.B)]),
    skillLevel: z.number().int().min(1).max(8),
    movetime: z.number().int().min(250).max(10_000),
    timeMode: z.enum(['automatic', 'fixed']).default('fixed'),
    book: z.boolean().default(true),
    paused: z.boolean().default(false),
  }),
])

export type LocalOpponent = z.infer<typeof LocalOpponentSchema>
export type EngineOpponent = Extract<LocalOpponent, { type: 'engine' }>

export function createEngineOpponent(player: Player, skillLevel: number, movetime?: number, book = true): EngineOpponent {
  const options = normalizeEngineOptions({ movetime: movetime ?? 2_000, multiPV: 1, skillLevel })
  return {
    type: 'engine', provider: 'kairos-wasm', build: KAIROS_BUILD.sha256, player,
    skillLevel: options.skillLevel!, movetime: options.movetime,
    timeMode: movetime === undefined ? 'automatic' : 'fixed', book, paused: false,
  }
}
